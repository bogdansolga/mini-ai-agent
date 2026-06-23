// src/connectors/jira.ts
import type { ConnectorResult, DocHit } from "./types";

export interface JiraDeps {
  fetch: typeof fetch;
  env: Record<string, string | undefined>;
}

function defaultDeps(): JiraDeps {
  return { fetch, env: process.env };
}

// N-iX Jira lives on the same Atlassian host as Confluence and accepts the same
// API token, so we reuse the Confluence credentials and derive the Jira base by
// stripping the `/wiki` suffix from CONFLUENCE_URL. JIRA_* vars override if set.
function jiraBase(env: JiraDeps["env"]): string | undefined {
  const explicit = env.JIRA_URL;
  if (explicit) return explicit.replace(/\/+$/, "");
  const confluence = env.CONFLUENCE_URL;
  if (!confluence) return undefined;
  return confluence.replace(/\/+$/, "").replace(/\/wiki$/, "");
}

export async function jiraSearch(
  query: string,
  limit = 15,
  deps: JiraDeps = defaultDeps()
): Promise<ConnectorResult> {
  const base = jiraBase(deps.env);
  if (!base) return { ok: false, hits: [], message: "JIRA_URL / CONFLUENCE_URL not set" };

  const user = deps.env.JIRA_USERNAME ?? deps.env.CONFLUENCE_USERNAME ?? "";
  const tok = deps.env.JIRA_API_TOKEN ?? deps.env.CONFLUENCE_API_TOKEN ?? "";
  const auth = "Basic " + Buffer.from(`${user}:${tok}`).toString("base64");

  try {
    const jql = `text ~ "${query.replace(/"/g, '\\"')}" ORDER BY updated DESC`;
    const url =
      `${base}/rest/api/3/search/jql?jql=${encodeURIComponent(jql)}` +
      `&fields=summary,updated&maxResults=${limit}`;
    const res = await deps.fetch(url, {
      headers: { Authorization: auth, Accept: "application/json" },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return { ok: false, hits: [], message: `Jira ${res.status}: ${await res.text()}` };

    const j = (await res.json()) as {
      issues?: Array<{ key: string; fields?: { summary?: string; updated?: string } }>;
    };
    const hits: DocHit[] = (j.issues ?? []).map((it) => ({
      source: "jira",
      id: it.key,
      title: it.fields?.summary ?? it.key,
      url: `${base}/browse/${it.key}`,
      modifiedTime: it.fields?.updated,
    }));
    return { ok: true, hits };
  } catch (e) {
    return { ok: false, hits: [], message: `Jira error: ${(e as Error).message}` };
  }
}
