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
