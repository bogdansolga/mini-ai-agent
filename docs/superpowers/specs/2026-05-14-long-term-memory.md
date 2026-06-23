# Mini AI Agent — Long-Term Memory

**Date:** 2026-05-14
**Status:** Draft — scaffolding Layer 1 + Layer 2; Layer 3 deferred
**Related:** [`2026-05-13-mini-ai-agent-design.md`](./2026-05-13-mini-ai-agent-design.md)

## 1. Motivation

The agent currently has session-scoped history. Across REPL restarts it loses everything the user told it — preferences, project conventions, recurring constraints. This spec adds a **long-term memory** layer that is:

- **Plain markdown files** the user can read, edit, version-control, audit.
- **Workspace-scoped** — lives under `./workspace/memory/`, sharing the existing sandbox.
- **Engineer-grade** — same design philosophy as Anthropic Managed Agents' `CLAUDE.md` / `MEMORY.md` pattern.

### Two intended uses

1. **Course PoC.** This `mini-ai-agent` is the worked example inside the *AI Introduction & Integration* course (`~/Downloads/AI Introduction & Integration`). Long-term memory is the natural next layer to demonstrate after the tool-use loop — it shows the SDK working with persistent state, not just a stateless chat, and makes the agent visibly *better* across sessions in a way a learner can feel.

2. **Foundation for a family of personal AI agents (WIP).** This codebase is intended to grow into the *base layer* for several personal-use agents (planner, researcher, coding helper, journaling agent, …). The memory layer designed here is meant to be **reused across those agents**, not bolted onto this one project. Two design consequences, repeated in §4 and §6:
   - Memory must stay a **portable artifact** — a plain markdown directory that can be relocated, shared, or symlinked between agents without code changes.
   - The tool interface (`memory_read` / `memory_write` / `memory_search`) is the *only* surface dependent code should rely on. Storage details (single file vs directory, format, indexing) must be free to evolve — including a future swap to a vector store under the same three tool signatures.

### Trajectory and design principles

The further-out goal is for this project to become the **reference baseline for local AI agents** — the canonical starting point any future personal agent in this repo is built from. That sets three non-negotiable properties for *every* design choice in this spec and the ones that follow:

- **Simple.** Small enough that a learner (or future me) can read the whole agent in one sitting. No framework, no DI container, no hidden magic. Memory is plain files; tools are plain functions; the loop fits on one screen.
- **Resilient.** Survives interruption, restart, malformed input, missing files, and concurrent invocations. Crashes leave the memory store in a recoverable state. No invariant lives only in RAM.
- **Evolvable.** Each layer (tools, memory, prompts, runner) can be replaced independently. Adding a new agent means writing a new system prompt and possibly a new tool — not refactoring the core.

It must also support **three invocation modes**, equally:

- **Manual REPL** — the current `bun run start <spec>` loop, interactive in a TTY.
- **`launchd`-invoked** (macOS scheduled jobs) — periodic, headless execution from a `.plist` (e.g. a daily journaling pass, an hourly inbox scan). No TTY, no human in the loop.
- **Loop-invoked** — long-running or repeated invocations from a script or supervisor (e.g. an outer `while`-loop, a Claude Code `/loop`, or a parent process). The agent must terminate cleanly per run and leave its memory consistent for the next one.

Memory is the most invocation-sensitive layer in the agent: writes happening from a `launchd` job while a REPL is open is a real concurrency case, not a hypothetical. §4 names the risks; §6 holds the follow-ups.

## 2. Scope

### In scope (this spec)

**Layer 1 — Convention.** A `workspace/memory/` directory is declared in the system prompt as the agent's long-term store. The agent is instructed to consult it at session start and write durable facts there during sessions.

**Layer 2 — First-class memory tools.** Three new tools — `memory_read`, `memory_write`, `memory_search` — distinct from generic file I/O so memory operations are separately logged, evaluable, and rate-limitable.

### Out of scope (deferred)

- **Layer 3 — Consolidation ("Dreaming" pass).** A periodic LLM call that merges duplicates, drops stale entries, promotes important ones. Hook reserved for a follow-up spec.
- **Semantic search.** Layer 2 uses substring search. A vector-backed retrieval layer would slot in behind the same tool signatures later.
- **Shared memory across multiple personal agents.** Each agent currently has its own `./workspace/memory/`. A shared user-profile layer (one source of truth across the planner, researcher, coding helper, etc.) is a *deliberate* follow-up — see §6. Today's design must not foreclose it.
- **Agent-isolation semantics.** What is "shared" vs "private" when two agents reach the same store is a Layer-3-or-later concern.

## 3. Design

### Storage layout

```
workspace/
  memory/
    <topic-slug>.md      One file per topic, free-form markdown.
                         Entries within a file are prefixed with an
                         ISO-8601 timestamp header.
```

Examples: `workspace/memory/preferences.md`, `workspace/memory/project-conventions.md`.

### File format

Each memory file is plain markdown, append-only by convention. Entries use a consistent header:

```markdown
## 2026-05-14T12:30:00Z  — tag1, tag2

The actual memory content. Concise, durable, one fact or decision per entry.
Long-form context belongs in a spec, not here.
```

### Tools

**`memory_write`** — append a new entry to a memory file.

Inputs:
- `topic` (string, required) — kebab-case slug used as filename: `memory/<topic>.md`.
- `content` (string, required) — entry body.
- `tags` (string[], optional) — appended to the header line.

Behaviour: validates the slug (kebab-case, no path separators), ensures `workspace/memory/` exists, appends the formatted entry with a UTC ISO-8601 timestamp header. Returns confirmation with byte count.

**`memory_read`** — read memory.

Inputs:
- `topic` (string, optional) — if provided, return contents of `memory/<topic>.md`. If omitted, return an index of all memory topics (filename + first ~3 lines of each).

**`memory_search`** — case-insensitive substring search across all memory files. Returns up to 20 matching lines with `file:line:` prefixes. Same shape as the existing `search_files` tool but scoped to `memory/` only.

### Sandbox

All paths go through the existing `resolveSafePath()` helper. The `memory/` directory is fully inside `./workspace/`, so the same symlink-escape protections apply automatically — no new sandbox logic.

### System prompt policy

A short section in `prompts/system.md` instructs the agent:

- At session start, call `memory_read` (no topic) to scan available topics; read specific topics relevant to the current spec.
- During the session, when the user states a *durable* preference, project convention, or recurring constraint, call `memory_write` with an appropriate `topic` slug.
- Do **not** write conversation transcripts or single-session task state into memory. Memory is for facts that should survive the next REPL restart.

### Tool dispatch

Tools are registered in `src/tools/index.ts` alongside the existing file tools. New file: `src/tools/memory.ts`, mirroring the structure of `files.ts`.

## 4. Risks acknowledged (deferred)

- **Unbounded growth.** Without Layer 3 consolidation, the store can grow indefinitely; recall quality may degrade as it gets large.
- **Stale entries.** No expiry mechanism in Layer 2. Manual user edit is the only correction path.
- **Topic sprawl.** The model picks topic slugs freely; nothing enforces a vocabulary. Acceptable for a PoC; would need normalisation for production.
- **Concurrent writes (resilience).** `memory_write` is read-modify-write on a single file. If a `launchd` job writes the same topic at the same instant as a running REPL, one of the appended entries can be lost. Acceptable for a single-user PoC; a fix is reserved for the resilience follow-up in §6 (options: `O_APPEND`-only writes per-entry, a lockfile, or an append-only events log rebuilt into the topic file).
- **Partial writes on crash.** A crash mid-`fs.writeFile` can leave a memory file truncated. Today's mitigation is "the user has Git" — the resilience follow-up will move writes to `write-temp + rename` to make them atomic.
- **No-TTY assumptions.** Anything that prompts the user interactively will deadlock under `launchd` or a loop runner. The memory layer itself has no such prompts, which is the point — but agents built on top must respect this.

## 5. Acceptance criteria

- [x] Spec committed.
- [ ] `prompts/system.md` updated with the memory section.
- [ ] `src/tools/memory.ts` exports `memory_read`, `memory_write`, `memory_search`.
- [ ] `src/tools/index.ts` registers the three tools in `TOOLS` and `dispatch`.
- [ ] `bun run typecheck` passes.
- [ ] Manual smoke test: start the agent, state a preference, exit, restart, confirm the agent retrieves it.

## 6. Follow-ups

- **Layer 3 spec** — consolidation pass. Trigger options: REPL exit handler, manual `/consolidate` slash command, scheduled `launchd` job. Implementation: small LLM call over the memory store with a merge/dedupe/prune prompt.
- **Headless / non-interactive runner.** A second entry point alongside the REPL (e.g. `bun run once <spec> --prompt "..."`) that takes a single prompt, runs the tool-use loop to completion, prints final output to stdout, and exits with a clean code. Required for both `launchd` and loop invocation. No `process.stdin.isTTY` assumptions in the agent core.
- **`launchd` plist + loop-runner recipes.** Once the headless runner exists, ship a sample `~/Library/LaunchAgents/com.bsolga.mini-ai-agent.<name>.plist` and a sample shell `while`-loop / Claude Code `/loop` wrapper as `examples/`. Concrete, copy-pasteable. Validates the trajectory: same agent, three invocation modes, no code change.
- **Resilience pass on memory I/O.** Atomic writes (`write-temp + rename`), concurrent-write safety (lockfile or append-only events log), and a recovery path for partial writes. Required before two personal agents share a store.
- **Extract memory module into a shared package.** Once the interface stabilises, lift `src/tools/memory.ts` (plus the `workspace/memory/` convention) into a small standalone package consumable by the future personal agents. The mini-ai-agent then becomes the *reference consumer*, not the *owner*.
- **Define shared-vs-private memory semantics.** When multiple personal agents exist, decide: one user-profile store all agents read, with per-agent private stores layered on top? Or fully siloed memory per agent? Likely a hybrid (shared `user-profile`, private `agent-state`). Worth a dedicated spec before the second personal agent is built.
- **Optional: swap substring search for embeddings.** Keep the same three tool signatures; replace the implementation. Useful once the store grows past what eyeballing can index.
