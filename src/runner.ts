// src/runner.ts
export type RunnerState = "idle" | "analyzing" | "awaiting_approval" | "executing" | "done" | "error";

export type RunnerEvent =
  | { type: "phase"; phase: "analyze" | "plan" | "execute" | "result"; text: string }
  | { type: "tool"; name: string; status: string; summary: string }
  | { type: "await_approval" }
  | { type: "done" }
  | { type: "error"; message: string };

interface ChatLike {
  chat(msg: string, signal?: AbortSignal): Promise<string>;
}

/** Splits a model reply containing "## Analyze / ## Plan / ## Execute" headings into phase events. */
export function splitPhases(text: string): Array<{ phase: "analyze" | "plan" | "execute" | "result"; text: string }> {
  const out: Array<{ phase: "analyze" | "plan" | "execute" | "result"; text: string }> = [];
  const re = /^##\s*(Analyze|Plan|Execute)\s*$/gim;
  const idx: Array<{ name: string; at: number; end: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) idx.push({ name: m[1].toLowerCase(), at: re.lastIndex, end: m.index });
  if (idx.length === 0) return [{ phase: "result", text: text.trim() }];
  for (let i = 0; i < idx.length; i++) {
    const body = text.slice(idx[i].at, i + 1 < idx.length ? idx[i + 1].end : undefined).trim();
    out.push({ phase: idx[i].name as "analyze" | "plan" | "execute", text: body });
  }
  return out;
}

export class Runner {
  state: RunnerState = "idle";
  private task = "";
  constructor(private agent: ChatLike, private emit: (e: RunnerEvent) => void) {}

  async start(task: string): Promise<void> {
    this.task = task;
    this.state = "analyzing";
    try {
      const reply = await this.agent.chat(task);
      for (const p of splitPhases(reply)) this.emit({ type: "phase", phase: p.phase, text: p.text });
      this.state = "awaiting_approval";
      this.emit({ type: "await_approval" });
    } catch (e) {
      this.state = "error";
      this.emit({ type: "error", message: (e as Error).message });
    }
  }

  async approve(): Promise<void> {
    if (this.state !== "awaiting_approval") return;
    this.state = "executing";
    try {
      const reply = await this.agent.chat("Approved - proceed");
      for (const p of splitPhases(reply)) this.emit({ type: "phase", phase: p.phase === "analyze" ? "result" : p.phase, text: p.text });
      this.state = "done";
      this.emit({ type: "done" });
    } catch (e) {
      this.state = "error";
      this.emit({ type: "error", message: (e as Error).message });
    }
  }
}
