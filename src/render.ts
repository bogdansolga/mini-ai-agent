import { marked } from "marked";
import { markedTerminal } from "marked-terminal";

// @ts-expect-error — @types/marked-terminal types lag marked's current major.
// The runtime shape is correct.
marked.use(markedTerminal());

// Strip leading whitespace from list-pattern lines. The model sometimes emits
// `    1. item` — CommonMark treats that as a code block, so inline tokens
// inside (e.g. **bold**) are not processed. Dedenting brings them back into
// flow as proper list items.
function dedentListItems(text: string): string {
  return text.replace(/^[ \t]+(\d+\.\s|[-*+]\s)/gm, "$1");
}

export function renderMarkdown(text: string): string {
  const out = marked.parse(dedentListItems(text), { async: false });
  return typeof out === "string" ? out.trimEnd() : text;
}
