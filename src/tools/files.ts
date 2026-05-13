import * as fs from "node:fs/promises";
import * as path from "node:path";
import { resolveSafePath, WORKSPACE_ROOT } from "../sandbox.js";

// ── read_file ─────────────────────────────────────────────────────────────────

export async function read_file({ path: relPath }: { path: string }): Promise<string> {
  const resolved = resolveSafePath(relPath);

  // Defeat symlink escapes: re-validate real path after resolution.
  let real: string;
  try {
    real = await fs.realpath(resolved);
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return `File not found: ${relPath}`;
    }
    throw err;
  }

  if (real !== WORKSPACE_ROOT && !real.startsWith(WORKSPACE_ROOT + path.sep)) {
    throw new Error("Refused: resolved path escapes workspace");
  }

  return fs.readFile(resolved, "utf8");
}

// ── write_file ────────────────────────────────────────────────────────────────

export async function write_file({
  path: relPath,
  content,
}: {
  path: string;
  content: string;
}): Promise<string> {
  const resolved = resolveSafePath(relPath);

  // FIX-2: Validate parent dir and target file against symlink escape.
  const parentDir = path.dirname(resolved);
  try {
    const realParent = await fs.realpath(parentDir);
    if (realParent !== WORKSPACE_ROOT && !realParent.startsWith(WORKSPACE_ROOT + path.sep)) {
      throw new Error("Refused: path escapes workspace");
    }
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
      throw err;
    }
    // ENOENT on parent is fine — we'll mkdir it
  }

  try {
    const realTarget = await fs.realpath(resolved);
    if (realTarget !== WORKSPACE_ROOT && !realTarget.startsWith(WORKSPACE_ROOT + path.sep)) {
      throw new Error("Refused: path escapes workspace");
    }
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
      throw err;
    }
    // ENOENT on target is fine — new file
  }

  await fs.mkdir(parentDir, { recursive: true });
  await fs.writeFile(resolved, content, "utf8");
  const byteLen = Buffer.byteLength(content, "utf8");
  return `Wrote ${byteLen} bytes to ${relPath}`;
}

// ── search_files ──────────────────────────────────────────────────────────────

export async function search_files({
  query,
  path_glob = "**/*.md",
}: {
  query: string;
  path_glob?: string;
}): Promise<string> {
  const lowerQuery = query.toLowerCase();
  const matches: string[] = [];

  // FIX-1: collect all matches first so pattern errors surface during iteration
  let collected: string[];
  try {
    collected = await Array.fromAsync(fs.glob(path_glob, { cwd: WORKSPACE_ROOT }));
  } catch {
    return `Invalid glob: ${path_glob}`;
  }

  for (const relFile of collected) {
    if (matches.length >= 20) break;

    const absFile = path.join(WORKSPACE_ROOT, relFile);

    // FIX-3: skip files whose real path escapes the workspace
    try {
      const realFile = await fs.realpath(absFile);
      if (realFile !== WORKSPACE_ROOT && !realFile.startsWith(WORKSPACE_ROOT + path.sep)) {
        continue;
      }
    } catch {
      continue;
    }

    let text: string;
    try {
      text = await fs.readFile(absFile, "utf8");
    } catch {
      continue; // skip unreadable files
    }

    const lines = text.split("\n");
    for (let i = 0; i < lines.length && matches.length < 20; i++) {
      if (lines[i].toLowerCase().includes(lowerQuery)) {
        matches.push(`${relFile}:${i + 1}: ${lines[i]}`);
      }
    }
  }

  return matches.length > 0 ? matches.join("\n") : "No matches.";
}
