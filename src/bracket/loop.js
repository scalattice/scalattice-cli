import { chatCompletion } from './client.js';
import {
  CONTEXT_SOFT_TOKENS,
  contextPromptBudget,
  DEFAULT_MAX_CONTEXT_TOKENS,
  fitMessagesForContext,
  isContextOverflowError,
} from './prompt.js';
import { isParallelSafeTool } from './agents/parallel.js';
import {
  FINISH_TOOL_NAME,
  finishToolMessage,
  toolSummary,
} from './tools.js';
import { parseFallbackToolCalls, stripRecoveredToolText } from './xmlTools.js';

function historyMessage(assistant) {
  const msg = { role: 'assistant', content: assistant.content ?? null };
  if (assistant.tool_calls?.length) {
    msg.tool_calls = assistant.tool_calls.map((tc, i) => ({
      id: String(tc.id || `call_${i + 1}`),
      type: 'function',
      function: {
        name: String(tc.function?.name || ''),
        arguments:
          typeof tc.function?.arguments === 'string'
            ? tc.function.arguments
            : JSON.stringify(tc.function?.arguments || {}),
      },
    }));
  }
  return msg;
}

function turnHasOutput(assistant) {
  if (assistant?.tool_calls?.length) return true;
  return Boolean(String(assistant?.content || '').trim());
}

function withFallbackTools(assistant) {
  if (assistant?.tool_calls?.length) return assistant;
  const recovered = parseFallbackToolCalls(assistant?.content);
  if (!recovered.length) return assistant;
  const stripped = stripRecoveredToolText(assistant.content);
  return {
    ...assistant,
    tool_calls: recovered,
    content: stripped || null,
  };
}

function throwIfAborted(signal) {
  if (!signal?.aborted) return;
  throw Object.assign(new Error('Interrupted'), { interrupted: true });
}

function toolName(call) {
  return String(call?.function?.name || call?.name || '');
}

function splitFinishCalls(calls) {
  const finish = [];
  const work = [];
  for (const call of calls || []) {
    if (toolName(call) === FINISH_TOOL_NAME) finish.push(call);
    else work.push(call);
  }
  return { finish, work };
}

/** Protocol reminder when the API ignored tool_choice:required and returned text only. */
export const TOOL_PROTOCOL_NUDGE =
  'Call a tool now, or call finish with your final message. Plain text without a tool call is not accepted after tool results.';

/**
 * Heuristic kept for tests / optional guards. The agent loop no longer uses this to
 * decide when to continue — that is tool_choice:required + the finish tool.
 */
export function looksLikeStalledPlan(content) {
  const t = String(content || '').trim();
  if (!t) return true;
  const tail = t.slice(-500);
  const announces =
    /\b(i['’]?ll|i will|let me|going to|i am going to|now (i['’]?ll|i will)|next[, ]?i will)\b/i.test(
      tail
    ) ||
    /\b(make|apply|implement|write|create|update|fix) (the )?(fix|change|patch|edit|update)\b/i.test(
      tail
    ) ||
    (/:\s*$/.test(t) &&
      /\b(fix|make|update|change|edit|implement|create|write|add|apply)\b/i.test(tail));
  if (announces) {
    const deliveredAtEnd =
      /\b(here (is|are) (the )?(fix|patch|change|diff)|i (created|wrote|fixed|updated|applied|ran))\b/i.test(
        tail
      ) || /```[\w.-]*\n[\s\S]+```\s*$/.test(tail);
    return !deliveredAtEnd;
  }
  if (/```/.test(t)) return false;
  if (t.length > 1600) return false;
  const delivered =
    /\b(here (is|are)|result(s)? for|i (created|wrote|found|searched|ran)|created |wrote )\b/i.test(t) ||
    /\bhttps?:\/\//i.test(t);
  if (delivered) return false;
  return /^(looking at|based on (the )?(workspace|directory|listing|results))\b/i.test(t);
}

export async function runLoop({
  messages,
  tools,
  model,
  apiUrl,
  apiKey,
  runTool,
  maxTurns = Number.POSITIVE_INFINITY,
  stream = true,
  settings,
  signal,
  onDelta,
  onTurnStart,
  onRetry,
  onTool,
  onToolDone,
  onAssistantEnd,
} = {}) {
  let history = messages;
  let protocolNudges = 0;
  const useStream = settings?.stream !== undefined ? settings.stream !== false : stream !== false;
  const thinkOn = settings?.thinking !== undefined ? settings.thinking !== false : true;
  const nCtx = Number(settings?.maxContextTokens);
  const promptBudget = contextPromptBudget(
    Number.isFinite(nCtx) && nCtx >= 1024 ? nCtx : DEFAULT_MAX_CONTEXT_TOKENS
  );
  const overflowBudget = Math.min(promptBudget, CONTEXT_SOFT_TOKENS);
  const hasTools = Boolean(tools?.length);

  const complete = (think, toolChoice = 'auto') =>
    chatCompletion({
      apiUrl,
      apiKey,
      messages: history,
      tools,
      model,
      stream: useStream,
      thinking: think,
      toolChoice,
      settings: { ...(settings || {}), thinking: think },
      signal,
      onDelta,
    });

  const shrink = (budget, keep) => {
    history = fitMessagesForContext(history, { budget, tools, keep });
  };

  const appendToolResults = async (calls) => {
    const allParallel =
      calls.length > 1 && calls.every((c) => isParallelSafeTool(toolName(c)));
    if (allParallel) {
      for (const call of calls) onTool?.({ call, summary: toolSummary(call) });
      const results = await Promise.all(
        calls.map(async (call) => {
          throwIfAborted(signal);
          const result = await runTool(call);
          return { call, result };
        })
      );
      for (const { call, result } of results) {
        throwIfAborted(signal);
        onToolDone?.({ call, summary: toolSummary(call), result });
        history = [
          ...history,
          {
            role: 'tool',
            tool_call_id: call.id,
            content: String(result ?? ''),
          },
        ];
      }
      return;
    }
    for (const call of calls) {
      throwIfAborted(signal);
      onTool?.({ call, summary: toolSummary(call) });
      const result = await runTool(call);
      throwIfAborted(signal);
      onToolDone?.({ call, summary: toolSummary(call), result });
      history = [
        ...history,
        {
          role: 'tool',
          tool_call_id: call.id,
          content: String(result ?? ''),
        },
      ];
    }
  };

  const closeWithFinish = async (assistant, finishCalls) => {
    const call = finishCalls[0];
    const msg = finishToolMessage(call) || String(assistant.content || '').trim();
    if (msg) {
      history[history.length - 1] = {
        ...history[history.length - 1],
        content: msg,
      };
    }
    onAssistantEnd?.({ ...assistant, content: msg || assistant.content || null });
    for (const fc of finishCalls) {
      history = [
        ...history,
        {
          role: 'tool',
          tool_call_id: fc.id,
          content: 'finished',
        },
      ];
    }
    return { messages: history, reason: 'stop' };
  };

  for (let turn = 0; turn < maxTurns; turn += 1) {
    throwIfAborted(signal);
    shrink(promptBudget, 8);

    onTurnStart?.();
    const lastRole = [...history].reverse().find((m) => m.role && m.role !== 'system')?.role;
    const last = history[history.length - 1];
    const afterTools = lastRole === 'tool' || lastRole === 'function';
    const afterProtocolNudge = last?.role === 'user' && last?.content === TOOL_PROTOCOL_NUDGE;
    // After tools (or a protocol nudge), require a tool call — finish or real work.
    const toolChoice = hasTools && (afterTools || afterProtocolNudge) ? 'required' : 'auto';
    const nudged = afterProtocolNudge;
    const shouldThink = thinkOn && !nudged && lastRole !== 'tool' && lastRole !== 'function';
    let assistant;
    try {
      assistant = withFallbackTools(await complete(shouldThink, toolChoice));
    } catch (err) {
      if (err?.interrupted || signal?.aborted || /aborted|interrupted/i.test(err?.message || '')) {
        throw Object.assign(err?.interrupted ? err : new Error('Interrupted'), { interrupted: true });
      }
      // Some backends reject tool_choice:required — fall back to auto once.
      if (toolChoice === 'required' && /tool_choice|required/i.test(err?.message || '')) {
        onRetry?.('Provider rejected tool_choice=required; retrying with auto.');
        onTurnStart?.();
        assistant = withFallbackTools(await complete(false, 'auto'));
      } else if (!isContextOverflowError(err)) {
        throw err;
      } else {
        onRetry?.('Request was larger than the model window. Compacting and retrying.');
        shrink(overflowBudget, 4);
        onTurnStart?.();
        assistant = withFallbackTools(await complete(false, toolChoice === 'required' ? 'required' : 'auto'));
      }
    }
    throwIfAborted(signal);
    if (!turnHasOutput(assistant) && shouldThink) {
      onRetry?.('Retrying without thinking (previous reply used up the token budget).');
      onTurnStart?.();
      assistant = withFallbackTools(await complete(false, toolChoice));
    }
    if (!turnHasOutput(assistant)) {
      onAssistantEnd?.(assistant);
      return { messages: history, reason: 'empty' };
    }

    history = [...history, historyMessage(assistant)];

    const calls = assistant.tool_calls || [];
    const { finish, work } = splitFinishCalls(calls);

    if (!calls.length) {
      // Plain text is fine on the first user turn (tool_choice auto). After tools,
      // require a tool call — nudge via protocol, not text sniffing.
      if (hasTools && (afterTools || afterProtocolNudge) && protocolNudges < 2) {
        protocolNudges += 1;
        onAssistantEnd?.(assistant);
        onRetry?.(
          'That reply had no tool call. After tools you must call a tool or finish.'
        );
        history = [...history, { role: 'user', content: TOOL_PROTOCOL_NUDGE }];
        continue;
      }
      onAssistantEnd?.(assistant);
      return { messages: history, reason: 'stop' };
    }

    if (work.length) {
      onAssistantEnd?.(assistant);
      await appendToolResults(work);
      if (finish.length) {
        const msg = finishToolMessage(finish[0]) || String(assistant.content || '').trim();
        for (const fc of finish) {
          history = [
            ...history,
            {
              role: 'tool',
              tool_call_id: fc.id,
              content: 'finished',
            },
          ];
        }
        if (msg) {
          for (let i = history.length - 1; i >= 0; i -= 1) {
            const m = history[i];
            if (
              m.role === 'assistant' &&
              m.tool_calls?.some((tc) => finish.some((fc) => fc.id === tc.id))
            ) {
              history[i] = { ...m, content: msg };
              break;
            }
          }
        }
        return { messages: history, reason: 'stop' };
      }
      continue;
    }

    // finish only
    return closeWithFinish(assistant, finish);
  }
  return { messages: history, reason: 'max_turns' };
}
