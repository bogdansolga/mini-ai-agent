import type Anthropic from "@anthropic-ai/sdk";
import { read_file, write_file, search_files } from "./files";
import { memory_read, memory_write, memory_search } from "./memory";
import { confluenceSearch } from "../connectors/confluence";
import { gdriveSearch } from "../connectors/gdrive";
import { jiraSearch } from "../connectors/jira";
import { isCanned } from "../connectors/index";
import confluenceFixture from "../connectors/fixtures/confluence.json" with { type: "json" };
import driveFixture from "../connectors/fixtures/drive.json" with { type: "json" };
import jiraFixture from "../connectors/fixtures/jira.json" with { type: "json" };
import type { DocHit } from "../connectors/types";

function requireString(obj: Record<string, unknown>, key: string): string {
  const v = obj[key];
  if (typeof v !== "string") {
    throw new Error(`Invalid tool input: '${key}' must be a string`);
  }
  return v;
}

function optionalString(obj: Record<string, unknown>, key: string): string | undefined {
  const v = obj[key];
  if (v === undefined) return undefined;
  if (typeof v !== "string") {
    throw new Error(`Invalid tool input: '${key}' must be a string if provided`);
  }
  return v;
}

function optionalStringArray(obj: Record<string, unknown>, key: string): string[] | undefined {
  const v = obj[key];
  if (v === undefined) return undefined;
  if (!Array.isArray(v) || !v.every((x) => typeof x === "string")) {
    throw new Error(`Invalid tool input: '${key}' must be an array of strings if provided`);
  }
  return v as string[];
}

export const TOOLS: Anthropic.Tool[] = [
  {
    name: "read_file",
    description:
      "Read the UTF-8 contents of a file inside the workspace sandbox. " +
      "Paths are relative to workspace/ and must not escape it (symlinks are also checked).",
    input_schema: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: "Path to the file, relative to workspace/.",
        },
      },
      required: ["path"],
    },
  },
  {
    name: "write_file",
    description:
      "Write (or overwrite) a UTF-8 file inside the workspace sandbox. " +
      "Parent directories are created automatically. " +
      "Paths are relative to workspace/ and must not escape it.",
    input_schema: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: "Destination path, relative to workspace/.",
        },
        content: {
          type: "string",
          description: "Full UTF-8 text content to write.",
        },
      },
      required: ["path", "content"],
    },
  },
  {
    name: "search_files",
    description:
      "Case-insensitive substring search across files in the workspace sandbox. " +
      "Scans files matching a glob pattern and returns up to 20 matching lines. " +
      "Paths are relative to workspace/.",
    input_schema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Substring to search for (case-insensitive).",
        },
        path_glob: {
          type: "string",
          description:
            "Glob pattern for files to search. Defaults to **/*.md. " +
            "Examples: **/*.ts, **/*.json, *.txt",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "memory_read",
    description:
      "Read long-term memory. If 'topic' is provided, returns the contents of memory/<topic>.md. " +
      "If omitted, returns an index of all memory topics with a short preview of each. " +
      "Call this at the start of a session to see what is already known.",
    input_schema: {
      type: "object",
      properties: {
        topic: {
          type: "string",
          description:
            "Optional kebab-case topic slug (e.g. 'preferences'). " +
            "Omit to list all topics.",
        },
      },
    },
  },
  {
    name: "memory_write",
    description:
      "Append a durable entry to long-term memory at memory/<topic>.md. " +
      "Use ONLY for facts that should survive the next session: user preferences, " +
      "project conventions, recurring constraints, decisions. " +
      "Do NOT use for conversation transcripts or single-session task state.",
    input_schema: {
      type: "object",
      properties: {
        topic: {
          type: "string",
          description:
            "Kebab-case slug used as filename (e.g. 'preferences', 'project-conventions'). " +
            "Must match /^[a-z0-9]+(-[a-z0-9]+)*$/.",
        },
        content: {
          type: "string",
          description: "The entry body. One fact or decision, concise.",
        },
        tags: {
          type: "array",
          items: { type: "string" },
          description: "Optional tags appended to the entry header.",
        },
      },
      required: ["topic", "content"],
    },
  },
  {
    name: "memory_search",
    description:
      "Case-insensitive substring search across all long-term memory files. " +
      "Returns up to 20 matching lines with 'memory/<file>:<line>:' prefixes.",
    input_schema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Substring to search for (case-insensitive).",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "confluence_search",
    description:
      "Search N-iX Confluence for pages matching a topic. Returns up to 25 hits " +
      "with id, title, url, and a snippet. Use this to find documentation pages.",
    input_schema: {
      type: "object",
      properties: { query: { type: "string", description: "Topic or keywords to search for." } },
      required: ["query"],
    },
  },
  {
    name: "gdrive_search",
    description:
      "Search the user's Google Drive (full-text) for files matching a topic. Returns up to " +
      "10 hits with id, title, url, and modified time. Use this to find documents and slides.",
    input_schema: {
      type: "object",
      properties: { query: { type: "string", description: "Topic or keywords to search for." } },
      required: ["query"],
    },
  },
  {
    name: "jira_search",
    description:
      "Search N-iX Jira for issues matching a topic. Returns up to 15 hits with key, " +
      "summary, url, and last-updated time. Use this to find related tickets and tasks.",
    input_schema: {
      type: "object",
      properties: { query: { type: "string", description: "Topic or keywords to search for." } },
      required: ["query"],
    },
  },
];

export async function dispatch(name: string, input: unknown): Promise<string> {
  if (typeof input !== "object" || input === null) {
    throw new Error("Invalid tool input: expected an object");
  }

  const obj = input as Record<string, unknown>;

  switch (name) {
    case "read_file":
      return read_file({ path: requireString(obj, "path") });

    case "write_file":
      return write_file({
        path: requireString(obj, "path"),
        content: requireString(obj, "content"),
      });

    case "search_files":
      return search_files({
        query: requireString(obj, "query"),
        path_glob: optionalString(obj, "path_glob"),
      });

    case "memory_read":
      return memory_read({ topic: optionalString(obj, "topic") });

    case "memory_write":
      return memory_write({
        topic: requireString(obj, "topic"),
        content: requireString(obj, "content"),
        tags: optionalStringArray(obj, "tags"),
      });

    case "memory_search":
      return memory_search({ query: requireString(obj, "query") });

    case "confluence_search": {
      const q = requireString(obj, "query");
      const r = isCanned() ? { ok: true, hits: confluenceFixture as DocHit[] } : await confluenceSearch(q);
      return JSON.stringify(r);
    }

    case "gdrive_search": {
      const q = requireString(obj, "query");
      const r = isCanned() ? { ok: true, hits: driveFixture as DocHit[] } : await gdriveSearch(q);
      return JSON.stringify(r);
    }

    case "jira_search": {
      const q = requireString(obj, "query");
      const r = isCanned() ? { ok: true, hits: jiraFixture as DocHit[] } : await jiraSearch(q);
      return JSON.stringify(r);
    }

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}
