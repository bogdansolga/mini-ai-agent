# Mini AI Agent

A terminal-based AI agent that breaks down Markdown spec documents into actionable plans, via direct Anthropic SDK integration.

> New here? See **[docs/onboarding.md](docs/onboarding.md)** for the 15-minute tour — setup, mental model, codebase map, and troubleshooting.

## What it does

The agent reads a Markdown specification, asks clarifying questions to understand your intent, proposes a hierarchical breakdown of tasks and phases, and writes the approved plan to `workspace/plan.md`. Built directly on `@anthropic-ai/sdk` to keep the tool-use loop transparent for learning.

## Requirements

- Node.js 20+
- An `ANTHROPIC_API_KEY` (get one at https://console.anthropic.com)

## Setup

```bash
bun install
cp .env.example .env
# Open .env and paste your API key
```

## Run

```bash
bun run start <path-to-spec.md>

# Example:
bun run start examples/sample-spec.md
```

Type messages to chat with the agent. Type `/help` to see slash commands.

## Slash commands

| Command | Effect |
|---------|--------|
| `/help` | Show available commands |
| `/reset` | Clear conversation, reload the spec |
| `/history` | Show message count and token estimate |
| `/exit` | Save session and quit |

You can also press Ctrl-D to exit gracefully.

## Architecture

For the full design, see [`docs/superpowers/specs/2026-05-13-mini-ai-agent-design.md`](docs/superpowers/specs/2026-05-13-mini-ai-agent-design.md).

**Brief overview:**
- `src/index.ts` — REPL entry point and CLI parsing
- `src/agent.ts` — Agent class with tool-use loop and conversation history
- `src/tools/` — File tools (`read_file`, `write_file`, `search_files`)
- `prompts/` — Static prompt templates loaded and rendered at startup

## Workspace sandbox

All file I/O from the agent is restricted to `./workspace/`. The input spec can live anywhere on your filesystem, but the agent's tools only read and write within the sandbox. This keeps the agent confined and safe: it can search files, read back what it wrote, and nothing more.

## Environment variables

| Variable | Required | Default | Purpose |
|----------|----------|---------|---------|
| `ANTHROPIC_API_KEY` | Yes | — | API authentication |
| `MODEL` | Yes | — | Model identifier (e.g. `claude-sonnet-4-6-latest`) |
| `MAX_TOKENS` | No | `4096` | Max tokens per response |
| `MAX_ITERATIONS` | No | `10` | Max tool-use loops per user turn |
| `DEBUG_LEVEL` | No | `info` | Logger level: `debug` / `info` / `warn` / `error` |

Set these in your `.env` file.

## Demo (web) — Doc Correlator

```bash
bun install
cp .env.example .env   # fill ANTHROPIC_API_KEY, MODEL, CONFLUENCE_* ; Drive uses the OAuth token file
bun run web            # http://localhost:4321
```

Type a topic (e.g. "onboarding"). Watch the agent **Analyze → Plan**, click **Approve plan**,
then watch it **Execute** searches across Confluence + Google Drive and produce a correlation
brief. Rehearse offline with `CANNED=1 bun run web` (stubs the connectors, not the model).
