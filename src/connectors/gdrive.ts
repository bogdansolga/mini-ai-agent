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
