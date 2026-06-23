"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { Markdown } from "@/components/markdown";

type Source = "confluence" | "drive" | "jira";

type SearchState = {
  status: "start" | "done" | "error";
  count?: number;
  titles?: string[];
  message?: string;
};

type ToolStep = {
  id: string;
  name: string;
  label: string;
  icon: string;
  detail?: string;
  status: "start" | "done" | "error";
  count?: number;
};

type StreamEvent =
  | { type: "proposal"; text: string; i: number }
  | { type: "await_approval"; i: number }
  | {
      type: "search";
      source: Source;
      status: "start" | "done" | "error";
      count?: number;
      titles?: string[];
      message?: string;
      i: number;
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
      i: number;
    }
  | { type: "result"; text: string; i: number }
  | { type: "done"; i: number }
  | { type: "error"; message: string; i: number };

const EXAMPLES = [
  "onboarding",
  "security policy",
  "expense process",
  "vacation policy",
  "release process",
  "data privacy",
];

const SOURCE_META: Record<Source, { label: string; dot: string }> = {
  confluence: { label: "Confluence", dot: "bg-sky-500" },
  drive: { label: "Google Drive", dot: "bg-amber-500" },
  jira: { label: "Jira", dot: "bg-indigo-500" },
};

export default function Page() {
  const [task, setTask] = useState("");
  const [runId, setRunId] = useState<string | null>(null);
  const [running, setRunning] = useState(false);

  const [proposal, setProposal] = useState<string | null>(null);
  const [awaiting, setAwaiting] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  // AGENT ACTIVITY / WORKING auto-collapse once the result lands; click to re-expand.
  const [openActivity, setOpenActivity] = useState(true);
  const [openWorking, setOpenWorking] = useState(true);
  const [approved, setApproved] = useState(false);
  const [searches, setSearches] = useState<Partial<Record<Source, SearchState>>>({});
  const [tools, setTools] = useState<ToolStep[]>([]);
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
    setEditing(false);
    setDraft("");
    setOpenActivity(true);
    setOpenWorking(true);
    setApproved(false);
    setSearches({});
    setTools([]);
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
          case "tool":
            setTools((prev) => {
              const idx = prev.findIndex((t) => t.id === e.id);
              const step: ToolStep = {
                id: e.id,
                name: e.name,
                label: e.label,
                icon: e.icon,
                // `start` carries detail; `done`/`error` carry count — merge both.
                detail: e.detail ?? prev[idx]?.detail,
                status: e.status,
                count: e.count ?? prev[idx]?.count,
              };
              if (idx === -1) return [...prev, step];
              const next = prev.slice();
              next[idx] = step;
              return next;
            });
            break;
          case "result":
            setResult(e.text);
            // The loop is done — fold away the intermediate steps, leave the brief.
            setOpenActivity(false);
            setOpenWorking(false);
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
    // If the user edited the plan, send the revised text as the instruction;
    // otherwise a plain approval proceeds with the agent's own proposal.
    const revised = editing && draft.trim() && draft.trim() !== proposal?.trim() ? draft.trim() : undefined;
    setAwaiting(false);
    setEditing(false);
    setApproved(true);
    await fetch(`/api/approve/${runId}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(revised ? { note: revised } : {}),
    });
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

  const sourcesInPlay = (["confluence", "drive", "jira"] as const).filter((s) => searches[s]);

  return (
    <main className="mx-auto min-h-dvh max-w-7xl px-6 pt-14 pb-8">
      <header className="mb-7 flex items-center justify-between">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-semibold tracking-tight">Documents Correlator</h1>
            {running && approved && <LiveDot />}
          </div>
          <p className="text-base text-muted-foreground">
            One agent, finding and connecting documents across your tools.
          </p>
        </div>
        <Image
          src="/n-ix_logo.jpg"
          alt="N-iX"
          width={72}
          height={43}
          className="h-9 w-auto"
          priority
        />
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
            <div className="mb-2">
              <SectionHead title="THE PLAN" active={["Analyze", "Plan"]} />
            </div>
            {proposal ? (
              editing ? (
                <textarea
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  rows={3}
                  autoFocus
                  className="w-full resize-y rounded-md border border-border bg-white px-3 py-2 text-lg outline-none focus:border-primary"
                />
              ) : (
                <div className="text-lg leading-relaxed">
                  <Markdown>{proposal}</Markdown>
                </div>
              )
            ) : (
              <Pulse>Thinking…</Pulse>
            )}
            {awaiting && (
              <div className="mt-3 flex items-center gap-3">
                <button
                  onClick={approve}
                  className="rounded-md bg-primary px-4 py-2 font-medium text-primary-foreground"
                >
                  {editing ? "Approve revised plan" : "Approve plan"}
                </button>
                {editing ? (
                  <button
                    onClick={() => setEditing(false)}
                    className="rounded-md border border-border px-4 py-2 font-medium text-foreground"
                  >
                    Cancel
                  </button>
                ) : (
                  <button
                    onClick={() => {
                      setDraft(proposal ?? "");
                      setEditing(true);
                    }}
                    className="rounded-md border border-border px-4 py-2 font-medium text-foreground"
                  >
                    Edit plan
                  </button>
                )}
                <span className="text-sm text-muted-foreground">
                  {editing ? "Tweak the plan, then approve." : "Nothing happens until you approve."}
                </span>
              </div>
            )}
          </section>
        )}

        {/* Agent activity — every tool the agent reaches for, live, across the whole run */}
        {tools.length > 0 && (
          <details
            open={openActivity}
            onToggle={(e) => setOpenActivity(e.currentTarget.open)}
            className="group rounded-xl border border-border border-l-4 border-l-violet-500 bg-white p-4"
          >
            <summary className="flex cursor-pointer list-none items-center gap-2">
              <span className="text-muted-foreground transition-transform group-open:rotate-90">›</span>
              <div className="flex-1">
                <SectionHead title="AGENT ACTIVITY" active={["Execute"]} />
              </div>
            </summary>
            <ul className="mt-3 space-y-2 font-mono text-[15px]">
              {tools.map((t) => (
                <li key={t.id} className="flex items-center gap-2">
                  <span aria-hidden>{t.icon}</span>
                  <span className="text-foreground">{t.label}</span>
                  {t.detail && <span className="text-muted-foreground">&ldquo;{t.detail}&rdquo;</span>}
                  <span className="ml-auto tabular-nums">
                    {t.status === "start" ? (
                      <Pulse>…</Pulse>
                    ) : t.status === "error" ? (
                      <span className="text-[oklch(0.6_0.2_29)]">✕</span>
                    ) : (
                      <span className="text-emerald-600">
                        ✓{typeof t.count === "number" ? ` ${t.count}` : ""}
                      </span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        )}

        {/* Work */}
        {approved && (
          <details
            open={openWorking}
            onToggle={(e) => setOpenWorking(e.currentTarget.open)}
            className="group rounded-xl border border-border border-l-4 border-l-[var(--peach)] bg-white p-4"
          >
            <summary className="flex cursor-pointer list-none items-center gap-2">
              <span className="text-muted-foreground transition-transform group-open:rotate-90">›</span>
              <div className="flex-1">
                <SectionHead title="WORKING" active={["Execute"]} />
              </div>
            </summary>
            <div className="mt-3 space-y-3">
              {sourcesInPlay.length === 0 && <Pulse>Getting started…</Pulse>}
              {sourcesInPlay.map((src) => {
                const st = searches[src]!;
                const meta = SOURCE_META[src];
                return (
                  <div key={src}>
                    <div className="flex items-center gap-2 text-base">
                      <span className={`h-2.5 w-2.5 rounded-full ${meta.dot}`} />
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
                      <ul className="mt-1 ml-4 list-disc space-y-0.5 pl-4 text-[15px] text-muted-foreground">
                        {st.titles.map((t, idx) => (
                          <li key={idx}>{t}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                );
              })}
            </div>
          </details>
        )}

        {/* Result */}
        {result && (
          <section className="rounded-xl border border-border border-l-4 border-l-emerald-500 bg-white p-4">
            <div className="mb-2 flex items-center gap-3">
              <div className="flex-1">
                <SectionHead title="RESULT" active={["Execute"]} />
              </div>
              <button
                onClick={downloadBrief}
                className="shrink-0 rounded-md border border-border px-2.5 py-1 text-xs font-medium text-primary hover:border-primary"
              >
                ↓ Download .md
              </button>
            </div>
            <div className="text-lg leading-relaxed">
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

// "Live" indicator shown while the agent is working — a pulsating green dot
// (adapted from apex-platform-v2's execution-log live badge).
function LiveDot() {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-600">
      <span className="relative inline-flex h-2.5 w-2.5">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
        <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-500" />
      </span>
      Working…
    </span>
  );
}

// The agent's loop, made visible: every section maps to a stage of
// Analyze -> Plan -> Execute. The stage(s) a section belongs to are highlighted.
const LOOP_STEPS = ["Analyze", "Plan", "Execute"] as const;

function LoopTag({ active }: { active: Array<(typeof LOOP_STEPS)[number]> }) {
  return (
    <span className="flex items-center gap-1.5 text-[13px]">
      {LOOP_STEPS.map((step, i) => (
        <span key={step} className="flex items-center gap-1.5">
          {i > 0 && <span className="text-muted-foreground/40">→</span>}
          <span
            className={
              active.includes(step)
                ? "font-semibold text-primary"
                : "text-muted-foreground/50"
            }
          >
            {step}
          </span>
        </span>
      ))}
    </span>
  );
}

function SectionHead({
  title,
  active,
}: {
  title: string;
  active: Array<(typeof LOOP_STEPS)[number]>;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-base font-bold tracking-wide text-foreground">{title}</span>
      <LoopTag active={active} />
    </div>
  );
}
