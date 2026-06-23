// src/connectors/index.ts
import { confluenceSearch } from "./confluence";
import { gdriveSearch } from "./gdrive";
import { jiraSearch } from "./jira";
import type { ConnectorResult, DocHit } from "./types";
import confluenceFixture from "./fixtures/confluence.json" with { type: "json" };
import driveFixture from "./fixtures/drive.json" with { type: "json" };
import jiraFixture from "./fixtures/jira.json" with { type: "json" };

export interface SearchOptions {
  canned?: boolean;
  limit?: number;
}

export interface SearchAllResult {
  confluence: ConnectorResult;
  drive: ConnectorResult;
  jira: ConnectorResult;
}

function canned(hits: unknown): ConnectorResult {
  return { ok: true, hits: hits as DocHit[] };
}

export function isCanned(opts?: SearchOptions): boolean {
  return opts?.canned ?? process.env.CANNED === "1";
}

export async function searchAll(query: string, opts: SearchOptions = {}): Promise<SearchAllResult> {
  if (isCanned(opts)) {
    return {
      confluence: canned(confluenceFixture),
      drive: canned(driveFixture),
      jira: canned(jiraFixture),
    };
  }
  const [confluence, drive, jira] = await Promise.all([
    confluenceSearch(query, opts.limit ?? 25),
    gdriveSearch(query, opts.limit ?? 10),
    jiraSearch(query, opts.limit ?? 15),
  ]);
  return { confluence, drive, jira };
}
