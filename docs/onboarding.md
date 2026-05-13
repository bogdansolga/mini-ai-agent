# Onboarding

Welcome. This doc walks a new contributor from "fresh clone" to "shipping changes" in 15 minutes. It complements the [README](../README.md) (quick start) and the [design spec](superpowers/specs/2026-05-13-mini-ai-agent-design.md) (the why behind every decision).

## 1. What this project is

A small terminal CLI that turns a Markdown specification into an actionable plan. You hand it `your-spec.md`, the agent asks clarifying questions, drafts a hierarchical plan with you, and writes it to `workspace/plan.md`.

It's intentionally minimal and pedagogical: ~600 lines of TypeScript, no agent framework, the tool-use loop is plain code you can read top-to-bottom.

## 2. Prerequisites

- **Node.js ≥ 20.11** (we use `import.meta.dirname`)
- **bun** as package manager (install: `curl -fsSL https://bun.sh/install | bash`)
- **Anthropic API key** from [console.anthropic.com](https://console.anthropic.com) → API Keys

## 3. First-time setup

```bash
git clone git@github.com:bogdansolga/mini-ai-agent.git
cd mini-ai-agent
bun install
cp .env.example .env
# Open .env and paste your ANTHROPIC_API_KEY
```

That's it. No build step. `tsx` runs TypeScript directly.

## 4. Run your first session

```bash
bun run start examples/sample-spec.md
```

The agent prints a banner, loads the spec, and waits. Type a message at the `you>` prompt. End the session with `/exit` or Ctrl-D — your history saves to `workspace/.session.json` so you can resume next time.

Try this transcript:

```
you> begin
agent> [asks a clarifying question]
you> [answer it]
agent> [either asks another question or proposes a plan]
...
you> looks good, write it
agent> [calls write_file → workspace/plan.md]
```

## 5. Mental model — how the agent works

**One loop, three components.**

```
your input
   │
   ▼
┌──────────────────────────┐
│  Agent.chat()            │   ← src/agent.ts
│                          │
│  loop:                   │
│    1. Call Claude API    │
│       with full history  │
│       + system prompt    │
│       + tool schemas     │
│    2. If model says      │
│       "use a tool":      │
│         run tool         │   ← src/tools/*.ts
│         push result      │
│         goto 1           │
│    3. If model says      │
│       "I'm done":        │
│         return text      │
└──────────────────────────┘
   │
   ▼
rendered Markdown          ← src/render.ts (marked + marked-terminal)
   │
   ▼
your terminal
```

Three things worth knowing:

- **The API is stateless.** Every turn we re-send the full conversation. The `Agent` class owns `history: MessageParam[]` and replays it. The spec content is wrapped with `cache_control: { type: "ephemeral" }` so subsequent calls hit Anthropic's prompt cache.
- **Tool errors don't break the loop.** A failed tool call comes back to the model as `is_error: true`, so it can self-correct ("file not found → I'll ask the user").
- **The sandbox is real.** All three tools (`read_file`, `write_file`, `search_files`) resolve paths through `src/sandbox.ts`, which refuses anything outside `./workspace/` — including symlink escapes.

## 6. Codebase tour

| File | Responsibility |
|---|---|
| `src/index.ts` | REPL: stdin/stdout, slash commands, session save/load, SIGINT |
| `src/agent.ts` | The tool-use loop. Owns conversation history and prompt caching. |
| `src/tools/index.ts` | Tool registry (`TOOLS` array + `dispatch(name, input)`) |
| `src/tools/files.ts` | Implementations of `read_file`, `write_file`, `search_files` |
| `src/sandbox.ts` | `resolveSafePath` — path-traversal defense |
| `src/prompts.ts` | Loads `prompts/*.md` with `{{var}}` substitution |
| `src/logger.ts` | Timestamped, colored console output (ported from `finances-manager`) |
| `src/render.ts` | Converts agent's Markdown replies to ANSI for the terminal |
| `prompts/system.md` | The agent's role and process — edit to change behavior |
| `prompts/first-message.md` | Template injected as the first user message at boot |

If you're investigating a behavior, start in `src/index.ts` (entry point) and follow imports.

## 7. Configuration

All config lives in `.env`. No hardcoded model names or keys in source.

| Var | Required | Default | Purpose |
|---|---|---|---|
| `ANTHROPIC_API_KEY` | yes | — | API auth |
| `MODEL` | yes | — | e.g. `claude-sonnet-4-6` |
| `MAX_TOKENS` | no | `4096` | Max tokens per response |
| `MAX_ITERATIONS` | no | `10` | Max tool-use loops per turn |
| `DEBUG_LEVEL` | no | `info` | `debug` / `info` / `warn` / `error` |

Set `DEBUG_LEVEL=debug` to see API call counts, token usage per turn, and tool dispatch traces — invaluable when something feels off.

## 8. Slash commands

| Command | What it does |
|---|---|
| `/help` | List commands |
| `/reset` | Clear conversation, re-inject the spec (start over on the same file) |
| `/history` | Print message count and rough token estimate |
| `/exit` | Save session and quit |

Commands are case-insensitive (`/EXIT` works). Ctrl-D triggers `/exit`. First Ctrl-C aborts an in-flight API call; second Ctrl-C within 5s force-quits.

## 9. Common changes

### Adding a new tool

1. Implement the handler in `src/tools/files.ts` (or a new file under `src/tools/`):
   ```ts
   export async function my_tool(args: { ... }): Promise<string> { ... }
   ```
2. Register it in `src/tools/index.ts`:
   - Add an entry to the `TOOLS` array (name, description, JSON schema).
   - Add a `case` in `dispatch()` that validates input and calls your handler.
3. Update `prompts/system.md` to mention the tool — the model decides when to call tools based on the system prompt + tool descriptions.

No changes to `src/agent.ts` needed — the loop is tool-agnostic.

### Changing the agent's behavior

Edit `prompts/system.md`. The file is loaded fresh each run, so no rebuild — restart the REPL and the new prompt is live. Keep it focused: the more rules you add, the less the model holds in working memory.

### Swapping the model

Set `MODEL=` in `.env` to any valid Claude identifier (e.g. `claude-opus-4-7` for harder reasoning, `claude-haiku-4-5-20251001` for cheaper/faster). The code doesn't hardcode capabilities — anything Anthropic's API accepts works.

## 10. Troubleshooting

**`ANTHROPIC_API_KEY is not set`**
Your `.env` is missing or empty. `cp .env.example .env` and paste your key.

**`MODEL is not set`**
Same fix — add a `MODEL=` line.

**`zsh: command not found: tsx`**
You typed `tsx ...` directly. Use `bun run start ...` instead — it resolves the locally-installed `tsx`.

**`404 model: <name>`**
Your `MODEL` value isn't a valid Anthropic model ID. Avoid `-latest` aliases — pin to a published ID like `claude-sonnet-4-6`.

**`tool_use ids were found without tool_result blocks`**
You resumed a session that got interrupted mid-tool-call. Recent versions sanitize on save/load, but if you hit a legacy file: `rm workspace/.session.json` and start over.

**Agent's responses show raw `**bold**` markers**
The model emitted indented list items (which CommonMark treats as code blocks). The `dedentListItems` preprocessor in `src/render.ts` handles common cases; the system prompt also instructs the model to avoid leading whitespace. If it keeps happening, tighten the prompt further.

**Hitting rate limits or "context too long"**
Each turn replays the full history. After many turns or large `read_file` results, you can blow past the context window. Use `/reset` to start fresh on the same spec, or lower `MAX_TOKENS` to free output room.

## 11. Going further

- **Design spec:** [docs/superpowers/specs/2026-05-13-mini-ai-agent-design.md](superpowers/specs/2026-05-13-mini-ai-agent-design.md) — every architectural choice with rationale.
- **Anthropic SDK docs:** <https://docs.anthropic.com/claude/reference> — especially Messages API, tool use, and prompt caching.
- **The full agent in one screen-scroll:** `src/agent.ts` — read it. It's ~130 lines and covers everything that makes this an "agent" rather than a chatbot.
