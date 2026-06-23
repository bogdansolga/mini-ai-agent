import "dotenv/config";
import { Agent } from "@/lib/agent";
import { loadPrompt } from "@/lib/prompts";
import { Runner } from "@/lib/runner";
import { createRun, emit } from "@/lib/runs";

export const runtime = "nodejs";

// Friendly label + icon for each tool the agent can call, used by the
// live "Agent activity" trace in the UI.
const TOOL_META: Record<string, { label: string; icon: string }> = {
  memory_read: { label: "memory_read", icon: "🧠" },
  memory_write: { label: "memory_write", icon: "🧠" },
  memory_search: { label: "memory_search", icon: "🧠" },
  confluence_search: { label: "confluence_search", icon: "📘" },
  gdrive_search: { label: "gdrive_search", icon: "📁" },
  jira_search: { label: "jira_search", icon: "🎫" },
  read_file: { label: "read_file", icon: "📄" },
  write_file: { label: "write_file", icon: "✍️" },
  search_files: { label: "search_files", icon: "🔎" },
};

export async function POST(request: Request): Promise<Response> {
  const { task } = (await request.json()) as { task: string };

  const run = createRun();

  const agent = new Agent({
    apiKey: process.env.ANTHROPIC_API_KEY!,
    model: process.env.MODEL!,
    systemPromptOverride: loadPrompt("system"),
    // Map the agent's raw tool events into friendly per-system "search" events.
    onEvent: (ev) => {
      if (ev.type !== "tool") return;

      // Trace EVERY tool call for the live "Agent activity" panel, so the
      // audience sees the agent actually reaching for tools across the run.
      const meta = TOOL_META[ev.name] ?? { label: ev.name, icon: "🔧" };
      if (ev.status === "start") {
        let detail: string | undefined;
        try {
          const input = JSON.parse(ev.summary ?? "{}") as Record<string, unknown>;
          const raw = input.query ?? input.path ?? input.pattern ?? input.key;
          detail = typeof raw === "string" ? raw : undefined;
        } catch {
          // non-JSON summary — leave detail undefined
        }
        emit(run, { type: "tool", id: ev.id, name: ev.name, label: meta.label, icon: meta.icon, detail, status: "start" });
      } else if (ev.status === "ok") {
        let count: number | undefined;
        try {
          const r = JSON.parse(ev.result ?? "{}") as { hits?: unknown[] };
          if (Array.isArray(r.hits)) count = r.hits.length;
        } catch {
          // non-JSON result — no count
        }
        emit(run, { type: "tool", id: ev.id, name: ev.name, label: meta.label, icon: meta.icon, status: "done", count });
      } else {
        emit(run, { type: "tool", id: ev.id, name: ev.name, label: meta.label, icon: meta.icon, status: "error" });
      }

      const source =
        ev.name === "confluence_search"
          ? "confluence"
          : ev.name === "gdrive_search"
            ? "drive"
            : ev.name === "jira_search"
              ? "jira"
              : null;
      if (!source) return;

      if (ev.status === "start") {
        emit(run, { type: "search", source, status: "start" });
        return;
      }
      if (ev.status === "ok") {
        try {
          const r = JSON.parse(ev.result ?? "{}") as {
            ok?: boolean;
            hits?: Array<{ title: string }>;
            message?: string;
          };
          if (r.ok === false) {
            emit(run, { type: "search", source, status: "error", message: r.message });
          } else {
            emit(run, {
              type: "search",
              source,
              status: "done",
              count: r.hits?.length ?? 0,
              titles: (r.hits ?? []).slice(0, 5).map((h) => h.title),
            });
          }
        } catch {
          emit(run, { type: "search", source, status: "done", count: 0, titles: [] });
        }
        return;
      }
      if (ev.status === "error") {
        emit(run, { type: "search", source, status: "error", message: ev.summary });
      }
    },
  });

  run.runner = new Runner(agent, (e) => emit(run, e));

  // Fire and forget; events stream to clients over SSE via the registry.
  void run.runner.start(task);

  return Response.json({ id: run.id });
}
