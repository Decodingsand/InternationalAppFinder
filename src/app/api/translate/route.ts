import { AiError } from "@/lib/ai";
import { HOME, isCountry } from "@/lib/countries";
import { fail } from "@/lib/http";
import { payModels } from "@/lib/pay";
import { reachFor } from "@/lib/reach";
import { translateFeed, translateListing, translateScreens, type Emit } from "@/lib/translate";

interface Body {
  kind?: unknown;
  country?: unknown;
  id?: unknown;
  items?: unknown;
}

/**
 * Replies with one JSON event per line, sent as each is ready, so the page fills in piece by piece.
 * A failure arrives as a final `{ error }` event, because the status line has already gone out by then.
 */
function events(signal: AbortSignal, run: (emit: Emit) => Promise<unknown>): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true;
      const emit: Emit = (event) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        } catch {
          open = false; // the reader has gone
        }
      };
      try {
        await run(emit);
      } catch (err) {
        if (!signal.aborted) {
          if (!(err instanceof AiError)) console.error(err);
          emit({ error: err instanceof Error ? err.message : "Translation failed" });
        }
      } finally {
        open = false;
        try {
          controller.close();
        } catch {
          // already closed by the reader
        }
      }
    },
  });
  return new Response(stream, {
    headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no" },
  });
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as Body;
  const code = body.country;
  if (!isCountry(code) && code !== HOME) return fail("Unknown country");
  if (body.kind !== "pay" && body.kind !== "reach" && code === HOME) return fail("Nothing to translate for the US store");
  const signal = request.signal;
  if (body.kind === "feed") {
    const items = (Array.isArray(body.items) ? body.items : [])
      .map((i) => i as { id?: unknown; name?: unknown; summary?: unknown })
      .filter((i) => typeof i.id === "number" && typeof i.name === "string")
      .slice(0, 40)
      .map((i) => ({ id: i.id as number, name: i.name as string, summary: typeof i.summary === "string" ? i.summary : "" }));
    return events(signal, (emit) => translateFeed(code, items, emit, signal));
  }
  if (body.kind === "pay" || body.kind === "reach") {
    const ids = (Array.isArray(body.items) ? body.items : []).filter((i): i is number => typeof i === "number").slice(0, 40);
    const run = body.kind === "pay" ? payModels : reachFor;
    return events(signal, (emit) => run(code, ids, emit, signal));
  }
  const id = body.id;
  if (typeof id !== "number") return fail("Missing app id");
  if (body.kind === "listing" || body.kind === "screens") {
    const run = body.kind === "listing" ? translateListing : translateScreens;
    return events(signal, async (emit) => {
      if (!(await run(code, id, emit, signal))) emit({ error: "App not found in this store" });
    });
  }
  return fail("Unknown translation kind");
}
