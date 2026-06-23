import { getRun, type IndexedEvent, type Subscriber } from "@/lib/runs";

export const runtime = "nodejs";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params;
  const run = getRun(id);
  if (!run) return new Response("no such run", { status: 404 });

  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    start(controller) {
      let closed = false;
      const write = (e: IndexedEvent) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(e)}\n\n`));
        } catch {
          closed = true;
        }
      };

      // Replay the full ordered log so a (re)connecting client can dedup by `i`.
      for (const e of run.events) write(e);

      // Subscribe for live events.
      const sub: Subscriber = (e) => write(e);
      run.subscribers.add(sub);

      request.signal.addEventListener("abort", () => {
        closed = true;
        run.subscribers.delete(sub);
        try {
          controller.close();
        } catch {
          // already closed
        }
      });
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
}
