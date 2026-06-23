// src/web/server.ts
import "dotenv/config";
import * as fs from "node:fs";
import * as path from "node:path";
import { Agent } from "../agent.js";
import { Runner, type RunnerEvent } from "../runner.js";
import { loadPrompt } from "../prompts.js";

// Bun is the runtime; declare the minimal surface we use so `tsc` (Node types
// only) typechecks without pulling in bun-types.
declare const Bun: {
  serve(opts: { port: number; fetch(req: Request): Response | Promise<Response> }): unknown;
  file(p: string): Blob;
};

const PORT = Number(process.env.WEB_PORT ?? 4321);
const PUBLIC = path.join(import.meta.dirname, "public");

interface Run {
  runner: Runner;
  clients: Set<ReadableStreamDefaultController>;
  buffer: RunnerEvent[];
}
const runs = new Map<string, Run>();

function preflight(): string[] {
  const errs: string[] = [];
  if (!process.env.ANTHROPIC_API_KEY) errs.push("ANTHROPIC_API_KEY not set");
  if (!process.env.MODEL) errs.push("MODEL not set");
  if (process.env.CANNED !== "1") {
    if (!process.env.CONFLUENCE_URL) errs.push("CONFLUENCE_URL not set (or run with CANNED=1)");
    const tokenPath = process.env.GOOGLE_TOKEN_PATH ||
      path.join(process.env.HOME ?? "", ".config/mcp-google-sheets/token.json");
    if (!fs.existsSync(tokenPath)) errs.push(`Google token file missing: ${tokenPath}`);
  }
  return errs;
}

function send(run: Run, e: RunnerEvent) {
  run.buffer.push(e);
  const data = new TextEncoder().encode(`data: ${JSON.stringify(e)}\n\n`);
  for (const c of run.clients) {
    try {
      c.enqueue(data);
    } catch {
      // Controller already closed (client disconnected) — drop it so it can't
      // throw again and block delivery to the remaining clients.
      run.clients.delete(c);
    }
  }
}

function newAgent(onEvent: (e: { type: string; name?: string; status?: string; summary?: string }) => void): Agent {
  return new Agent({
    apiKey: process.env.ANTHROPIC_API_KEY!,
    model: process.env.MODEL!,
    systemPromptOverride: loadPrompt("system"),
    onEvent: (ev) => { if (ev.type === "tool") onEvent(ev); },
  });
}

Bun.serve({
  port: PORT,
  async fetch(req) {
    const url = new URL(req.url);

    if (url.pathname === "/") return new Response(Bun.file(path.join(PUBLIC, "index.html")), { headers: { "Content-Type": "text/html" } });
    if (url.pathname === "/app.js") return new Response(Bun.file(path.join(PUBLIC, "app.js")), { headers: { "Content-Type": "text/javascript" } });
    if (url.pathname === "/app.css") return new Response(Bun.file(path.join(PUBLIC, "app.css")), { headers: { "Content-Type": "text/css" } });

    if (url.pathname === "/preflight") {
      return Response.json({ errors: preflight(), canned: process.env.CANNED === "1" });
    }

    if (url.pathname === "/run" && req.method === "POST") {
      const { task } = (await req.json()) as { task: string };
      const id = crypto.randomUUID();
      const run: Run = { runner: null as unknown as Runner, clients: new Set(), buffer: [] };
      const agent = newAgent((tool) => send(run, { type: "tool", name: tool.name!, status: tool.status!, summary: tool.summary! }));
      run.runner = new Runner(agent, (e) => send(run, e));
      runs.set(id, run);
      run.runner.start(task); // fire and forget; events stream over SSE
      return Response.json({ id });
    }

    if (url.pathname.startsWith("/approve/") && req.method === "POST") {
      const id = url.pathname.split("/")[2];
      const run = runs.get(id);
      if (!run) return new Response("no such run", { status: 404 });
      run.runner.approve();
      return Response.json({ ok: true });
    }

    const ev = url.pathname.match(/^\/events\/(.+)$/);
    if (ev) {
      const run = runs.get(ev[1]);
      if (!run) return new Response("no such run", { status: 404 });
      let ctrl: ReadableStreamDefaultController;
      const stream = new ReadableStream({
        start(controller) {
          ctrl = controller;
          run.clients.add(controller);
          for (const e of run.buffer) controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(e)}\n\n`));
        },
        cancel() {
          run.clients.delete(ctrl);
        },
      });
      return new Response(stream, {
        headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" },
      });
    }

    return new Response("not found", { status: 404 });
  },
});

console.log(`Doc Correlator on http://localhost:${PORT}  (CANNED=${process.env.CANNED ?? "0"})`);
for (const e of preflight()) console.warn("PREFLIGHT:", e);
