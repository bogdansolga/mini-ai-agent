import "dotenv/config";
import { Agent } from "@/lib/agent";
import { loadPrompt } from "@/lib/prompts";
import { Runner } from "@/lib/runner";
import { createRun, emit } from "@/lib/runs";

export const runtime = "nodejs";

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
      const source =
        ev.name === "confluence_search"
          ? "confluence"
          : ev.name === "gdrive_search"
            ? "drive"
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
