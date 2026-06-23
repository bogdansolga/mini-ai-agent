# Doc Correlator Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn `mini-ai-agent` into a minimal local web app that, given a topic, searches Confluence + Google Drive live, correlates the documents found, and writes a brief — running Analyze → Plan → Execute with a human approval gate, as the live demo for "AI Agents Demystified".

**Architecture:** Keep the existing Anthropic tool-use loop in `src/agent.ts`. Add native-TS connectors (`src/connectors/`) that port apex-skill's Confluence/Drive auth + endpoints. Add agent tools that call them. Wrap the loop in a `runner` that emits phase/tool events; serve a single-pane web UI over `Bun.serve` with an SSE stream and an `/approve` gate.

**Tech Stack:** TypeScript, Bun (runtime), `@anthropic-ai/sdk`, native `fetch`, SSE. No new heavy deps.

> **TESTING WAIVED (user instruction, 2026-06-23):** No unit / integration / TDD tests.
> Skip every "write the failing test" / "run test" step and create no `tests/` files. The
> implementation code in each task stands as written. Verify each task with `bun run typecheck`
> and, where a task includes a manual run, the canned (`CANNED=1`) smoke run. The `splitPhases`
> and connector logic still ship — just without test files.

---

## File structure

| File | Responsibility |
|------|----------------|
| `src/connectors/types.ts` | `DocHit`, `ConnectorResult` shared types |
| `src/connectors/auth.ts` | Google OAuth token read + refresh (ported from `deck-lib.sh`) |
| `src/connectors/gdrive.ts` | `gdriveSearch()` — Drive v3 `files.list` |
| `src/connectors/confluence.ts` | `confluenceSearch()` / `confluenceGetText()` — Atlassian CQL search |
| `src/connectors/index.ts` | `search()` facade + `--canned` fixture routing |
| `src/connectors/fixtures/*.json` | canned results for offline rehearsal |
| `src/tools/index.ts` (modify) | register `confluence_search` + `gdrive_search` tools |
| `prompts/system.md` (modify) | doc-correlation prompt with Analyze/Plan/Execute + approval |
| `src/runner.ts` | drives the agent, emits events, holds the approval gate |
| `src/web/server.ts` | `Bun.serve`: `/run`, `/events/:id` (SSE), `/approve/:id`, preflight |
| `src/web/public/index.html`, `app.js`, `app.css` | single-pane UI |
| `tests/connectors.test.ts`, `tests/runner.smoke.test.ts` | unit + smoke tests |

Tests are colocated under `tests/`. Run everything with `bun test`.

---

## Task 0: Test runner + env scaffolding

**Files:**
- Modify: `package.json`
- Create: `.env.example` (append keys)

- [ ] **Step 1: Add a `test` script**

In `package.json` `scripts`, add:

```json
    "test": "bun test",
    "web": "bun run src/web/server.ts"
```

- [ ] **Step 2: Document new env keys**

Append to `.env.example`:

```
# Confluence (Atlassian) — same token works for Jira Cloud
CONFLUENCE_URL=https://n-ix-nordic.atlassian.net/wiki
CONFLUENCE_USERNAME=bsolga@n-ix.com
CONFLUENCE_API_TOKEN=
# Google Drive uses the OAuth token file (default path below); override only if needed
GOOGLE_TOKEN_PATH=
# Set CANNED=1 to run connectors against fixtures (offline rehearsal)
CANNED=
WEB_PORT=4321
```

- [ ] **Step 3: Verify Bun test runs**

Run: `cd /Users/bsolga/Development/Projects/mini-ai-agent && bun test`
Expected: exits 0 with "0 tests" (no tests yet) — confirms the runner works.

- [ ] **Step 4: Commit**

```bash
git add package.json .env.example
git commit -m "chore: add bun test + web scripts and doc-correlator env keys"
```

---

## Task 1: Shared connector types

**Files:**
- Create: `src/connectors/types.ts`

- [ ] **Step 1: Write the types**

```ts
// src/connectors/types.ts
export type DocSource = "confluence" | "drive" | "jira";

export interface DocHit {
  source: DocSource;
  id: string;
  title: string;
  url: string;
  snippet?: string;
  modifiedTime?: string;
}

export interface ConnectorResult {
  ok: boolean;
  hits: DocHit[];
  message?: string; // human-readable note or error reason
}
```

- [ ] **Step 2: Typecheck**

Run: `bun run typecheck`
Expected: PASS (no errors).

- [ ] **Step 3: Commit**

```bash
git add src/connectors/types.ts
git commit -m "feat(connectors): shared DocHit/ConnectorResult types"
```

---

## Task 2: Google OAuth token provider

**Files:**
- Create: `src/connectors/auth.ts`
- Test: `tests/auth.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// tests/auth.test.ts
import { test, expect } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { getGoogleToken } from "../src/connectors/auth.js";

async function tmpToken(obj: unknown): Promise<string> {
  const p = path.join(os.tmpdir(), `tok-${Math.random().toString(36).slice(2)}.json`);
  await fs.writeFile(p, JSON.stringify(obj));
  return p;
}

test("returns cached token when not expired (no network)", async () => {
  const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const p = await tmpToken({
    token: "ya29.CACHED", refresh_token: "rt", client_id: "cid",
    client_secret: "cs", expiry: future,
  });
  const tok = await getGoogleToken({ tokenPath: p, now: () => new Date(), fetch: () => { throw new Error("must not fetch"); } });
  expect(tok).toBe("ya29.CACHED");
});

test("refreshes when expired", async () => {
  const past = new Date(Date.now() - 1000).toISOString();
  const p = await tmpToken({
    token: "ya29.OLD", refresh_token: "rt", client_id: "cid",
    client_secret: "cs", expiry: past,
  });
  const fakeFetch = async () =>
    new Response(JSON.stringify({ access_token: "ya29.NEW", expires_in: 3599 }), { status: 200 });
  const tok = await getGoogleToken({ tokenPath: p, now: () => new Date(), fetch: fakeFetch as typeof fetch });
  expect(tok).toBe("ya29.NEW");
  const saved = JSON.parse(await fs.readFile(p, "utf8"));
  expect(saved.token).toBe("ya29.NEW");
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test tests/auth.test.ts`
Expected: FAIL — cannot find module `../src/connectors/auth.js`.

- [ ] **Step 3: Implement `auth.ts`**

```ts
// src/connectors/auth.ts
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";

interface TokenFile {
  token: string;
  refresh_token: string;
  client_id: string;
  client_secret: string;
  expiry: string;
  token_uri?: string;
}

export interface TokenDeps {
  tokenPath?: string;
  now?: () => Date;
  fetch?: typeof fetch;
}

function defaultTokenPath(): string {
  return (
    process.env.GOOGLE_TOKEN_PATH ||
    path.join(os.homedir(), ".config/mcp-google-sheets/token.json")
  );
}

export async function getGoogleToken(deps: TokenDeps = {}): Promise<string> {
  const tokenPath = deps.tokenPath || defaultTokenPath();
  const now = deps.now || (() => new Date());
  const doFetch = deps.fetch || fetch;

  const t: TokenFile = JSON.parse(await fs.readFile(tokenPath, "utf8"));
  const expiry = new Date(t.expiry || 0).getTime();

  // 60s safety margin
  if (now().getTime() < expiry - 60_000) return t.token;

  const body = new URLSearchParams({
    client_id: t.client_id,
    client_secret: t.client_secret,
    refresh_token: t.refresh_token,
    grant_type: "refresh_token",
  });
  const res = await doFetch(t.token_uri || "https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!res.ok) {
    throw new Error(`Google token refresh failed: ${res.status} ${await res.text()}`);
  }
  const j = (await res.json()) as { access_token: string; expires_in: number };
  t.token = j.access_token;
  t.expiry = new Date(now().getTime() + j.expires_in * 1000).toISOString();
  await fs.writeFile(tokenPath, JSON.stringify(t, null, 2));
  return t.token;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `bun test tests/auth.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add src/connectors/auth.ts tests/auth.test.ts
git commit -m "feat(connectors): Google OAuth token provider with refresh"
```

---

## Task 3: Google Drive connector

**Files:**
- Create: `src/connectors/gdrive.ts`
- Test: `tests/gdrive.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// tests/gdrive.test.ts
import { test, expect } from "bun:test";
import { gdriveSearch } from "../src/connectors/gdrive.js";

const okFetch = (async (url: string) => {
  expect(url).toContain("fullText+contains");
  return new Response(JSON.stringify({
    files: [{ id: "1", name: "Onboarding Guide", mimeType: "application/vnd.google-apps.document",
              webViewLink: "https://drive/1", modifiedTime: "2026-01-02T00:00:00Z" }],
  }), { status: 200 });
}) as unknown as typeof fetch;

test("maps Drive files to DocHits", async () => {
  const r = await gdriveSearch("onboarding", 10, { getGoogleToken: async () => "tok", fetch: okFetch });
  expect(r.ok).toBe(true);
  expect(r.hits[0]).toMatchObject({ source: "drive", id: "1", title: "Onboarding Guide", url: "https://drive/1" });
});

test("returns structured error on non-200", async () => {
  const bad = (async () => new Response("nope", { status: 403 })) as unknown as typeof fetch;
  const r = await gdriveSearch("x", 10, { getGoogleToken: async () => "tok", fetch: bad });
  expect(r.ok).toBe(false);
  expect(r.message).toContain("403");
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test tests/gdrive.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `gdrive.ts`**

```ts
// src/connectors/gdrive.ts
import { getGoogleToken } from "./auth.js";
import type { ConnectorResult, DocHit } from "./types.js";

export interface GDriveDeps {
  getGoogleToken: typeof getGoogleToken;
  fetch: typeof fetch;
}

export async function gdriveSearch(
  query: string,
  limit = 10,
  deps: GDriveDeps = { getGoogleToken, fetch }
): Promise<ConnectorResult> {
  try {
    const token = await deps.getGoogleToken();
    const q = `fullText contains '${query.replace(/'/g, "\\'")}' and trashed = false`;
    const url =
      "https://www.googleapis.com/drive/v3/files?" +
      new URLSearchParams({
        q,
        pageSize: String(limit),
        fields: "files(id,name,mimeType,webViewLink,modifiedTime)",
        supportsAllDrives: "true",
        includeItemsFromAllDrives: "true",
        orderBy: "modifiedTime desc",
      }).toString();

    const res = await deps.fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return { ok: false, hits: [], message: `Drive ${res.status}: ${await res.text()}` };

    const j = (await res.json()) as {
      files?: Array<{ id: string; name: string; mimeType: string; webViewLink: string; modifiedTime: string }>;
    };
    const hits: DocHit[] = (j.files ?? []).map((f) => ({
      source: "drive",
      id: f.id,
      title: f.name,
      url: f.webViewLink,
      modifiedTime: f.modifiedTime,
    }));
    return { ok: true, hits };
  } catch (e) {
    return { ok: false, hits: [], message: `Drive error: ${(e as Error).message}` };
  }
}
```

Note: `URLSearchParams.toString()` encodes spaces as `+`; the test asserts `fullText+contains`.

- [ ] **Step 4: Run test to verify it passes**

Run: `bun test tests/gdrive.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add src/connectors/gdrive.ts tests/gdrive.test.ts
git commit -m "feat(connectors): Google Drive search"
```

---

## Task 4: Confluence connector

**Files:**
- Create: `src/connectors/confluence.ts`
- Test: `tests/confluence.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// tests/confluence.test.ts
import { test, expect } from "bun:test";
import { confluenceSearch } from "../src/connectors/confluence.js";

const env = { CONFLUENCE_URL: "https://x.atlassian.net/wiki", CONFLUENCE_USERNAME: "u@x.com", CONFLUENCE_API_TOKEN: "tok" };

test("maps CQL results to DocHits with absolute urls", async () => {
  const okFetch = (async (url: string, init: RequestInit) => {
    expect(url).toContain("/rest/api/search?cql=");
    expect((init.headers as Record<string, string>).Authorization).toStartWith("Basic ");
    return new Response(JSON.stringify({
      results: [{ content: { id: "100", title: "Onboarding", type: "page" }, url: "/spaces/HR/pages/100", excerpt: "welcome" }],
    }), { status: 200 });
  }) as unknown as typeof fetch;

  const r = await confluenceSearch("onboarding", 25, { fetch: okFetch, env });
  expect(r.ok).toBe(true);
  expect(r.hits[0]).toMatchObject({
    source: "confluence", id: "100", title: "Onboarding",
    url: "https://x.atlassian.net/wiki/spaces/HR/pages/100", snippet: "welcome",
  });
});

test("error when CONFLUENCE_URL missing", async () => {
  const r = await confluenceSearch("x", 25, { fetch: (async () => new Response("")) as unknown as typeof fetch, env: {} });
  expect(r.ok).toBe(false);
  expect(r.message).toContain("CONFLUENCE_URL");
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test tests/confluence.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `confluence.ts`**

```ts
// src/connectors/confluence.ts
import type { ConnectorResult, DocHit } from "./types.js";

export interface ConfluenceDeps {
  fetch: typeof fetch;
  env: Record<string, string | undefined>;
}

function defaultDeps(): ConfluenceDeps {
  return { fetch, env: process.env };
}

export async function confluenceSearch(
  query: string,
  limit = 25,
  deps: ConfluenceDeps = defaultDeps()
): Promise<ConnectorResult> {
  const base = deps.env.CONFLUENCE_URL;
  if (!base) return { ok: false, hits: [], message: "CONFLUENCE_URL not set" };
  const user = deps.env.CONFLUENCE_USERNAME ?? "";
  const tok = deps.env.CONFLUENCE_API_TOKEN ?? "";
  const auth = "Basic " + Buffer.from(`${user}:${tok}`).toString("base64");

  try {
    const cql = `text ~ "${query.replace(/"/g, '\\"')}"`;
    const url = `${base}/rest/api/search?cql=${encodeURIComponent(cql)}&limit=${limit}`;
    const res = await deps.fetch(url, {
      headers: { Authorization: auth, Accept: "application/json" },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return { ok: false, hits: [], message: `Confluence ${res.status}: ${await res.text()}` };

    const j = (await res.json()) as {
      results?: Array<{ content?: { id: string; title: string; type: string }; url?: string; excerpt?: string }>;
    };
    const hits: DocHit[] = (j.results ?? [])
      .filter((r) => r.content)
      .map((r) => ({
        source: "confluence",
        id: r.content!.id,
        title: r.content!.title,
        url: `${base}${r.url ?? ""}`,
        snippet: r.excerpt,
      }));
    return { ok: true, hits };
  } catch (e) {
    return { ok: false, hits: [], message: `Confluence error: ${(e as Error).message}` };
  }
}

export async function confluenceGetText(
  pageId: string,
  deps: ConfluenceDeps = defaultDeps()
): Promise<ConnectorResult> {
  const base = deps.env.CONFLUENCE_URL;
  if (!base) return { ok: false, hits: [], message: "CONFLUENCE_URL not set" };
  const auth = "Basic " + Buffer.from(`${deps.env.CONFLUENCE_USERNAME ?? ""}:${deps.env.CONFLUENCE_API_TOKEN ?? ""}`).toString("base64");
  try {
    const url = `${base}/rest/api/content/${pageId}?expand=body.view`;
    const res = await deps.fetch(url, { headers: { Authorization: auth, Accept: "application/json" }, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return { ok: false, hits: [], message: `Confluence ${res.status}` };
    const j = (await res.json()) as { id: string; title: string; body?: { view?: { value?: string } } };
    const text = (j.body?.view?.value ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    return { ok: true, hits: [{ source: "confluence", id: j.id, title: j.title, url: `${base}/pages/${j.id}`, snippet: text.slice(0, 1000) }] };
  } catch (e) {
    return { ok: false, hits: [], message: `Confluence error: ${(e as Error).message}` };
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `bun test tests/confluence.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add src/connectors/confluence.ts tests/confluence.test.ts
git commit -m "feat(connectors): Confluence CQL search + page text"
```

---

## Task 5: Connector facade + canned mode

**Files:**
- Create: `src/connectors/index.ts`
- Create: `src/connectors/fixtures/confluence.json`, `src/connectors/fixtures/drive.json`
- Test: `tests/facade.test.ts`

- [ ] **Step 1: Write fixtures**

```json
// src/connectors/fixtures/confluence.json
[
  { "source": "confluence", "id": "100", "title": "Onboarding Guide (HR space)", "url": "https://n-ix-nordic.atlassian.net/wiki/spaces/HR/pages/100", "snippet": "Official onboarding checklist for new hires." },
  { "source": "confluence", "id": "131", "title": "New Joiner Onboarding - draft", "url": "https://n-ix-nordic.atlassian.net/wiki/spaces/HR/pages/131", "snippet": "Older draft, overlaps with the official guide." }
]
```

```json
// src/connectors/fixtures/drive.json
[
  { "source": "drive", "id": "d1", "title": "Onboarding Checklist.gdoc", "url": "https://drive.google.com/file/d/d1", "modifiedTime": "2026-02-01T00:00:00Z" },
  { "source": "drive", "id": "d2", "title": "Onboarding - HR slides.gslides", "url": "https://drive.google.com/file/d/d2", "modifiedTime": "2026-01-15T00:00:00Z" }
]
```

- [ ] **Step 2: Write the failing test**

```ts
// tests/facade.test.ts
import { test, expect } from "bun:test";
import { searchAll } from "../src/connectors/index.js";

test("canned mode returns fixtures without network", async () => {
  const r = await searchAll("onboarding", { canned: true });
  expect(r.confluence.ok).toBe(true);
  expect(r.drive.ok).toBe(true);
  expect(r.confluence.hits.length).toBeGreaterThan(0);
  expect(r.drive.hits[0].source).toBe("drive");
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `bun test tests/facade.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 4: Implement `index.ts`**

```ts
// src/connectors/index.ts
import { confluenceSearch } from "./confluence.js";
import { gdriveSearch } from "./gdrive.js";
import type { ConnectorResult, DocHit } from "./types.js";
import confluenceFixture from "./fixtures/confluence.json" with { type: "json" };
import driveFixture from "./fixtures/drive.json" with { type: "json" };

export interface SearchOptions {
  canned?: boolean;
  limit?: number;
}

export interface SearchAllResult {
  confluence: ConnectorResult;
  drive: ConnectorResult;
}

function canned(hits: unknown): ConnectorResult {
  return { ok: true, hits: hits as DocHit[] };
}

export function isCanned(opts?: SearchOptions): boolean {
  return opts?.canned ?? process.env.CANNED === "1";
}

export async function searchAll(query: string, opts: SearchOptions = {}): Promise<SearchAllResult> {
  if (isCanned(opts)) {
    return { confluence: canned(confluenceFixture), drive: canned(driveFixture) };
  }
  const [confluence, drive] = await Promise.all([
    confluenceSearch(query, opts.limit ?? 25),
    gdriveSearch(query, opts.limit ?? 10),
  ]);
  return { confluence, drive };
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `bun test tests/facade.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/connectors/index.ts src/connectors/fixtures
git commit -m "feat(connectors): searchAll facade + canned fixtures"
```

---

## Task 6: Register agent tools

**Files:**
- Modify: `src/tools/index.ts` (add two tools to `TOOLS` and `dispatch`)
- Test: `tests/tools.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// tests/tools.test.ts
import { test, expect } from "bun:test";
import { TOOLS, dispatch } from "../src/tools/index.js";

test("new search tools are registered", () => {
  const names = TOOLS.map((t) => t.name);
  expect(names).toContain("confluence_search");
  expect(names).toContain("gdrive_search");
});

test("dispatch confluence_search returns JSON string in canned mode", async () => {
  process.env.CANNED = "1";
  const out = await dispatch("confluence_search", { query: "onboarding" });
  const parsed = JSON.parse(out);
  expect(parsed.ok).toBe(true);
  expect(parsed.hits[0].source).toBe("confluence");
  delete process.env.CANNED;
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test tests/tools.test.ts`
Expected: FAIL — tool not registered / unknown tool.

- [ ] **Step 3: Add the tools**

In `src/tools/index.ts`, add imports at top:

```ts
import { confluenceSearch } from "../connectors/confluence.js";
import { gdriveSearch } from "../connectors/gdrive.js";
import { isCanned } from "../connectors/index.js";
import confluenceFixture from "../connectors/fixtures/confluence.json" with { type: "json" };
import driveFixture from "../connectors/fixtures/drive.json" with { type: "json" };
import type { DocHit } from "../connectors/types.js";
```

Append to the `TOOLS` array (before the closing `]`):

```ts
  {
    name: "confluence_search",
    description:
      "Search N-iX Confluence for pages matching a topic. Returns up to 25 hits " +
      "with id, title, url, and a snippet. Use this to find documentation pages.",
    input_schema: {
      type: "object",
      properties: { query: { type: "string", description: "Topic or keywords to search for." } },
      required: ["query"],
    },
  },
  {
    name: "gdrive_search",
    description:
      "Search the user's Google Drive (full-text) for files matching a topic. Returns up to " +
      "10 hits with id, title, url, and modified time. Use this to find documents and slides.",
    input_schema: {
      type: "object",
      properties: { query: { type: "string", description: "Topic or keywords to search for." } },
      required: ["query"],
    },
  },
```

Add cases to the `switch` in `dispatch` (before `default`):

```ts
    case "confluence_search": {
      const q = requireString(obj, "query");
      const r = isCanned() ? { ok: true, hits: confluenceFixture as DocHit[] } : await confluenceSearch(q);
      return JSON.stringify(r);
    }

    case "gdrive_search": {
      const q = requireString(obj, "query");
      const r = isCanned() ? { ok: true, hits: driveFixture as DocHit[] } : await gdriveSearch(q);
      return JSON.stringify(r);
    }
```

- [ ] **Step 4: Run test to verify it passes**

Run: `bun test tests/tools.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add src/tools/index.ts tests/tools.test.ts
git commit -m "feat(tools): register confluence_search and gdrive_search"
```

---

## Task 7: Doc-correlation system prompt

**Files:**
- Modify: `prompts/system.md` (replace the planning-assistant prompt)

- [ ] **Step 1: Replace the prompt**

Overwrite `prompts/system.md` with:

```markdown
You are a **document-correlation assistant**. The user gives you a topic. Your job is to find
the documents about that topic across the user's systems and explain how they relate — in plain
language for a non-technical reader.

Work in three clearly-labelled phases. Always emit these exact Markdown headings so the order is
visible:

## Analyze
Restate the topic in one or two sentences and say what a good answer looks like (which systems
likely hold relevant docs, what "related" means here). Do NOT call any tools yet.

## Plan
List the concrete steps as a short numbered list — which systems you will search
(`confluence_search`, `gdrive_search`) and with what query. Then STOP and end your turn to wait
for the user's approval. Do NOT call any tools in this turn.

## Execute
(Only after the user replies "Approved - proceed".) Call `confluence_search` and `gdrive_search`
with your planned queries. Then correlate the hits:
- group documents that are about the same thing,
- flag likely **duplicates / overlaps**,
- name the **likely canonical** document and why,
- note **gaps** (topics with no doc, or only a stale draft).
Finally call `write_file` to save a short Markdown brief to `brief.md`, then present a concise
summary of the correlation to the user.

Style: concise, plain language, no jargon. Prefer a short bulleted brief over long prose.
Markdown is rendered in a browser — start list items at column 0, separate sections with blank
lines.
```

- [ ] **Step 2: Sanity check it loads**

Run: `cd /Users/bsolga/Development/Projects/mini-ai-agent && bun -e "import('./src/prompts.js').then(m => console.log(m.loadPrompt('system').slice(0,40)))"`
Expected: prints `You are a **document-correlation assistant`.

- [ ] **Step 3: Commit**

```bash
git add prompts/system.md
git commit -m "feat(prompt): doc-correlation Analyze/Plan/Execute with approval gate"
```

---

## Task 8: Event-emitting runner with approval gate

**Files:**
- Modify: `src/agent.ts` (add optional `onEvent` hook; emit tool events)
- Create: `src/runner.ts`
- Test: `tests/runner.smoke.test.ts`

- [ ] **Step 1: Add an event hook to `Agent.chat`**

In `src/agent.ts`, extend the constructor opts type and class with an optional emitter, and emit
tool events. Add to the `opts` type: `onEvent?: (e: AgentEvent) => void;`. Define and export the
event type at the top of the file:

```ts
export type AgentEvent =
  | { type: "tool"; name: string; status: "start" | "ok" | "error"; summary: string }
  | { type: "text"; text: string };
```

Store it: `private readonly onEvent?: (e: AgentEvent) => void;` set from `opts.onEvent`. In the
tool loop, wrap each dispatch:

```ts
this.onEvent?.({ type: "tool", name: tu.name, status: "start", summary: JSON.stringify(tu.input) });
try {
  const result = await dispatch(tu.name, tu.input);
  this.onEvent?.({ type: "tool", name: tu.name, status: "ok", summary: `${result.length} chars` });
  // ...existing return of tool_result
} catch (err) {
  this.onEvent?.({ type: "tool", name: tu.name, status: "error", summary: String(err) });
  // ...existing error tool_result
}
```

And after extracting final text on `end_turn`, emit `this.onEvent?.({ type: "text", text })` before returning it.

- [ ] **Step 2: Write the failing smoke test**

```ts
// tests/runner.smoke.test.ts
import { test, expect } from "bun:test";
import { Runner } from "../src/runner.js";

test("runner reaches approval gate, then completes after approve (canned, fake model)", async () => {
  process.env.CANNED = "1";
  const events: string[] = [];
  // Fake agent: first turn returns plan + awaits; second turn 'executes'.
  const fakeAgent = {
    calls: 0,
    async chat(_msg: string) {
      this.calls++;
      if (this.calls === 1) return "## Analyze\nfoo\n## Plan\n1. search\n";
      return "## Execute\nDone. Wrote brief.md";
    },
  };
  const runner = new Runner(fakeAgent as any, (e) => events.push(e.type));
  await runner.start("onboarding");
  expect(runner.state).toBe("awaiting_approval");
  await runner.approve();
  expect(runner.state).toBe("done");
  expect(events).toContain("await_approval");
  expect(events).toContain("done");
  delete process.env.CANNED;
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `bun test tests/runner.smoke.test.ts`
Expected: FAIL — module `../src/runner.js` not found.

- [ ] **Step 4: Implement `runner.ts`**

```ts
// src/runner.ts
export type RunnerState = "idle" | "analyzing" | "awaiting_approval" | "executing" | "done" | "error";

export type RunnerEvent =
  | { type: "phase"; phase: "analyze" | "plan" | "execute" | "result"; text: string }
  | { type: "tool"; name: string; status: string; summary: string }
  | { type: "await_approval" }
  | { type: "done" }
  | { type: "error"; message: string };

interface ChatLike {
  chat(msg: string, signal?: AbortSignal): Promise<string>;
}

/** Splits a model reply containing "## Analyze / ## Plan / ## Execute" headings into phase events. */
export function splitPhases(text: string): Array<{ phase: "analyze" | "plan" | "execute" | "result"; text: string }> {
  const out: Array<{ phase: "analyze" | "plan" | "execute" | "result"; text: string }> = [];
  const re = /^##\s*(Analyze|Plan|Execute)\s*$/gim;
  const idx: Array<{ name: string; at: number; end: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) idx.push({ name: m[1].toLowerCase(), at: re.lastIndex, end: m.index });
  if (idx.length === 0) return [{ phase: "result", text: text.trim() }];
  for (let i = 0; i < idx.length; i++) {
    const body = text.slice(idx[i].at, i + 1 < idx.length ? idx[i + 1].end : undefined).trim();
    out.push({ phase: idx[i].name as "analyze" | "plan" | "execute", text: body });
  }
  return out;
}

export class Runner {
  state: RunnerState = "idle";
  private task = "";
  constructor(private agent: ChatLike, private emit: (e: RunnerEvent) => void) {}

  async start(task: string): Promise<void> {
    this.task = task;
    this.state = "analyzing";
    try {
      const reply = await this.agent.chat(task);
      for (const p of splitPhases(reply)) this.emit({ type: "phase", phase: p.phase, text: p.text });
      this.state = "awaiting_approval";
      this.emit({ type: "await_approval" });
    } catch (e) {
      this.state = "error";
      this.emit({ type: "error", message: (e as Error).message });
    }
  }

  async approve(): Promise<void> {
    if (this.state !== "awaiting_approval") return;
    this.state = "executing";
    try {
      const reply = await this.agent.chat("Approved - proceed");
      for (const p of splitPhases(reply)) this.emit({ type: "phase", phase: p.phase === "analyze" ? "result" : p.phase, text: p.text });
      this.state = "done";
      this.emit({ type: "done" });
    } catch (e) {
      this.state = "error";
      this.emit({ type: "error", message: (e as Error).message });
    }
  }
}
```

The runner forwards the agent's own `onEvent` tool events through the same `emit` callback when
wired in the server (Task 9); the smoke test only checks the phase/approval/done sequence.

- [ ] **Step 5: Run test to verify it passes**

Run: `bun test tests/runner.smoke.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/agent.ts src/runner.ts tests/runner.smoke.test.ts
git commit -m "feat(runner): phase-splitting runner with approval gate + agent tool events"
```

---

## Task 9: Web server (Bun.serve) with SSE + approval + preflight

**Files:**
- Create: `src/web/server.ts`

- [ ] **Step 1: Implement the server**

```ts
// src/web/server.ts
import "dotenv/config";
import * as fs from "node:fs";
import * as path from "node:path";
import { Agent } from "../agent.js";
import { Runner, type RunnerEvent } from "../runner.js";
import { loadPrompt } from "../prompts.js";

const PORT = Number(process.env.WEB_PORT ?? 4321);
const PUBLIC = path.join(import.meta.dir, "public");

interface Run {
  runner: Runner;
  clients: Set<ReadableStreamDefaultController>;
  buffer: RunnerEvent[];
}
const runs = new Map<string, Run>();

function preflight(): string[] {
  const errs: string[] = [];
  if (!process.env.ANTHROPIC_API_KEY) errs.push("ANTHROPIC_API_KEY not set");
  if (!process.env.MODEL) errs.push("MODEL not set");
  if (process.env.CANNED !== "1") {
    if (!process.env.CONFLUENCE_URL) errs.push("CONFLUENCE_URL not set (or run with CANNED=1)");
    const tokenPath = process.env.GOOGLE_TOKEN_PATH ||
      path.join(process.env.HOME ?? "", ".config/mcp-google-sheets/token.json");
    if (!fs.existsSync(tokenPath)) errs.push(`Google token file missing: ${tokenPath}`);
  }
  return errs;
}

function send(run: Run, e: RunnerEvent) {
  run.buffer.push(e);
  const data = `data: ${JSON.stringify(e)}\n\n`;
  for (const c of run.clients) c.enqueue(new TextEncoder().encode(data));
}

function newAgent(onEvent: (e: { type: string; name?: string; status?: string; summary?: string }) => void): Agent {
  return new Agent({
    apiKey: process.env.ANTHROPIC_API_KEY!,
    model: process.env.MODEL!,
    systemPromptOverride: loadPrompt("system"),
    onEvent: (ev) => { if (ev.type === "tool") onEvent(ev); },
  } as any);
}

Bun.serve({
  port: PORT,
  async fetch(req) {
    const url = new URL(req.url);

    if (url.pathname === "/") return new Response(Bun.file(path.join(PUBLIC, "index.html")));
    if (url.pathname === "/app.js") return new Response(Bun.file(path.join(PUBLIC, "app.js")));
    if (url.pathname === "/app.css") return new Response(Bun.file(path.join(PUBLIC, "app.css")));

    if (url.pathname === "/preflight") {
      return Response.json({ errors: preflight(), canned: process.env.CANNED === "1" });
    }

    if (url.pathname === "/run" && req.method === "POST") {
      const { task } = (await req.json()) as { task: string };
      const id = crypto.randomUUID();
      const run: Run = { runner: null as unknown as Runner, clients: new Set(), buffer: [] };
      const agent = newAgent((tool) => send(run, { type: "tool", name: tool.name!, status: tool.status!, summary: tool.summary! }));
      run.runner = new Runner(agent, (e) => send(run, e));
      runs.set(id, run);
      run.runner.start(task); // fire and forget; events stream over SSE
      return Response.json({ id });
    }

    if (url.pathname.startsWith("/approve/") && req.method === "POST") {
      const id = url.pathname.split("/")[2];
      const run = runs.get(id);
      if (!run) return new Response("no such run", { status: 404 });
      run.runner.approve();
      return Response.json({ ok: true });
    }

    const ev = url.pathname.match(/^\/events\/(.+)$/);
    if (ev) {
      const run = runs.get(ev[1]);
      if (!run) return new Response("no such run", { status: 404 });
      const stream = new ReadableStream({
        start(controller) {
          run.clients.add(controller);
          for (const e of run.buffer) controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(e)}\n\n`));
        },
        cancel() {},
      });
      return new Response(stream, {
        headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" },
      });
    }

    return new Response("not found", { status: 404 });
  },
});

console.log(`Doc Correlator on http://localhost:${PORT}  (CANNED=${process.env.CANNED ?? "0"})`);
for (const e of preflight()) console.warn("PREFLIGHT:", e);
```

Note: this requires `Agent` to accept `systemPromptOverride` and `onEvent`. The `onEvent` was
added in Task 8. Add `systemPromptOverride?: string` to the `Agent` opts and use it in place of
`loadPrompt("system")` when present (one-line change in the constructor).

- [ ] **Step 2: Add `systemPromptOverride` to Agent**

In `src/agent.ts` constructor: `this.systemPrompt = opts.systemPromptOverride ?? loadPrompt("system");` and add `systemPromptOverride?: string;` to the opts type. Also make `initialUserMessage` optional usage safe (the web path passes none).

- [ ] **Step 3: Manual smoke (canned)**

Run: `CANNED=1 ANTHROPIC_API_KEY=x MODEL=claude-sonnet-4-6 bun run src/web/server.ts`
Expected: prints `Doc Correlator on http://localhost:4321 (CANNED=1)` and no PREFLIGHT errors.
Stop with Ctrl-C.

- [ ] **Step 4: Commit**

```bash
git add src/web/server.ts src/agent.ts
git commit -m "feat(web): Bun.serve server with SSE stream, approval, preflight"
```

---

## Task 10: Single-pane web UI

**Files:**
- Create: `src/web/public/index.html`, `src/web/public/app.css`, `src/web/public/app.js`

- [ ] **Step 1: `index.html`**

```html
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>AI Agent · Doc Correlator</title>
  <link rel="stylesheet" href="/app.css" />
</head>
<body>
  <header><strong>AI Agent · Doc Correlator</strong><span class="brand">N-iX</span></header>
  <div id="preflight" class="banner hidden"></div>
  <main>
    <form id="taskForm">
      <input id="task" placeholder="Find docs about… (e.g. onboarding)" autocomplete="off" />
      <button type="submit">Run</button>
    </form>
    <div id="stream"></div>
  </main>
  <script src="/app.js"></script>
</body>
</html>
```

- [ ] **Step 2: `app.css`**

```css
:root { --blue:#cfe2f3; --peach:#fce5cd; --ink:#2f3b47; }
* { box-sizing: border-box; }
body { font-family: -apple-system, Segoe UI, Roboto, sans-serif; color: var(--ink); margin: 0; }
header { display:flex; justify-content:space-between; align-items:center; padding:14px 22px; border-bottom:1px solid #e6ebf0; }
header .brand { color:#e8552d; font-weight:700; }
main { max-width: 820px; margin: 0 auto; padding: 22px; }
form { display:flex; gap:10px; margin-bottom:18px; }
#task { flex:1; padding:12px 14px; font-size:16px; border:1px solid #cdd6df; border-radius:10px; }
button { padding:12px 18px; font-size:15px; border:0; border-radius:10px; background:var(--ink); color:#fff; cursor:pointer; }
.card { border:1px solid #e6ebf0; border-left:5px solid var(--blue); border-radius:10px; padding:12px 16px; margin:10px 0; white-space:pre-wrap; }
.card.plan { border-left-color:#ddd6e6; } .card.execute { border-left-color:var(--peach); } .card.result { border-left-color:#86b07a; }
.card .label { font-weight:700; font-size:12px; letter-spacing:.06em; color:#7d8a97; }
.tool { font-size:13px; color:#5f7a56; margin:4px 0; }
.approve { display:flex; gap:10px; margin:12px 0; }
.banner { background:#fde2e1; color:#8a2b22; padding:10px 16px; }
.hidden { display:none; }
```

- [ ] **Step 3: `app.js`**

```js
const $ = (s) => document.querySelector(s);
const stream = $("#stream");

function card(cls, label, text) {
  const d = document.createElement("div");
  d.className = `card ${cls}`;
  d.innerHTML = `<div class="label">${label}</div>`;
  const body = document.createElement("div"); body.textContent = text; d.appendChild(body);
  stream.appendChild(d); window.scrollTo(0, document.body.scrollHeight);
  return d;
}

async function preflight() {
  const r = await fetch("/preflight").then((x) => x.json());
  if (r.errors.length) { const b = $("#preflight"); b.classList.remove("hidden"); b.textContent = "Setup issue: " + r.errors.join(" · "); }
  if (r.canned) card("plan", "MODE", "Running in offline rehearsal mode (CANNED=1).");
}
preflight();

let currentId = null;

$("#taskForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  stream.innerHTML = "";
  const task = $("#task").value.trim(); if (!task) return;
  const { id } = await fetch("/run", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ task }) }).then((x) => x.json());
  currentId = id;
  const es = new EventSource(`/events/${id}`);
  es.onmessage = (m) => {
    const e = JSON.parse(m.data);
    if (e.type === "phase") card(e.phase, e.phase.toUpperCase(), e.text);
    else if (e.type === "tool") { const t = document.createElement("div"); t.className = "tool"; t.textContent = `▸ ${e.name} ${e.status} — ${e.summary}`; stream.appendChild(t); }
    else if (e.type === "await_approval") {
      const wrap = document.createElement("div"); wrap.className = "approve";
      const ok = document.createElement("button"); ok.textContent = "Approve plan";
      ok.onclick = async () => { wrap.remove(); await fetch(`/approve/${currentId}`, { method: "POST" }); };
      wrap.appendChild(ok); stream.appendChild(wrap);
    } else if (e.type === "done") es.close();
    else if (e.type === "error") { card("result", "ERROR", e.message); es.close(); }
  };
});
```

- [ ] **Step 4: Manual verify (canned)**

Run: `CANNED=1 ANTHROPIC_API_KEY=x MODEL=claude-sonnet-4-6 bun run src/web/server.ts`, open `http://localhost:4321`, type "onboarding", Run. With a real `ANTHROPIC_API_KEY` you should see ANALYZE/PLAN, an Approve button, then EXECUTE with tool lines and a RESULT brief. (Without a real key the model call errors — that's expected; the canned flag only stubs the *connectors*, not the model.)

- [ ] **Step 5: Commit**

```bash
git add src/web/public
git commit -m "feat(web): single-pane Doc Correlator UI with approval button"
```

---

## Task 11: Full typecheck + test pass + README

**Files:**
- Modify: `README.md`

- [ ] **Step 1: Typecheck + tests**

Run: `bun run typecheck && bun test`
Expected: typecheck PASS; all unit + smoke tests PASS.

- [ ] **Step 2: Add a "Demo (web)" section to README**

```markdown
## Demo (web) — Doc Correlator

```bash
bun install
cp .env.example .env   # fill ANTHROPIC_API_KEY, MODEL, CONFLUENCE_* ; Drive uses the OAuth token file
bun run web            # http://localhost:4321
```

Type a topic (e.g. "onboarding"). Watch the agent **Analyze → Plan**, click **Approve plan**,
then watch it **Execute** searches across Confluence + Google Drive and produce a correlation
brief. Rehearse offline with `CANNED=1 bun run web` (stubs the connectors, not the model).
```

- [ ] **Step 3: Commit**

```bash
git add README.md
git commit -m "docs: web demo instructions for Doc Correlator"
```

---

## Task 12 (STRETCH): Jira connector + tool

Only do this once Tasks 1-11 are green and the live Confluence+Drive demo works.

**Files:**
- Create: `src/connectors/jira.ts`
- Modify: `src/tools/index.ts`, `src/connectors/index.ts`
- Test: `tests/jira.test.ts`

- [ ] **Step 1: Test** — mirror `tests/confluence.test.ts`: `jiraSearch("onboarding")` against a fake fetch returning `{ issues: [{ key:"HR-1", fields:{ summary:"Onboard new hire" } }] }`, asserting a `DocHit` with `source:"jira"`, `id:"HR-1"`, `url` = `${base}/browse/HR-1`.
- [ ] **Step 2: Run test, verify it fails.** `bun test tests/jira.test.ts`
- [ ] **Step 3: Implement `jira.ts`** — `GET ${JIRA_URL}/rest/api/3/search?jql=text~"<q>"&maxResults=10`, basic auth from `CONFLUENCE_USERNAME` + `CONFLUENCE_API_TOKEN` (same Atlassian token), `JIRA_URL` defaulting to `CONFLUENCE_URL` with `/wiki` stripped. Map `issues[].{key,fields.summary}` → `DocHit`. Extract Confluence/Drive links from `fields.description` if present (regex for `https://…atlassian.net/…` and `https://…google.com/…`).
- [ ] **Step 4: Run test, verify it passes.**
- [ ] **Step 5: Register `jira_search` tool** in `src/tools/index.ts` (mirror Task 6) and add a `jira` fixture + branch to `searchAll`.
- [ ] **Step 6: Commit** `feat(connectors): Jira search (stretch)`.

---

## Self-review

**Spec coverage:** agent core reuse (Tasks 6-8) ✓; Confluence connector (Task 4) ✓; Drive connector (Tasks 2-3) ✓; auth port from deck-lib (Task 2) ✓; agent tools (Task 6) ✓; doc-correlation prompt + Analyze/Plan/Execute + approval (Tasks 7-8) ✓; single-pane web UI + SSE event protocol (Tasks 9-10) ✓; approval gate as a user turn (Task 8 runner.approve → "Approved - proceed") ✓; data flow / correlation (Task 7 prompt) ✓; demo-critical error handling: preflight banner (Tasks 9-10), structured connector errors (Tasks 3-4), timeouts (Tasks 3-4) ✓; `--canned` rehearsal (Tasks 5-6) ✓; tests (Tasks 2-8) ✓; reuse map (Tasks 2-4) ✓; Jira stretch (Task 12) ✓. Out-of-scope items (write-back, multi-user) correctly omitted.

**Placeholder scan:** no TBD/TODO; every code step shows complete code; commands have expected output.

**Type consistency:** `ConnectorResult`/`DocHit` (Task 1) used consistently in Tasks 3-6; `searchAll`/`isCanned` (Task 5) used in Task 6; `AgentEvent` + `onEvent` (Task 8) consumed by the server (Task 9); `RunnerEvent`/`Runner.start`/`Runner.approve`/`splitPhases` (Task 8) consumed by Task 9 and the smoke test; `systemPromptOverride` added (Task 9 Step 2) matches its use (Task 9 Step 1).
