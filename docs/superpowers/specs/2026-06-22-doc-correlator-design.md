# mini-ai-agent v2 — "Doc Correlator" Design Spec

**Date:** 2026-06-22
**Purpose:** Evolve the existing `mini-ai-agent` into a minimal local **web app** that, given a
topic, searches **Confluence + Google Drive live (N-iX)**, correlates the documents found
(overlaps, duplicates, likely-canonical, gaps), and writes a short brief — visibly running the
**Analyze → Plan → Execute** loop with a **human approval gate**.
**Why:** It is the live demo for the "AI Agents Demystified" talk (X-Change 2.0). It must read
clearly to a **non-technical** audience when projected, and reinforce the deck's messages: an
agent *acts* (not just chats), it *connects to the systems you use*, and *you approve before it
acts*.

## Decisions (locked in brainstorming)
- **UI:** minimal **web app, single pane** — task box on top; ANALYZE / PLAN / EXECUTE / RESULT
  stream in; an **Approve plan** button gates execution.
- **Connectors:** **reimplement in TypeScript** (do NOT shell out to apex-skill's bash scripts).
  Reuse apex-skill's *auth patterns + REST endpoints + `.env` names*, ported to TS.
- **Data:** run **live against real N-iX** Confluence + Drive. Ship an **offline `--canned`
  rehearsal mode** for practice.
- **Jira:** Confluence + Drive for v1; `jira.ts` is a **stretch** goal.

## Use-case (the demo)
Simplest correlation of documents on one topic that live in **Confluence** and **Google Drive**
(and, stretch, are **referenced from Jira tasks**). E.g. "onboarding": the agent finds the
Confluence pages and Drive files about onboarding, notes which overlap or duplicate, suggests
the canonical one, and flags gaps — producing `workspace/brief.md`.

## Architecture (evolves the existing Bun/TS app)

### 1. Agent core — reuse `src/agent.ts`
Keep the Anthropic tool-use loop. Change the system prompt (`prompts/system.md`) to a
**document-correlation assistant** that:
1. **Analyze** — restate the topic and what a good answer looks like.
2. **Plan** — list the systems it will search and the queries, then **end its turn** to await
   approval. (No tool calls before approval.)
3. **Execute** (after approval) — call the search tools, fetch snippets, correlate.
4. Write `workspace/brief.md` via `write_file` and present the summary.

The loop already: sends `tools`, handles `tool_use`, appends `tool_result`, stops on `end_turn`.
Approval is modeled as a **user turn**: after the plan the agent stops (`end_turn`); the UI's
**Approve** button posts a "proceed" user message that resumes the loop into Execute.

### 2. Connectors — `src/connectors/` (native TS, ported from apex-skill)
- **`confluence.ts`**
  - `search(query, limit): Promise<ConfluenceHit[]>` — Atlassian REST (`/wiki/rest/api/search`
    or `/wiki/api/v2/...`) with a CQL `text ~ "<query>"`. Returns `{ id, title, url, excerpt }`.
  - `getText(pageId): Promise<string>` — page body as plain text.
  - Auth: HTTP Basic with `CONFLUENCE_USERNAME` + `CONFLUENCE_API_TOKEN`; base `CONFLUENCE_URL`
    (e.g. `https://n-ix-nordic.atlassian.net/wiki`). Mirrors `apex-skill/scripts/confluence.sh`.
- **`gdrive.ts`**
  - `search(query, limit): Promise<DriveHit[]>` — Drive API v3 `files.list` with
    `q = fullText contains '<query>'`, `fields` for `id,name,mimeType,webViewLink,modifiedTime`.
    Returns `{ id, name, mimeType, url, modifiedTime }`.
  - `export(fileId, mime): Promise<string>` — optional snippet/text export.
  - Auth: OAuth Bearer from `~/.config/mcp-google-sheets/token.json`; **port the token
    read + refresh** logic from `deck-lib.sh` (`get_token` / refresh on expiry). Drive scope is
    already present on that token.
- **`jira.ts`** *(stretch)* — `search(jql)`; extract doc links (Confluence/Drive URLs) from
  issue descriptions/links. Same Atlassian base + token as Confluence.
- **`auth.ts`** — shared: `.env` loader (already via `dotenv`), Google token getter/refresher.

### 3. Agent tools — `src/tools/`
Add to the existing `TOOLS` array + `dispatch`:
- `confluence_search({ query, limit? })`
- `gdrive_search({ query, limit? })`
- *(stretch)* `jira_search({ jql })`
Keep existing `write_file` (workspace-sandboxed) for `brief.md`. The read/search/memory file
tools can stay but are not central to this demo.

### 4. Web UI — `src/web/`
- **`server.ts`** — `Bun.serve` (or Node `http`): serves `index.html` and:
  - `POST /run { task }` → start an agent run; returns a run id.
  - `GET /events/:id` → **SSE** stream of typed events.
  - `POST /approve/:id` → resume the run past the approval gate.
- **`index.html` / `app.js` / `app.css`** — the single-pane layout from the mockup: header with
  N-iX wordmark, task input, a vertical stream of step cards (ANALYZE / PLAN / EXECUTE / RESULT),
  the **Approve plan** / **Edit** buttons appearing after PLAN, and the final brief rendered as
  Markdown.
- **Event protocol** (agent → UI): `{type:"phase", phase:"analyze|plan|execute|result", text}`,
  `{type:"tool", name, args, status:"start|ok|error", summary}`, `{type:"await_approval"}`,
  `{type:"done"}`. The agent loop emits these as it progresses (a thin event-emitter wrapper
  around the existing `chat()`).

### 5. Phase labelling
The system prompt structures output with explicit `## Analyze` / `## Plan` headings so the
server can tag streamed text into phases; tool calls map to **Execute**; the closing summary is
**Result**.

## Data flow
topic → **Analyze** (restate) → **Plan** (systems + queries) → *[Approve]* → **Execute**
(`confluence_search` + `gdrive_search`, fetch snippets) → **correlate** (the model groups hits by
topic, flags overlap/duplicate, names the likely canonical, lists gaps) → `write_file brief.md`
→ **Result** rendered in the UI.

## Error handling (demo-critical)
- **Pre-flight check** on server start: verify `ANTHROPIC_API_KEY`, `MODEL`, Confluence env, and
  a readable/refreshable Google token; show a clear **red banner** if anything is missing — so
  failures surface *before* going on stage, not mid-demo.
- Each connector catches and returns a **structured error** (`{ ok:false, message }`) that the
  agent narrates ("Confluence: auth error" / "Drive: 0 results"); a tool error becomes a
  `tool_result` with `is_error`, not a crash.
- **Timeouts** (~10s) on every external call; one system failing does not abort the other.
- The UI renders tool errors inline as a step card; the run continues.

## Offline rehearsal mode
`--canned` (or `CANNED=1`): connectors return fixture results from `fixtures/` instead of calling
the network, so the full flow (including the approval gate and brief) can be rehearsed with no
dependencies. The real demo runs live (no flag).

## Testing
- **Connector unit tests** against recorded fixtures (mocked `fetch`): query shaping, auth header,
  response parsing, error mapping.
- **Smoke test** of the SSE + approval flow using `--canned` (run → await_approval → approve →
  done, asserting the event sequence and that `brief.md` is written).
- Keep `tsc` typecheck green.

## Reuse map (apex-skill → this app)
| apex-skill source | Ported to | What is reused |
|---|---|---|
| `scripts/confluence.sh` | `src/connectors/confluence.ts` | REST base, CQL search, basic-auth header, `.env` names |
| `scripts/gdrive.sh` | `src/connectors/gdrive.ts` | Drive v3 `files.list` query + `fields` |
| `scripts/deck-lib.sh` (`get_token`) | `src/connectors/auth.ts` | Google token read + refresh-on-expiry |

## Out of scope (v1)
Writing back to Confluence/Drive (the brief stays local in `workspace/`); multi-user; auth UI;
persistence beyond `workspace/brief.md`; the prettied-terminal path (web only).

## Open / confirmed defaults
- **Single approval gate** after the combined plan (not one per system) — confirmed.
- The brief is saved **locally** (`workspace/brief.md`), not back to Drive — v1 default.
