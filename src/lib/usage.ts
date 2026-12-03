// A running record of what every Claude call cost in tokens, so spend can be traced to a feature.
// One JSON line per call in data/usage.jsonl. Tokens only: dollar prices are not stored here.
import { appendFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";

const FILE = path.join(process.cwd(), "data", "usage.jsonl");

export interface UsageEntry {
  at: string;
  /** which feature made the call, e.g. "study: review miner" */
  what: string;
  model: string;
  input: number;
  output: number;
  /** part of `output` spent on thinking, when the API reports it */
  thinking: number;
  cacheRead: number;
  cacheWrite: number;
  webSearches: number;
  /** true when the provider reported no token counts and these were worked out from text length */
  estimated?: boolean;
}

interface ApiUsage {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  output_tokens_details?: { thinking_tokens?: number | null } | null;
  server_tool_use?: { web_search_requests?: number | null } | null;
}

/** Never throws: losing a usage line must not fail the call it describes. */
export function recordUsage(what: string, model: string, usage: unknown, estimated = false): void {
  const u = (usage ?? {}) as ApiUsage;
  const entry: UsageEntry = {
    at: new Date().toISOString(),
    what,
    model,
    input: u.input_tokens ?? 0,
    output: u.output_tokens ?? 0,
    thinking: u.output_tokens_details?.thinking_tokens ?? 0,
    cacheRead: u.cache_read_input_tokens ?? 0,
    cacheWrite: u.cache_creation_input_tokens ?? 0,
    webSearches: u.server_tool_use?.web_search_requests ?? 0,
    ...(estimated ? { estimated: true } : {}),
  };
  void mkdir(path.dirname(FILE), { recursive: true })
    .then(() => appendFile(FILE, `${JSON.stringify(entry)}\n`))
    .catch((err) => console.error("usage log", err));
}

export async function readUsage(): Promise<UsageEntry[]> {
  const text = await readFile(FILE, "utf8").catch(() => "");
  return text
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as UsageEntry);
}
