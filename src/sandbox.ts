import * as path from "node:path";

export const WORKSPACE_ROOT = path.resolve("./workspace");

export function resolveSafePath(relPath: string): string {
  const resolved = path.resolve(WORKSPACE_ROOT, relPath);

  if (resolved !== WORKSPACE_ROOT && !resolved.startsWith(WORKSPACE_ROOT + path.sep)) {
    throw new Error("Refused: path escapes workspace");
  }

  return resolved;
}
