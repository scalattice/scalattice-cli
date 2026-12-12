<p align="center">
  <img src="https://scalattice.com/resources/images/marketing/earth.png" alt="Scalattice developer CLI" width="100%" />
</p>

# Scalattice CLI

[![npm](https://img.shields.io/npm/v/scalattice-cli.svg)](https://www.npmjs.com/package/scalattice-cli)
[![license](https://img.shields.io/npm/l/scalattice-cli.svg)](./LICENSE)

Sign in from a terminal, land in an interactive CLI, mint an account management key (`slt_mgmt_...`) for automation, create an inference API key (`slt_...`) for OpenAI-compatible SDKs, check credits, and manage a provider fleet. **Bracket** is the coding harness in this same package (`scalattice bracket`). The package also includes an MCP server for other editors, and Bracket can call other MCP servers as a client.

**Product:** [scalattice.com/cli](https://scalattice.com/cli/) · **npm:** [scalattice-cli](https://www.npmjs.com/package/scalattice-cli) · **Cloud docs:** [developers#cli](https://scalattice.cloud/docs/developers#cli) · [providers#fleet-api](https://scalattice.cloud/docs/providers#fleet-api) · **Installer:** [scalattice.cloud/install/cli](https://scalattice.cloud/install/cli)

Requires Node.js 18 or newer when you install with npm. The curl installer downloads a private Node 22 runtime if Node 18+ is missing.

## Install

```bash
# Paste-friendly. Installs a local Node runtime if you do not have Node 18+.
curl -fsSL https://scalattice.cloud/install/cli | sh

# Or with npm, if your user can write the npm global prefix.
npm install -g scalattice-cli
```

The installed command is `scalattice`. `scalattice-cli` runs the same program.

If `npm install -g` fails with `EACCES`, npm is trying to write a prefix your user cannot write, often `/usr/local`. Install into your home prefix instead. `~/.local/bin` needs to be on `PATH`:

```bash
npm install -g scalattice-cli --prefix "$HOME/.local"
```

The curl installer does this fallback on its own when the npm global prefix is not writable.

From a checkout of this repo:

```bash
node ./bin/scalattice.js
node ./bin/scalattice.js --help
```

You can also sign in on [Cloud /auth](https://scalattice.cloud/auth) and run the curl command shown there. That stores a session in the CLI config file, signs the browser tab in, installs this CLI if needed, and opens the prompt.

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

`login` stores a session only. It emails a magic code, then writes the session to the config file. For the OpenAI SDK, create an inference key and export it:

```bash
scalattice developers keys create
export SCALATTICE_API_KEY=slt_...
eval "$(scalattice init)"
```

`scalattice init` prints `SCALATTICE_API_KEY`, `OPENAI_API_KEY`, and `OPENAI_BASE_URL`. It reads the inference key from the environment. It does not read the CLI session, and it does not store the key.

One-shot commands from any shell still work: `scalattice login`, `scalattice whoami`, and the rest.

Then use any OpenAI SDK:

```python
from openai import OpenAI
client = OpenAI()  # uses OPENAI_BASE_URL + OPENAI_API_KEY
print(client.models.list())
```

Default Cloud URL: `https://scalattice.cloud`. Default inference URL: `https://api.scalattice.cloud/v1`.

## Keys

| Prefix | Role |
| --- | --- |
| `slt_mgmt_...` | Account management: credits, inference-key create/list/roll/revoke, fleet |
| `slt_...` | Inference only: chat, vision, images, and speech on `api.scalattice.cloud` |
| `slt_provider_...` | Machine agent token. `provider machines create` and `roll` print it once. It belongs on the GPU host that runs `scalattice-agent`. |

These keys are not interchangeable. A management key cannot call the inference API. An inference key cannot manage the account or fleet. A provider token is for the host agent, not for Bracket.

Create management keys on [Account](https://scalattice.cloud/account) or with `scalattice account keys create` if you need a long-lived secret for MCP. The account CLI itself uses your session. It does not store API keys or management keys in `config.json`.

## Commands

Inside the prompt, drop the `scalattice` prefix. From a normal terminal, keep it. `scalattice-cli` accepts the same arguments as `scalattice`.

| Command | What it does |
| --- | --- |
| `scalattice` | Interactive prompt (`login`, `whoami`, and the rest) |
| `login [--email you@example.com]` | Email a magic code and store the session |
| `logout` | Clear the stored session |
| `developers keys list\|create\|roll\|revoke` | Inference API keys. Create, roll, and the first print show the secret once. The CLI does not store it. |
| `account keys list\|create\|roll\|revoke` | Account management keys. The secret is printed once and is not stored. |
| `init` | Print env exports for the current `SCALATTICE_API_KEY` or `OPENAI_API_KEY` |
| `credits` | Wallet balance and model grants |
| `whoami` | CLI version, Cloud URL, API URL, session, account, and inference key source |
| `update` | Check npm and install `scalattice-cli@latest` into this prefix |
| `update --check` | Report whether a newer npm version exists, without installing |
| `provider machines` | List fleet machines (id, status, token last four) |
| `provider machines create [--name NAME]` | Add a machine and print `slt_provider_...` once |
| `provider machines roll --machine ID` | New token for an existing machine, printed once |
| `provider machines revoke --machine ID` | Remove a never-connected machine |
| `provider earnings` | Fleet earnings |
| `provider pause` / `resume` | Pause or resume the whole fleet |
| `provider schedule --machine ID --mode always\|paused\|windows [--windows JSON]` | Patch one machine schedule. `--windows` is a JSON array of `{days,start,end}`. |
| `provider reconnect --machine ID` | Ask Cloud to reconnect one machine |
| `mcp` | MCP stdio server. Run `scalattice mcp` from a normal terminal, not inside the prompt. |
| `bracket` | Coding harness. Reads and edits files and runs commands in the workspace. |
| `bracket api [list\|add\|use\|remove\|url\|key]` | OpenAI-compatible endpoints. Scalattice is built in. `bracket provider` is an alias. |
| `bracket api key [show\|set\|new\|roll\|revoke]` | Key for the active endpoint. `bracket key` is an alias. `--show` prints the secret. |

Aliases, any capitalization: `developer`/`developers`, `provider`/`providers`, `machine`/`machines`, `key`/`keys`, and `bracket`/`brackets`. `backet`, `braket`, and `brackett` also open Bracket.

`scalattice --help` prints the account CLI help. `scalattice bracket --help` prints Bracket flags and slash commands.

## Config, data, and environment

Unix config directory: `~/.config/scalattice/` (or `$XDG_CONFIG_HOME/scalattice/`).
Windows config directory: `%APPDATA%\scalattice\`. A legacy Git Bash `~/.config/scalattice/config.json` is copied into `%APPDATA%\scalattice\` when the Windows file is missing.

| File | Contents |
| --- | --- |
| `config.json` | Session token and email only. Mode `0600`. Keys are never written here. |
| `bracket.key` | Bracket inference key for the Scalattice endpoint. Mode `0600`. |
| `bracket.providers.json` | Custom OpenAI-compatible Bracket endpoints. |
| `mcp.json` | MCP servers Bracket can call. |
| `skills/*.md` | User skills Bracket can attach to a turn. |

Unix data directory: `~/.local/share/scalattice/` (or `$XDG_DATA_HOME/scalattice/`).
Windows data directory: `%LOCALAPPDATA%\scalattice\`.

Bracket chats live in `bracket-sessions/` under that data directory. File rewind snapshots live in `bracket-checkpoints/`.

Environment overrides:

| Variable | Purpose |
| --- | --- |
| `SCALATTICE_CLOUD_URL` | Cloud origin. Default `https://scalattice.cloud`. |
| `SCALATTICE_API_URL` | Inference base URL. Default `https://api.scalattice.cloud/v1`. |
| `SCALATTICE_SESSION_TOKEN` | Session token override. |
| `SCALATTICE_API_KEY` | Inference key. Wins over `bracket.key`. |
| `OPENAI_API_KEY` | Accepted as an inference-key alias. |
| `SCALATTICE_MGMT_KEY` | Management key for MCP when there is no CLI session. |
| `SCALATTICE_BRACKET_MODEL` | Preferred Bracket catalog model. |
| `SCALATTICE_STREAM` | Bracket streaming on or off. |
| `SCALATTICE_THINKING` | Bracket thinking on or off. |
| `SCALATTICE_REGION` | `auto`, `us`, `eu`, or `ap`. |
| `SCALATTICE_VET_REPLICAS` | `1`, `2`, or `3`. |
| `SCALATTICE_SECURITY` | `tier1` or `tier2.5`. |
| `SCALATTICE_BRACKET_SANDBOX` | `off` or `docker`. |
| `SCALATTICE_NO_UPDATE` | Skip the automatic npm update check. |
| `SCALATTICE_CONFIG_DIR` | Override the config directory. |
| `SCALATTICE_DATA_DIR` | Override the data directory. |

On a terminal, the CLI checks npm every few hours and updates itself when it can write the install prefix. `scalattice update` does that immediately. `--no-update` or `SCALATTICE_NO_UPDATE=1` skips the check. `mcp` and `init` never auto-update, because their stdout is consumed by another program.

## Bracket

Bracket is the coding harness in this CLI. `scalattice bracket` takes over the terminal. `scalattice` with no arguments is still the account prompt.

Bracket uses the Scalattice brand palette: galaxy black, seal grey, and sunny orange. Terminals cannot load Space Grotesk. Use a clean monospace face if you want the UI to feel closest to scalattice.com.

```bash
scalattice bracket
scalattice bracket "fix the failing tests"
scalattice bracket --print "what does this repo do?"
scalattice bracket --yolo "apply the refactor"
scalattice bracket --continue
scalattice bracket --image shot.png "what is wrong in this screenshot?"
```

Interactive Bracket reopens the last chat. Entering a workspace opens the last chat in that workspace. `--continue` is required to reopen the last chat with `--print`.

### Bracket auth

Bracket auth is separate from CLI login. Set a developer inference key (`slt_...`) yourself:

```bash
export SCALATTICE_API_KEY=slt_...
scalattice bracket api key set slt_...
```

Or open Bracket first and run `/api key set slt_...`. That writes the key for the active endpoint. For Scalattice, the file is `bracket.key` in the config directory.

`OPENAI_API_KEY` is accepted as an alias for the env key. The env key wins over the file. An account management key (`slt_mgmt_...`) and a provider token (`slt_provider_...`) cannot call the inference API.

Optional mint: `scalattice bracket api key new` or `/api key new` creates a Cloud key named `CLI bracket`. That mint step needs a CLI login. You can open Bracket without a key, then set or mint one.

```bash
scalattice bracket api key            # source, last four, path. No secret.
scalattice bracket api key set slt_...
scalattice bracket api key new        # mint. Needs CLI login.
scalattice bracket api key roll
scalattice bracket api key revoke
scalattice bracket api key --show     # print the full secret
```

Inside Bracket, `/api key` never prints the full secret. `/key` and `/provider` still work as aliases for `/api`.

Custom endpoints:

```bash
scalattice bracket api add local http://127.0.0.1:8000
scalattice bracket api use local
scalattice bracket api key set SECRET
```

`/api add NAME URL` adds `https://` when the scheme is missing and adds `/v1` when the URL does not already end in `/v1`. Scalattice cannot be removed. `/api url URL` changes the URL of the active custom endpoint.

### Models, routing, and inference options

With the router on, the default model choice is `auto`. An advisor, the smallest chat model in the live catalog, classifies the turn and picks a model, tools, and a few files. `/model ID` or `--model ID` pins a catalog model until you run `/model auto`. If nothing is pinned and the catalog has no advisor pick, the fallback catalog id is `qwen-3-coder-30b-a3b`. `SCALATTICE_BRACKET_MODEL` sets the preferred catalog model.

`/mode auto` is the default. The advisor picks `ask`, `plan`, or `agent` for that turn.

| Mode | Behavior |
| --- | --- |
| `ask` | Answer only. No tools. |
| `plan` | Read-only tools. Propose a plan. A yes in the chat lets the next turn execute. |
| `agent` | Full tools, including edits and shell. |

`--plan`, `--ask`, and `--agent` pin those modes. `/ask`, `/plan`, `/agent`, and `/auto` are slash shortcuts.

Streaming is on by default and puts `scalattice.vetReplicas: 1` plus `scalattice.security: "tier1"` in the JSON body. The API requires that object. Thinking is on by default. Toggle with `--no-stream`, `--no-think`, `--region auto|us|eu|ap`, `--vet 1|2|3`, `--security tier1|tier2.5`, or the matching slash commands. Vet values above 1, and `tier2.5`, turn streaming off. Image generation (`/v1/images/generations` and `/v1/images/edits`) and speech (`/v1/audio/speech`) use the same `scalattice` object. Bracket chat and vision stay on `/v1/chat/completions`.

### Flags

| Flag | What it does |
| --- | --- |
| `--yolo`, `--auto`, `--dangerously-skip-permissions` | Skip approval prompts for shell and writes. |
| `--print`, `-p` | One shot, then exit. Writes and shell still need `--yolo` when stdin is not a TTY. |
| `--model ID` | Pin a catalog model. |
| `--cwd PATH` | Workspace root. Default is the current directory. |
| `--max-turns N` | Optional cap on model and tool turns. Unset means no limit. |
| `--continue`, `-c` | Resume the last Bracket chat. Required for `--print`. |
| `--stream` / `--no-stream` | SSE streaming. Default on. Streaming needs vet 1 and tier1. |
| `--think` / `--no-think` | Request model thinking on the last user turn. Default on. |
| `--router` / `--no-router` | Per-turn advisor. Default on. |
| `--mode auto\|ask\|plan\|agent` | Tool mode. Default `auto`. |
| `--region auto\|us\|eu\|ap` | `body.scalattice.region`. Default `auto`. |
| `--vet 1\|2\|3` | `body.scalattice.vetReplicas`. Values above 1 turn streaming off. |
| `--security tier1\|tier2.5` | `body.scalattice.security`. `tier2.5` turns streaming off. |
| `--sandbox off\|docker` | Tool shell isolation. Default `off`. |
| `--image PATH`, `-i PATH` | Attach image files to the first prompt. Repeatable, or comma-separated. |

### Slash commands

`/help` lists commands. `/help stream` (or `region`, `vet`, `settings`, `chat`, `api`, `workspace`) explains one.

| Command | What it does |
| --- | --- |
| `/help [command]` | List commands, or explain one. |
| `/settings` | Labeled stream, think, region, vet, security, model, and mode. |
| `/stream`, `/think`, `/region`, `/vet`, `/security` | Change one inference option. Bare command toggles or shows the current value. |
| `/model [id\|auto]` | Pin a catalog model, or return to auto-pick. |
| `/mode [auto\|ask\|plan\|agent]` | Change tool mode. |
| `/router [on\|off]` | Turn the per-turn advisor on or off. |
| `/yolo [on\|off]` | Skip or restore approval prompts. |
| `/credits` | Wallet and model grants. |
| `/whoami` | CLI version, API URL, and inference key source. Does not dump the Cloud session. |
| `/api ...` | Endpoints and keys. |
| `/chat [list\|new\|n\|id\|rename\|move\|rm]` | List, open, rename, move, or delete chats in this scope. |
| `/new` | Start a blank chat. Same as `/chat new`. |
| `/rename`, `/delete` | Rename or delete a chat. `/forget` and `/chat rm` are aliases. |
| `/workspace ...` | Named project shelves with their own chat history. |
| `/compact` | Shrink earlier turns and keep a short summary. |
| `/rewind` | Restore files from the last write or edit checkpoint. |
| `/checkpoints` | List file rewind points for this chat. |
| `/mcp` | Show MCP servers Bracket loaded. |
| `/agents` | List spawned agents and shared findings for this chat. |
| `/skills` | List project and user skills. |
| `/tools` | List tools the model can call. |
| `/voice [hold\|tap\|off]` | Dictate prompts. |
| `/terminal-setup` | Map Shift+Enter to newline in Cursor or VS Code. Reload the window afterward. |
| `/clear` | Start a blank chat. |
| `/exit` | Save the session and leave. `/quit` does the same. |

Scope: Global means no named workspace. Inside a workspace, chat lists and the explorer show only that workspace. Tools run in the workspace root path.

```
/workspace
/workspace list
/workspace use NAME
/workspace exit
/workspace add NAME [PATH]
/workspace here
/workspace move
/workspace move global
/workspace rm [NAME]
```

`/workspace rm` removes the workspace and its chat history.

### Keys, input, and images

| Input | Action |
| --- | --- |
| Enter | Send |
| Shift+Enter or Ctrl+J | Newline |
| Ctrl+Left / Ctrl+Right | Move by word |
| Ctrl+Backspace or Ctrl+W | Delete the previous word |
| Up / Down | Recall recent slash commands |
| Ctrl+Up / Ctrl+Down, PgUp / PgDn | Scroll the transcript |
| Tab | Complete commands, flags, models, and chat ids |
| Ctrl+V or Alt+V | Paste a clipboard screenshot |
| Drag and drop, or a path in the prompt | Attach an image |

Ctrl+J works in every terminal. Shift+Enter in Cursor or VS Code often needs `/terminal-setup`.

`/voice hold` records while Space is held and inserts the transcript on release. `/voice tap` starts on the first tap and inserts on the second. Dictation needs `sox`, `ffmpeg`, or `arecord`. Transcription uses the endpoint `/v1/audio/transcriptions` when that endpoint provides it, otherwise a local whisper install.

### Tools, memory, and project files

The model can call workspace tools: `bash`, `read_file`, `write_file`, `edit_file`, `glob`, `grep`, `list_dir`, `todo_write`, `git_diff`, `diagnostics`, background shell jobs, `web_search`, and `web_fetch`. File tools stay inside the workspace root. `web_fetch` allows public `http` and `https` URLs and blocks localhost and private addresses. `diagnostics` runs `tsc --noEmit` and eslint when the workspace has those configs.

Approvals: shell, write, and edit ask before running unless yolo is on.

Project instructions are loaded from `AGENTS.md`, `CLAUDE.md`, `BRACKET.md`, and `.scalattice/instructions.md`, walking from the workspace toward parent directories.

Durable project memory lives in `.scalattice/memory.md` and `.scalattice/memory/`. The model can also keep a shared blackboard for notes, findings, and child agents.

Skills are Markdown files in `.scalattice/skills/` and in `skills/` under the config directory. The advisor may attach a matching skill to the turn.

Hooks live in `.scalattice/hooks.json`. Events are `UserPromptSubmit`, `PreToolUse`, and `PostToolUse`. Each event can be a command string or an array of commands.

Multi-agent: the model can `spawn_agent` and `await_agents`. Built-in roles are orchestrator, coder, researcher, and reviewer. Add `.scalattice/agents/*.json` for custom roles. `/agents` lists child runs.

### Sandbox

Shells run on the host by default, with secrets removed from the tool environment. That includes `SCALATTICE_*`, `OPENAI_*`, and names ending in `_API_KEY`, `_SECRET`, `_TOKEN`, `_PASSWORD`, or `_CREDENTIALS`.

`--sandbox docker` or `SCALATTICE_BRACKET_SANDBOX=docker` runs the shell in `alpine:3.20` with the workspace bind-mounted at `/workspace` and with no network. Docker must be on `PATH`. Docker sandbox is not supported on Windows yet.

### Sessions

Chats are stored locally under the data directory `bracket-sessions/`. `--continue` reopens the last chat for a one-shot `--print` run. Interactive Bracket already reopens the last chat.

## Provider fleet

```bash
scalattice login
scalattice provider machines create --name gpu-1
scalattice provider machines
scalattice provider machines roll --machine ID
scalattice provider schedule --machine ID --mode paused
scalattice provider reconnect --machine ID
scalattice provider pause
scalattice provider resume
scalattice provider earnings
```

Create and roll print `slt_provider_...` once. Put that token on the host with `scalattice-agent`. See [Fleet API docs](https://scalattice.cloud/docs/providers#fleet-api).

The host agent command is `scalattice-agent`. This package does not install or start the agent.

## MCP

Two directions:

1. **Bracket as client.** Other servers' tools appear in Bracket. Put this in `mcp.json` in the config directory, or in `.scalattice/mcp.json` in the workspace:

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

Stdio (`command` and `args`) and remote HTTP/SSE (`url`, optional `headers` or `auth`) are supported. Workspace config overrides the user file for the same server name. `/mcp` shows status. Third-party MCP servers work if they speak MCP. There are no vendor-specific plugins.

2. **Scalattice as server.** After `login`, run `scalattice mcp` so other editors can check credits, list catalog models, and manage your provider fleet. For a headless process, set `SCALATTICE_MGMT_KEY`.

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

The server can report configured endpoints and whether a session or key is present, without printing secrets. With a CLI session or `SCALATTICE_MGMT_KEY`, it can show credits and manage your fleet: list machines, show earnings, pause or resume the fleet, and reconnect a machine. With an inference key in the environment, it can list catalog models and pricing. It does not expose Bracket file tools.

## License

MIT
