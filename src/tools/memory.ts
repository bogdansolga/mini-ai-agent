import * as fs from "node:fs/promises";
import * as path from "node:path";
import { resolveSafePath, WORKSPACE_ROOT } from "../sandbox.js";

const MEMORY_DIR_REL = "memory";
const MEMORY_DIR_ABS = path.join(WORKSPACE_ROOT, MEMORY_DIR_REL);
const TOPIC_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function validateTopic(topic: string): void {
  if (!TOPIC_SLUG_RE.test(topic)) {
    throw new Error(
      `Invalid topic '${topic}': must be kebab-case ([a-z0-9-], no leading/trailing/double dashes).`
    );
  }
}

function topicPath(topic: string): string {
  validateTopic(topic);
  return resolveSafePath(path.join(MEMORY_DIR_REL, `${topic}.md`));
}

async function ensureMemoryDir(): Promise<void> {
  await fs.mkdir(MEMORY_DIR_ABS, { recursive: true });
}

async function listTopics(): Promise<string[]> {
  try {
    const entries = await fs.readdir(MEMORY_DIR_ABS);
    return entries.filter((e) => e.endsWith(".md")).sort();
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
}

// ── memory_write ──────────────────────────────────────────────────────────────

export async function memory_write({
  topic,
  content,
  tags,
}: {
  topic: string;
  content: string;
  tags?: string[];
}): Promise<string> {
  const resolved = topicPath(topic);
  await ensureMemoryDir();

  const timestamp = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const tagSuffix = tags && tags.length > 0 ? `  — ${tags.join(", ")}` : "";
  const header = `## ${timestamp}${tagSuffix}\n\n`;
  const entry = `${header}${content.trim()}\n\n`;

  let existing = "";
  try {
    existing = await fs.readFile(resolved, "utf8");
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }

  const next = existing.length === 0 ? `# ${topic}\n\n${entry}` : `${existing}${entry}`;
  await fs.writeFile(resolved, next, "utf8");
  const byteLen = Buffer.byteLength(entry, "utf8");
  return `Appended ${byteLen} bytes to memory/${topic}.md`;
}

// ── memory_read ───────────────────────────────────────────────────────────────

export async function memory_read({ topic }: { topic?: string }): Promise<string> {
  if (topic !== undefined) {
    const resolved = topicPath(topic);
    try {
      return await fs.readFile(resolved, "utf8");
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") {
        return `No memory file for topic '${topic}'.`;
      }
      throw err;
    }
  }

  const files = await listTopics();
  if (files.length === 0) return "Memory store is empty.";

  const lines: string[] = ["Memory topics:"];
  for (const file of files) {
    const slug = file.replace(/\.md$/, "");
    const abs = path.join(MEMORY_DIR_ABS, file);
    let preview = "";
    try {
      const text = await fs.readFile(abs, "utf8");
      preview = text
        .split("\n")
        .filter((l) => l.trim().length > 0 && !l.startsWith("#"))
        .slice(0, 3)
        .join(" / ");
    } catch {
      preview = "(unreadable)";
    }
    lines.push(`- ${slug}: ${preview || "(empty)"}`);
  }
  return lines.join("\n");
}

// ── memory_search ─────────────────────────────────────────────────────────────

export async function memory_search({ query }: { query: string }): Promise<string> {
  const lowerQuery = query.toLowerCase();
  const matches: string[] = [];
  const files = await listTopics();

  for (const file of files) {
    if (matches.length >= 20) break;

    const abs = path.join(MEMORY_DIR_ABS, file);

    try {
      const real = await fs.realpath(abs);
      if (real !== WORKSPACE_ROOT && !real.startsWith(WORKSPACE_ROOT + path.sep)) {
        continue;
      }
    } catch {
      continue;
    }

    let text: string;
    try {
      text = await fs.readFile(abs, "utf8");
    } catch {
      continue;
    }

    const lines = text.split("\n");
    for (let i = 0; i < lines.length && matches.length < 20; i++) {
      if (lines[i].toLowerCase().includes(lowerQuery)) {
        matches.push(`memory/${file}:${i + 1}: ${lines[i]}`);
      }
    }
  }

  return matches.length > 0 ? matches.join("\n") : "No matches in memory.";
}
