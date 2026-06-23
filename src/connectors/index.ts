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
