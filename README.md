<p align="center">
  <img src="https://raw.githubusercontent.com/scalattice/scalattice-cli/production/media/earth.png" alt="Scalattice developer CLI" width="100%" />
</p>

# Scalattice CLI

[![npm](https://img.shields.io/npm/v/scalattice-cli.svg)](https://www.npmjs.com/package/scalattice-cli)
[![license](https://img.shields.io/npm/l/scalattice-cli.svg)](./LICENSE)

Sign in from a terminal, land in an interactive CLI, mint an account management key (`slt_mgmt_…`) for automation, create an inference API key (`slt_…`) for OpenAI-compatible SDKs, check credits, and manage a provider fleet. **Bracket** is the coding harness in this same binary (`scalattice bracket`). Optional MCP mode for other editors.

**Product:** [scalattice.com/cli](https://scalattice.com/cli/) · **npm:** [scalattice-cli](https://www.npmjs.com/package/scalattice-cli) · **Cloud docs:** [developers#cli](https://scalattice.cloud/docs/developers#cli) · [providers#fleet-api](https://scalattice.cloud/docs/providers#fleet-api) · **Installer:** [scalattice.cloud/install/cli](https://scalattice.cloud/install/cli)

## Install

```bash
# Paste-friendly (installs a local Node runtime if you do not have Node 18+)
curl -fsSL https://scalattice.cloud/install/cli | sh

# Or with npm (Node 18+)
npm install -g scalattice-cli
```

Or sign in on [Cloud /auth](https://scalattice.cloud/auth) and run the curl command shown there. That stores a session in `~/.config/scalattice/config.json` (or `%APPDATA%\scalattice` on Windows), signs the browser tab in, installs this CLI if needed, and opens the prompt.

## Quick start

```bash
scalattice
```

You get a `scalattice>` prompt. Type commands without the `scalattice` prefix:

```
scalattice> whoami
scalattice> login
scalattice> credits
scalattice> help
scalattice> exit
```

`login` stores a session only. For the OpenAI SDK, create a key and export it:

```bash
scalattice developers keys create
eval "$(scalattice init)"   # after SCALATTICE_API_KEY is in the env
```

One-shot from any shell still works: `scalattice login`, `scalattice whoami`, and the rest.

Then use any OpenAI SDK:

```python
from openai import OpenAI
client = OpenAI()  # uses OPENAI_BASE_URL + OPENAI_API_KEY
print(client.models.list())
```

## Keys

| Prefix | Role |
| --- | --- |
| `slt_mgmt_…` | Account management: credits, inference-key CRUD, fleet |
| `slt_…` | Inference only (chat, vision, images, speech via `api.*`) |
| `slt_provider_…` | Machine agent token (`provider machines create` / `roll`; goes on the GPU host) |

Create management keys on [Account](https://scalattice.cloud/account) or `account keys create` if you need a long-lived secret for MCP. The CLI itself uses your session.

## Commands

Inside the prompt, drop the `scalattice` prefix. From a normal terminal, keep it.

| Command | What it does |
| --- | --- |
| `scalattice` | Interactive prompt (`login`, `whoami`, …) |
| `login` / `logout` | Session only (what `config.json` stores) |
| `developers keys list|create|roll|revoke` | Inference API keys (prints secret once; not stored) |
| `account keys list|create|roll|revoke` | Account management keys (prints secret once; not stored) |
| `init` | Print env exports (`SCALATTICE_API_KEY` plus OpenAI SDK aliases) |
| `credits` | Wallet + model grants |
| `whoami` | Show CLI version / session / account |
| `update` | Check npm and install `scalattice-cli@latest` into this prefix |
| `provider machines` | List fleet (id, status, token last four) |
| `provider machines create` | Add a machine (prints `slt_provider_…` once) |
| `provider machines roll` | New token for an existing machine (prints once) |
| `provider machines revoke` | Remove a never-connected machine |
| `provider earnings` | Fleet earnings |
| `provider pause` / `resume` | Pause or resume all machines |
| `provider schedule` | Patch one machine’s schedule |
| `mcp` | MCP stdio server (run as `scalattice mcp`, not inside the prompt) |
| `bracket` | Coding harness: read/edit files and run commands in this directory |
| `bracket api [list\|add\|use\|remove]` | OpenAI-compatible endpoints (Scalattice is builtin; `bracket provider` is an alias) |
| `bracket api key [show\|set\|new\|roll\|revoke]` | Key for the active endpoint (`bracket.key` for Scalattice; `--show` prints the secret) |

`developer`/`developers`, `provider`/`providers`, `machine`/`machines`, `key`/`keys`, and `bracket`/`brackets` are aliases (any capitalization).

Config: `~/.config/scalattice/config.json` (mode `0600`): session + email only. Keys are never written there. Bracket may store its own inference key at `~/.config/scalattice/bracket.key` (also `0600`).

Env overrides: `SCALATTICE_CLOUD_URL`, `SCALATTICE_API_URL`, `SCALATTICE_API_KEY`, `SCALATTICE_MGMT_KEY`, `SCALATTICE_SESSION_TOKEN`, `SCALATTICE_BRACKET_MODEL`, `SCALATTICE_STREAM`, `SCALATTICE_THINKING`, `SCALATTICE_REGION`, `SCALATTICE_VET_REPLICAS`, `SCALATTICE_SECURITY`, `SCALATTICE_NO_UPDATE`.

On a terminal the CLI checks npm every few hours and updates itself when the install prefix is writable. `scalattice update` does it immediately. `--no-update` or `SCALATTICE_NO_UPDATE=1` skips that. MCP and `init` never auto-update (their stdout is consumed).

## Bracket

Bracket is the coding harness in this CLI. `scalattice bracket` takes over the terminal. `scalattice` with no args is still the account prompt.

Look: Bracket uses the Scalattice brand palette (galaxy black, seal grey, sunny orange). Terminals cannot load Space Grotesk — use a clean monospace face if you want the UI to feel closest to scalattice.com.

Multi-agent: the model can `spawn_agent` / `await_agents` (roles: orchestrator, coder, researcher, reviewer, or `.scalattice/agents/*.json`). Shared blackboard + durable `.scalattice/memory*`. `/agents` lists child runs.

Sandbox: shells run on a hardened host by default (secrets scrubbed from tool env). Optional isolation: `--sandbox docker` (requires Docker; workspace bind-mounted, no network).

```bash
scalattice login
scalattice bracket
scalattice bracket "fix the failing tests"
scalattice bracket --print "what does this repo do?"
scalattice bracket --yolo "apply the refactor"
```

Bracket auth is separate from CLI login. Set a **developer inference key** (`slt_…`) yourself: `export SCALATTICE_API_KEY=slt_…` (`OPENAI_API_KEY` is an alias), `scalattice bracket api key set slt_…`, or open Bracket and run `/api key set slt_…` (writes `~/.config/scalattice/bracket.key`). An account management key (`slt_mgmt_…`) cannot call the inference API. Env wins over the file. Optional: `scalattice bracket api key new` / `/api key new` mints a Cloud key named `CLI bracket` (that mint step alone needs CLI login).

```bash
scalattice bracket api key           # source, last four, path (no secret)
scalattice bracket api key set slt_… # save a key
scalattice bracket api key new       # mint (needs CLI login)
scalattice bracket api key --show    # print the full secret
```

Inside Bracket: `/api`, `/api key`, `/api key set`, `/api key new`, `/api key roll`, `/api key revoke`. `/key` and `/provider` still work as aliases. `/api key` never prints the full secret. Default model is `qwen-3-coder-30b-a3b` (override with `--model` or `SCALATTICE_BRACKET_MODEL`).

Streaming is on by default and puts `scalattice.vetReplicas: 1` plus `scalattice.security: "tier1"` in the JSON body (required by the API). Thinking is on by default. Toggle with `--no-stream`, `--no-think`, `--region auto|us|eu|ap`, `--vet 1|2|3`, `--security tier1|tier2.5`, or the matching slash commands. Multi-vet or `tier2.5` turns streaming off. Image generation (`/v1/images/*`) and speech (`/v1/audio/speech`) use the same `scalattice` object; Bracket chat/vision stay on `/v1/chat/completions`.

Inside the prompt: `/help` lists commands; `/help stream` (or region, vet, settings, chat) explains one. `/settings` prints labeled inference options. `/chat list` shows this scope; `/chat 2` switches; `/chat new` or `/new` starts a blank one. `/workspace` keeps named project shelves. `/compact` `/model` `/yolo` `/credits` `/whoami` `/api`. Shell and file writes ask before running unless you pass `--yolo` (also `--auto` / `--dangerously-skip-permissions`).

Chats are stored locally under `~/.local/share/scalattice/bracket-sessions/` (or `%LOCALAPPDATA%\scalattice\bracket-sessions` on Windows). `--continue` resumes the last chat in this workspace.

`--print` is one-shot (CI / scripts) and does not open the TUI. Writes and shell still need `--yolo` when stdin is not a TTY.

## Provider fleet

```bash
scalattice login
scalattice provider machines create
scalattice provider machines
scalattice provider pause   # or resume
```

See [Fleet API docs](https://scalattice.cloud/docs/providers#fleet-api).

## MCP

Two directions:

1. **Bracket as client** — other servers’ tools appear in Bracket. Put this in `~/.config/scalattice/mcp.json` or `.scalattice/mcp.json`:

```json
{
  "mcpServers": {
    "filesystem": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-filesystem", "."]
    },
    "remote": {
      "url": "http://127.0.0.1:9876/mcp"
    }
  }
}
```

Stdio (`command`/`args`) and remote HTTP/SSE (`url`, optional `headers` / `auth`) are supported. `/mcp` shows status. Third-party MCP servers work if they speak MCP — no vendor-specific plugins.

2. **Scalattice as server** — after `login`, run `scalattice mcp` so other editors can call credits/fleet tools. Headless: set `SCALATTICE_MGMT_KEY`.

```json
{
  "mcpServers": {
    "scalattice": {
      "command": "scalattice",
      "args": ["mcp"]
    }
  }
}
```

## License

MIT
