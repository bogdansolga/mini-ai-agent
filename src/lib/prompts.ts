import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export function loadPrompt(
  name: string,
  vars?: Record<string, string>
): string {
  // Resolve from the repo root at runtime. process.cwd() is the project root
  // for both the Next server (dev/start) and the CLI (tsx src/index.ts).
  const promptPath = resolve(process.cwd(), "prompts", `${name}.md`);

  let content: string;
  try {
    content = readFileSync(promptPath, "utf-8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      throw new Error(`Prompt not found: ${name}.md`);
    }
    throw error;
  }

  if (!vars || Object.keys(vars).length === 0) {
    return content;
  }

  const substituted = content.replace(/\{\{(\w+)\}\}/g, (_, key: string) => {
    if (!(key in vars)) {
      throw new Error(`Missing prompt var: ${key} in ${name}.md`);
    }
    return vars[key];
  });

  return substituted;
}
