import { marked } from "marked";
import { markedTerminal } from "marked-terminal";

// @ts-expect-error — @types/marked-terminal@6 was published against marked@9.
// The runtime shape is correct; the published types just haven't caught up.
marked.use(markedTerminal());

export function renderMarkdown(text: string): string {
  const out = marked.parse(text, { async: false });
  return typeof out === "string" ? out.trimEnd() : text;
}
