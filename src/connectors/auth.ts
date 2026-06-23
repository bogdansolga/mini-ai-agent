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
