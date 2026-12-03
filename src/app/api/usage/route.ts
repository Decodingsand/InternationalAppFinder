import { NextResponse } from "next/server";
import { readUsage, type UsageEntry } from "@/lib/usage";

type Total = { calls: number; input: number; output: number; thinking: number; cacheRead: number; cacheWrite: number; webSearches: number };

function totals(entries: UsageEntry[], key: (e: UsageEntry) => string): Record<string, Total> {
  const out: Record<string, Total> = {};
  for (const e of entries) {
    const t = (out[key(e)] ??= { calls: 0, input: 0, output: 0, thinking: 0, cacheRead: 0, cacheWrite: 0, webSearches: 0 });
    t.calls += 1;
    t.input += e.input;
    t.output += e.output;
    t.thinking += e.thinking;
    t.cacheRead += e.cacheRead;
    t.cacheWrite += e.cacheWrite;
    t.webSearches += e.webSearches;
  }
  return out;
}

/** Token totals since recording began, split three ways. Aborted calls are not in here: the API reports no usage for them. */
export async function GET() {
  const entries = await readUsage();
  return NextResponse.json({
    since: entries[0]?.at ?? null,
    calls: entries.length,
    byFeature: totals(entries, (e) => `${e.what} · ${e.model}`),
    byModel: totals(entries, (e) => e.model),
    byDay: totals(entries, (e) => e.at.slice(0, 10)),
  });
}
