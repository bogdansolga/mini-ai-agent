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
