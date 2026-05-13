import type Anthropic from "@anthropic-ai/sdk";
import { read_file, write_file, search_files } from "./files.js";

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

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}
