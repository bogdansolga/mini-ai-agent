"use client";

import { useEffect, useRef, useState } from "react";
import { Markdown } from "@/components/markdown";

type SearchState = {
  status: "start" | "done" | "error";
  count?: number;
  titles?: string[];
  message?: string;
};

type StreamEvent =
  | { type: "proposal"; text: string; i: number }
  | { type: "await_approval"; i: number }
  | {
      type: "search";
      source: "confluence" | "drive";
      status: "start" | "done" | "error";
      count?: number;
      titles?: string[];
      message?: string;
      i: number;
    }
  | { type: "result"; text: string; i: number }
  | { type: "done"; i: number }
  | { type: "error"; message: string; i: number };

const EXAMPLES = ["onboarding", "security policy", "expense process"];

const SOURCE_META: Record<"confluence" | "drive", { label: string; dot: string }> = {
  confluence: { label: "Confluence", dot: "bg-sky-500" },
  drive: { label: "Google Drive", dot: "bg-amber-500" },
};

export default function Page() {
  const [task, setTask] = useState("");
  const [runId, setRunId] = useState<string | null>(null);
  const [running, setRunning] = useState(false);

  const [proposal, setProposal] = useState<string | null>(null);
  const [awaiting, setAwaiting] = useState(false);
  const [approved, setApproved] = useState(false);
  const [searches, setSearches] = useState<Partial<Record<"confluence" | "drive", SearchState>>>({});
  const [result, setResult] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const esRef = useRef<EventSource | null>(null);
  const seen = useRef<Set<number>>(new Set());

  useEffect(() => () => esRef.current?.close(), []);

  function reset() {
    esRef.current?.close();
    esRef.current = null;
    seen.current = new Set();
    setRunId(null);
    setProposal(null);
    setAwaiting(false);
    setApproved(false);
    setSearches({});
    setResult(null);
    setDone(false);
    setError(null);
  }

  async function run(topic: string) {
    const t = topic.trim();
    if (!t || running) return;
    reset();
    setRunning(true);
    try {
      const { id } = (await fetch("/api/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ task: t }),
      }).then((r) => r.json())) as { id: string };
      setRunId(id);

      const es = new EventSource(`/api/events/${id}`);
      esRef.current = es;
      es.onmessage = (m) => {
        const e = JSON.parse(m.data) as StreamEvent;
        if (seen.current.has(e.i)) return; // dedup replayed events on reconnect
        seen.current.add(e.i);
        switch (e.type) {
          case "proposal":
            setProposal(e.text);
            break;
          case "await_approval":
            setAwaiting(true);
            break;
          case "search":
            setSearches((s) => ({
              ...s,
              [e.source]: { status: e.status, count: e.count, titles: e.titles, message: e.message },
            }));
            break;
          case "result":
            setResult(e.text);
            break;
          case "done":
            setDone(true);
            setRunning(false);
            es.close();
            break;
          case "error":
            setError(e.message);
            setRunning(false);
            es.close();
            break;
        }
      };
      // On transient drops EventSource auto-reconnects; the `seen` set dedups the replay.
      es.onerror = () => {};
    } catch (err) {
      setError((err as Error).message);
      setRunning(false);
    }
  }

  async function approve() {
    if (!runId) return;
    setAwaiting(false);
    setApproved(true);
    await fetch(`/api/approve/${runId}`, { method: "POST" });
  }

  function downloadBrief() {
    if (!result) return;
    const blob = new Blob([result], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const slug =
      task.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "brief";
    const a = document.createElement("a");
    a.href = url;
    a.download = `${slug}-brief.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  const sourcesInPlay = (["confluence", "drive"] as const).filter((s) => searches[s]);

  return (
    <main className="mx-auto min-h-dvh max-w-7xl px-6 py-8">
      <header className="mb-7 flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Documents Correlator</h1>
          <p className="text-sm text-muted-foreground">
            One agent, finding and connecting documents across your tools.
          </p>
        </div>
        <span className="text-sm font-bold text-[oklch(0.62_0.2_29)]">N-iX</span>
      </header>

      {/* Ask */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          run(task);
        }}
        className="flex gap-2"
      >
        <input
          value={task}
          onChange={(e) => setTask(e.target.value)}
          placeholder="What should the agent find?"
          autoFocus
          className="flex-1 rounded-md border border-border bg-white px-4 py-3 text-base outline-none focus:border-primary"
        />
        <button
          type="submit"
          disabled={running || !task.trim()}
          className="rounded-md bg-primary px-5 py-3 font-medium text-primary-foreground disabled:opacity-40"
        >
          Run
        </button>
      </form>
      {!proposal && !running && (
        <div className="mt-3 flex flex-wrap gap-2 text-sm">
          <span className="text-muted-foreground">Try:</span>
          {EXAMPLES.map((ex) => (
            <button
              key={ex}
              onClick={() => {
                setTask(ex);
                run(ex);
              }}
              className="rounded-full border border-border px-3 py-1 text-muted-foreground hover:border-primary hover:text-primary"
            >
              {ex}
            </button>
          ))}
        </div>
      )}

      <div className="mt-6 space-y-4">
        {/* Propose */}
        {(proposal || (running && !proposal)) && (
          <section className="rounded-xl border border-border border-l-4 border-l-primary bg-white p-4">
            <div className="mb-1 text-xs font-semibold tracking-wide text-muted-foreground">THE PLAN</div>
            {proposal ? (
              <div className="text-[15px]">
                <Markdown>{proposal}</Markdown>
              </div>
            ) : (
              <Pulse>Thinking…</Pulse>
            )}
            {awaiting && (
              <div className="mt-3 flex items-center gap-3">
                <button
                  onClick={approve}
                  className="rounded-md bg-primary px-4 py-2 font-medium text-primary-foreground"
                >
                  Approve plan
                </button>
                <span className="text-sm text-muted-foreground">
                  Nothing happens until you approve.
                </span>
              </div>
            )}
          </section>
        )}

        {/* Work */}
        {approved && (
          <section className="rounded-xl border border-border border-l-4 border-l-[var(--peach)] bg-white p-4">
            <div className="mb-2 text-xs font-semibold tracking-wide text-muted-foreground">
              WORKING
            </div>
            <div className="space-y-3">
              {sourcesInPlay.length === 0 && <Pulse>Getting started…</Pulse>}
              {sourcesInPlay.map((src) => {
                const st = searches[src]!;
                const meta = SOURCE_META[src];
                return (
                  <div key={src}>
                    <div className="flex items-center gap-2 text-[15px]">
                      <span className={`h-2 w-2 rounded-full ${meta.dot}`} />
                      <span className="font-medium">{meta.label}</span>
                      {st.status === "start" && <Pulse>Searching…</Pulse>}
                      {st.status === "done" && (
                        <span className="text-emerald-700">✓ {st.count} found</span>
                      )}
                      {st.status === "error" && (
                        <span className="text-[oklch(0.6_0.2_29)]">⚠ {st.message ?? "error"}</span>
                      )}
                    </div>
                    {st.status === "done" && st.titles && st.titles.length > 0 && (
                      <ul className="mt-1 ml-4 list-disc space-y-0.5 pl-4 text-sm text-muted-foreground">
                        {st.titles.map((t, idx) => (
                          <li key={idx}>{t}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Result */}
        {result && (
          <section className="rounded-xl border border-border border-l-4 border-l-emerald-500 bg-white p-4">
            <div className="mb-1 flex items-center justify-between gap-3">
              <div className="text-xs font-semibold tracking-wide text-muted-foreground">RESULT</div>
              <button
                onClick={downloadBrief}
                className="rounded-md border border-border px-2.5 py-1 text-xs font-medium text-primary hover:border-primary"
              >
                ↓ Download .md
              </button>
            </div>
            <div className="text-[15px]">
              <Markdown>{result}</Markdown>
            </div>
            {done && (
              <div className="mt-2 text-xs text-muted-foreground">Also saved to workspace/brief.md</div>
            )}
          </section>
        )}

        {/* Error */}
        {error && (
          <section className="rounded-xl border border-l-4 border-l-[oklch(0.6_0.2_29)] bg-white p-4 text-[oklch(0.5_0.18_29)]">
            <div className="mb-1 text-xs font-semibold tracking-wide">SOMETHING WENT WRONG</div>
            <div className="text-sm">{error}</div>
          </section>
        )}
      </div>
    </main>
  );
}

function Pulse({ children }: { children: React.ReactNode }) {
  return <span className="animate-pulse text-muted-foreground">{children}</span>;
}
