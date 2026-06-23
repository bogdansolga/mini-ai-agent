import "dotenv/config";
import * as fs from "node:fs";
import * as path from "node:path";

export const runtime = "nodejs";

function preflight(): string[] {
  const errs: string[] = [];
  if (!process.env.ANTHROPIC_API_KEY) errs.push("ANTHROPIC_API_KEY not set");
  if (!process.env.MODEL) errs.push("MODEL not set");
  if (process.env.CANNED !== "1") {
    if (!process.env.CONFLUENCE_URL) errs.push("CONFLUENCE_URL not set (or run with CANNED=1)");
    const tokenPath =
      process.env.GOOGLE_TOKEN_PATH ||
      path.join(process.env.HOME ?? "", ".config/mcp-google-sheets/token.json");
    if (!fs.existsSync(tokenPath)) errs.push(`Google token file missing: ${tokenPath}`);
  }
  return errs;
}

export function GET(): Response {
  return Response.json({ errors: preflight(), canned: process.env.CANNED === "1" });
}
