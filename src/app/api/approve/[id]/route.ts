import { getRun } from "@/lib/runs";

export const runtime = "nodejs";

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params;
  const run = getRun(id);
  if (!run || !run.runner) return new Response("no such run", { status: 404 });

  // Fire and forget; execute-phase events stream over SSE.
  void run.runner.approve();

  return Response.json({ ok: true });
}
