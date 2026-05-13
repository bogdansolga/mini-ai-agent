# Mini AI Agent — Design

**Date:** 2026-05-13
**Status:** Draft (pending user review)

## 1. Purpose

A small, terminal-based AI agent that helps a user turn a Markdown specification document into an actionable, hierarchical plan. The agent reads the spec on startup, asks clarifying questions, proposes a breakdown, iterates with the user, and writes the approved plan to `workspace/plan.md`.

The project doubles as a learning artifact: the tool-use loop is implemented directly against the Anthropic SDK so the full agent mechanism is visible in a few hundred lines.

## 2. Scope

**In scope**
- Single-spec planning sessions (one Markdown input → one Markdown plan).
- Interactive REPL chat in the terminal.
- Three file-oriented tools, all sandboxed to `./workspace/`.
- Session persistence across REPL restarts.
- Prompt caching for the static spec content.

**Out of scope**
- Multi-spec or multi-project sessions.
- Web UI or API server.
- Tool calls outside the sandbox (network, shell, arbitrary FS).
- Production hardening (rate limiting, retries with backoff, telemetry).

## 3. Stack

- **Language:** TypeScript on Node.js (ESM).
- **SDK:** `@anthropic-ai/sdk` (direct, no higher-level framework).
- **Runtime entry:** `tsx src/index.ts <spec.md>`.
- **Model:** `claude-sonnet-4-6` by default, overridable via `MODEL` env var.
- **Other deps:** `dotenv` for env loading. Tests use `node --test` (built-in).

## 4. Architecture

```
src/
  index.ts        REPL entry + CLI arg parsing
  agent.ts        Agent class (tool-use loop, history, caching)
  prompts.ts      Load + render prompt templates from prompts/
  tools/
    index.ts      TOOLS array + dispatch(name, input)
    files.ts      read_file, write_file, search_files
  sandbox.ts      resolveSafePath() — blocks path traversal
prompts/
  system.md       Agent role + process
  first-message.md  Template with {{filename}} and {{content}}
workspace/        Agent sandbox (gitignored except plan.md examples)
examples/
  sample-spec.md  Tiny spec for smoke-testing
docs/superpowers/specs/
  2026-05-13-mini-ai-agent-design.md   (this doc)
```

### Module boundaries

- **`index.ts`** — knows stdin/stdout, CLI args, the `Agent` class. Nothing about Anthropic or tools.
- **`agent.ts`** — knows the Anthropic SDK, conversation history, the tool-use loop, and the tool *dispatcher* (by name). Does **not** know what individual tools do.
- **`prompts.ts`** — knows the filesystem layout of `prompts/` and a tiny `{{var}}` substitution. Nothing else.
- **`tools/*.ts`** — know their own logic and the `sandbox` helper. Do **not** know about Anthropic or the agent.
- **`sandbox.ts`** — knows paths only.

### Data flow (per user turn)

```
user line
  → Agent.chat(text)
    → history.push(user msg)
    → loop:
        response = anthropic.messages.create(history, TOOLS, system)
        history.push(assistant msg)
        if stop_reason === "tool_use":
          execute tool_use blocks in parallel
          history.push(tool_result msg)
          continue
        else:
          break
    → final assistant text
  → printed to terminal
```

## 5. Prompts (loaded from Markdown)

All prompts live as `.md` files under `prompts/` and are loaded once at startup via `prompts.ts`. The loader supports `{{var}}` substitution and throws on missing placeholders.

### `prompts/system.md` (verbatim, used as the API `system` param)

> You are a planning assistant. The user has given you a Markdown specification document and wants your help breaking it down into an **actionable plan**.
>
> **Your process:**
> 1. Read the spec carefully. Identify the goal, scope, constraints, and any ambiguities.
> 2. Ask the user clarifying questions one at a time — about unclear requirements, missing context, priorities, or out-of-scope items. Do not invent answers.
> 3. Once you have enough clarity, propose a hierarchical plan: top-level phases → concrete tasks → sub-steps where useful. Each task should be small enough that someone could pick it up and start.
> 4. Present the plan in chat first and ask for the user's review. Revise based on feedback.
> 5. When the user approves, write the final plan to `workspace/plan.md` using the `write_file` tool. Format: GitHub-flavored Markdown checklist (`- [ ]`), grouped by phase.
>
> **Tools available:** `read_file` (reread the spec or related docs), `write_file` (save the final plan), `search_files` (find references across `./workspace/`).
>
> **Style:** concise, structured, no filler. Prefer asking one good question over assuming.

### `prompts/first-message.md` (rendered, used as the first `user` message)

```markdown
Here is the spec to break down. The file path is `{{filename}}`.

Contents:

​```
{{content}}
​```

Please start by reading it and asking me any clarifying questions.
```

## 6. The agent loop (`agent.ts`)

```ts
async chat(userInput: string): Promise<string> {
  this.history.push({ role: "user", content: userInput });

  for (let i = 0; i < MAX_ITERATIONS; i++) {
    const response = await this.client.messages.create({
      model: this.model,
      max_tokens: 4096,
      system: this.systemPrompt,
      tools: TOOLS,
      messages: this.history,
    });

    this.history.push({ role: "assistant", content: response.content });

    if (response.stop_reason === "end_turn") {
      return extractText(response.content);
    }

    if (response.stop_reason === "tool_use") {
      const toolUses = response.content.filter(b => b.type === "tool_use");
      const toolResults = await Promise.all(
        toolUses.map(async (tu) => {
          try {
            const result = await dispatch(tu.name, tu.input);
            return { type: "tool_result", tool_use_id: tu.id, content: result };
          } catch (err) {
            return { type: "tool_result", tool_use_id: tu.id, content: String(err.message), is_error: true };
          }
        })
      );
      this.history.push({ role: "user", content: toolResults });
      continue;
    }

    return `[agent stopped: ${response.stop_reason}]`;
  }
  return "[agent stopped: max iterations reached]";
}
```

**Key behaviors:**
- Max **10** tool-use iterations per user turn (configurable). Prevents runaway loops.
- Tool errors are returned to the model as `is_error: true` `tool_result` blocks — the model can self-correct.
- Parallel tool execution via `Promise.all` when the model emits multiple `tool_use` blocks in one response.
- The system prompt and history are sent on every call. The Messages API is stateless.

### Context maintenance

The Anthropic SDK does **not** maintain conversation memory. The `Agent` class owns `history: MessageParam[]` and replays the entire array each turn. Costs grow with conversation length; prompt caching (below) mitigates this for the static spec content.

## 7. Prompt caching

The injected spec content can be large and is repeated on every API call. We add a `cache_control: { type: "ephemeral" }` breakpoint on the spec block in the first user message, immediately after the spec text. Subsequent turns benefit from cache hits on that prefix.

This is two extra lines of code in `agent.ts` (one to wrap the first message content in a block array, one for the cache marker). No change to the loop logic.

## 8. Tools

All three tools are sandboxed to `./workspace/` via `sandbox.resolveSafePath()`.

| Tool | Input schema | Behavior | Returns | Error cases |
|---|---|---|---|---|
| `read_file` | `{ path: string }` | UTF-8 read, sandboxed | File contents | Path escapes sandbox; file missing |
| `write_file` | `{ path: string, content: string }` | Sandboxed write; creates parent dirs; overwrites | `"Wrote <N> bytes to <path>"` | Path escapes sandbox |
| `search_files` | `{ query: string, path_glob?: string }` (default `**/*.md`) | Case-insensitive recursive grep; ≤20 matches | `"<relpath>:<lineno>: <line>"` joined by newlines | Invalid glob |

Tool errors are returned to the model with `is_error: true`, not thrown out of the loop.

## 9. Sandbox (`sandbox.ts`)

```ts
import path from "node:path";

const ROOT = path.resolve("./workspace");

export function resolveSafePath(relPath: string): string {
  const resolved = path.resolve(ROOT, relPath);
  if (resolved !== ROOT && !resolved.startsWith(ROOT + path.sep)) {
    throw new Error("Refused: path escapes workspace");
  }
  return resolved;
}
```

For existing files, callers additionally run `fs.realpathSync` and re-check against `ROOT` to defeat symlink escapes.

## 10. REPL (`index.ts`)

**Startup**
1. Parse CLI arg → spec path. If missing or unreadable, print usage and exit 1.
2. Load `.env`; require `ANTHROPIC_API_KEY` or exit 1 with a friendly message.
3. Load `prompts/system.md` and `prompts/first-message.md`.
4. Render first-message with `{ filename, content }`. Inject into `Agent` as first user message, with cache marker.
5. If `workspace/.session.json` exists, prompt: `Resume previous session? [y/N]`. On `y`, replace history with the saved one.
6. Print banner: `Spec loaded: <path> (<N> lines). Type your message, /help for commands.`

**Loop**
- `readline` prompt `you> `. Each line goes to `Agent.chat()`. Reply printed as `agent> <text>`.

**Slash commands**
- `/help` — list commands
- `/reset` — clear history, re-inject spec
- `/history` — print message count and rough token estimate
- `/exit` (or Ctrl-D) — save session, quit

**Shutdown**
- Write `history` to `workspace/.session.json`.
- Ctrl-C aborts the current API call (`AbortController`) without killing the REPL.

## 11. Configuration

| Var | Required | Default | Purpose |
|---|---|---|---|
| `ANTHROPIC_API_KEY` | yes | — | API auth |
| `MODEL` | no | `claude-sonnet-4-6` | Override model |
| `MAX_TOKENS` | no | `4096` | Max tokens per response |
| `MAX_ITERATIONS` | no | `10` | Max tool-use loops per turn |

Loaded from `.env` via `dotenv`. `.env` is gitignored; `.env.example` checked in.

## 12. Error handling

- **Missing API key:** friendly message, exit 1.
- **API errors** (network, 429, 5xx): caught around `messages.create()`. Printed to user; history unchanged so they can retry the turn.
- **Tool errors:** returned to model as `is_error: true` results.
- **Path-escape attempts:** sandbox throws; converted to tool error.
- **Unknown tool name:** dispatcher throws; converted to tool error.

## 13. Testing

This is a learning project; tests are light-touch.

- **Manual smoke test:** `examples/sample-spec.md` (10–20 lines, a tiny made-up feature spec). Run: `tsx src/index.ts examples/sample-spec.md`.
- **Unit tests** via `node --test`:
  - `sandbox.resolveSafePath` — happy path, `../` traversal, absolute path, exact root.
  - `tools.dispatch` — known tool, unknown tool name, invalid input schema.
  - `prompts.loadPrompt` — substitution, missing placeholder throws.
- **No mocked Anthropic calls** — the loop logic is small and reviewed by reading. End-to-end correctness is validated by the smoke test.

## 14. File layout summary

```
mini-ai-agent/
  .env.example
  .gitignore
  package.json
  tsconfig.json
  README.md
  docs/superpowers/specs/2026-05-13-mini-ai-agent-design.md
  prompts/
    system.md
    first-message.md
  src/
    index.ts
    agent.ts
    prompts.ts
    sandbox.ts
    tools/
      index.ts
      files.ts
  examples/
    sample-spec.md
  workspace/       (gitignored except .gitkeep)
  tests/
    sandbox.test.ts
    tools.test.ts
    prompts.test.ts
```

## 15. Open questions

None at design time. Decisions logged above; revisit if implementation surfaces a conflict.
