import { getRun } from "@/lib/runs";
import { logger } from "@/lib/logger";

export const runtime = "nodejs";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params;
  const run = getRun(id);
  if (!run || !run.runner) return new Response("no such run", { status: 404 });

  // Optional revised plan from the user; absent for a plain approval.
  let note: string | undefined;
  try {
    const body = (await request.json()) as { note?: unknown };
    if (typeof body?.note === "string") note = body.note;
  } catch (err) {
    // empty/invalid body — treat as a plain approval
    logger.warn(`approve(${id}): could not parse request body; proceeding as a plain approval`, err);
  }

  // Fire and forget; execute-phase events stream over SSE.
  void run.runner.approve(note);

  return Response.json({ ok: true });
}
