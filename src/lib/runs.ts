// src/lib/runs.ts
//
// Shared, process-wide run registry. A "run" owns a Runner, an ordered event
// log (each event carries a monotonically increasing index `i`), and a set of
// SSE subscriber callbacks. The index lets the SSE client dedup on reconnect
// (it replays the whole log on connect, then streams new events live).
import type { Runner, RunnerEvent } from "./runner";

export type IndexedEvent = RunnerEvent & { i: number };

export type Subscriber = (event: IndexedEvent) => void;

export interface Run {
  id: string;
  runner: Runner | null;
  events: IndexedEvent[];
  next: number;
  subscribers: Set<Subscriber>;
}

// Module-level singleton. Survives across requests within one server process.
const runs = new Map<string, Run>();

export function createRun(): Run {
  const id = crypto.randomUUID();
  const run: Run = {
    id,
    runner: null,
    events: [],
    next: 0,
    subscribers: new Set(),
  };
  runs.set(id, run);
  return run;
}

export function getRun(id: string): Run | undefined {
  return runs.get(id);
}

/** Append an event with the next index and notify all subscribers. */
export function emit(run: Run, event: RunnerEvent): void {
  const indexed: IndexedEvent = { ...event, i: run.next++ };
  run.events.push(indexed);
  for (const sub of run.subscribers) {
    try {
      sub(indexed);
    } catch {
      // A failing subscriber must not block delivery to the others; drop it.
      run.subscribers.delete(sub);
    }
  }
}
