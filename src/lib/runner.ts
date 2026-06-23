// src/lib/runner.ts
//
// Drives a two-turn agent run for the live demo: a short PROPOSAL turn that
// stops for human approval, then an EXECUTE turn that runs the searches and
// returns the correlation brief. The `search` events are emitted by the API
// route (from the agent's tool events), not here — they're part of the shared
// RunnerEvent union so the SSE log is fully typed.

export type RunnerState =
  | "idle"
  | "proposing"
  | "awaiting_approval"
  | "executing"
  | "done"
  | "error";

export type RunnerEvent =
  | { type: "proposal"; text: string }
  | { type: "await_approval" }
  | {
      type: "search";
      source: "confluence" | "drive" | "jira";
      status: "start" | "done" | "error";
      count?: number;
      titles?: string[];
      message?: string;
    }
  | {
      type: "tool";
      id: string;
      name: string;
      label: string;
      icon: string;
      detail?: string;
      status: "start" | "done" | "error";
      count?: number;
    }
  | { type: "result"; text: string }
  | { type: "done" }
  | { type: "error"; message: string };

export interface ChatLike {
  chat(msg: string, signal?: AbortSignal): Promise<string>;
}

export class Runner {
  state: RunnerState = "idle";
  constructor(
    private agent: ChatLike,
    private emit: (e: RunnerEvent) => void,
  ) {}

  async start(task: string): Promise<void> {
    this.state = "proposing";
    try {
      const reply = await this.agent.chat(task);
      this.emit({ type: "proposal", text: reply.trim() });
      this.state = "awaiting_approval";
      this.emit({ type: "await_approval" });
    } catch (e) {
      this.state = "error";
      this.emit({ type: "error", message: (e as Error).message });
    }
  }

  async approve(note?: string): Promise<void> {
    if (this.state !== "awaiting_approval") return;
    this.state = "executing";
    // The agent proceeds on "Approved - proceed"; if the user revised the plan,
    // append it so the execute turn follows their instructions instead.
    const revised = note?.trim();
    const message = revised
      ? `Approved - proceed. Ignore your original proposal and follow this revised plan instead: ${revised}`
      : "Approved - proceed";
    try {
      // Tool/search events stream during this call via the agent's onEvent,
      // which the API route maps into `search` events.
      const reply = await this.agent.chat(message);
      this.emit({ type: "result", text: reply.trim() });
      this.state = "done";
      this.emit({ type: "done" });
    } catch (e) {
      this.state = "error";
      this.emit({ type: "error", message: (e as Error).message });
    }
  }
}
