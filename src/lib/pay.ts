// How an app charges: subscription, one-off purchases, both, or nothing.
// Apple's data feeds do not say, so this reads the in-app purchase list from the app's public
// App Store web page and has the fast model classify it by the purchase names.
// It is an inference from names, so the UI marks it as an estimate. Results are cached per app version.
import { streamText } from "./ai";
import { country } from "./countries";
import { cacheGetMany, cachePutMany } from "./db";
import { toUsd } from "./rates";
import { lookupApps } from "./store";
import type { Emit } from "./translate";
import type { PayInfo } from "./types";

interface Purchase {
  name: string;
  price: string;
}

const PAGE_TIMEOUT = 12_000;
const SIDE_BY_SIDE = 5;

/** The in-app purchases shown on the store page (Apple lists the top few). Null if the page could not be read. */
async function purchaseList(appId: number, countryCode: string, signal?: AbortSignal): Promise<Purchase[] | null> {
  try {
    const res = await fetch(`https://apps.apple.com/${countryCode}/app/id${appId}`, {
      headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15" },
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(PAGE_TIMEOUT)]) : AbortSignal.timeout(PAGE_TIMEOUT),
    });
    if (!res.ok) return null;
    const html = await res.text();
    const json = /<script type="application\/json" id="serialized-server-data">([\s\S]*?)<\/script>/.exec(html)?.[1];
    if (!json) return null;
    const data = JSON.parse(json) as { data?: { data?: { shelfMapping?: { information?: { items?: unknown[] } } } }[] };
    const rows = data.data?.[0]?.data?.shelfMapping?.information?.items;
    if (!Array.isArray(rows)) return null;
    // The purchases row is the only one whose entries are name/price pairs.
    for (const row of rows) {
      const entries = (row as { items?: { $kind?: string; leadingText?: string; trailingText?: string }[] }).items ?? [];
      const pairs = entries.filter((e) => e.$kind === "textPair" && e.leadingText && e.trailingText);
      if (pairs.length > 0) return pairs.map((e) => ({ name: e.leadingText as string, price: e.trailingText as string }));
    }
    return [];
  } catch {
    return null;
  }
}

const KINDS = ["subscription", "one-off", "both"] as const;
const PERIODS = ["week", "month", "year", "once"] as const;

async function classify(countryCode: string, description: string, list: Purchase[], signal?: AbortSignal): Promise<Pick<PayInfo, "kind" | "from" | "period">> {
  const about = description.replace(/\s+/g, " ");
  const answer = await streamText({
    what: "payment type",
    signal,
    maxTokens: 200,
    system:
      `You are given the in-app purchase list of an App Store app from ${country(countryCode).name}: names as written, with prices in the local currency. Decide how the app charges.\n` +
      `"subscription" = recurring plans (monthly, yearly, weekly, membership, a premium plan or pass that renews). ` +
      `"one-off" = things bought once (coins, gems, packs, unlocks, lifetime access, remove ads). "both" = the list has each kind. ` +
      `If the names alone do not settle it, use the description; if it is still unclear, answer "unknown".\n` +
      `Reply with one line of JSON and nothing else:\n` +
      `{"kind": "subscription" | "one-off" | "both" | "unknown", "from": <the lowest price among the recurring plans, as a plain number in the local currency; if there are none, the lowest one-off price>, "period": "week" | "month" | "year" | "once"}\n` +
      `"period" is the billing period of the item whose price you gave.`,
    user: JSON.stringify({ purchases: list, description: about.length > 1400 ? `${about.slice(0, 700)} … ${about.slice(-700)}` : about }),
    onText: () => {},
  });
  try {
    const o = JSON.parse(/\{[\s\S]*\}/.exec(answer)?.[0] ?? "") as { kind?: unknown; from?: unknown; period?: unknown };
    const kind = KINDS.find((k) => k === o.kind) ?? "unknown";
    const from = typeof o.from === "number" && o.from > 0 ? o.from : null;
    const period = PERIODS.find((p) => p === o.period) ?? null;
    return { kind, from: kind === "unknown" ? null : from, period: kind === "unknown" ? null : period };
  } catch {
    return { kind: "unknown", from: null, period: null };
  }
}

/** Emits `{ id, pay }` for each app as soon as it is known. Apps whose page cannot be read get no event. */
export async function payModels(countryCode: string, ids: number[], emit: Emit, signal?: AbortSignal): Promise<void> {
  const apps = await lookupApps(ids, countryCode);
  const key = (id: number) => `${countryCode}:${id}:${apps.get(id)?.version ?? ""}`;
  const have = await cacheGetMany<PayInfo>("pay", ids.map(key));
  const todo: number[] = [];
  for (const id of ids) {
    if (key(id) in have) emit({ id, pay: have[key(id)] });
    else if (apps.has(id)) todo.push(id);
  }
  const fresh: Record<string, PayInfo> = {};
  let failure: unknown = null;
  const worker = async () => {
    for (let id = todo.shift(); id !== undefined; id = todo.shift()) {
      if (signal?.aborted) return;
      const app = apps.get(id)!;
      const list = await purchaseList(id, countryCode, signal);
      if (list === null) continue;
      let pay: PayInfo;
      if (list.length === 0) {
        pay = { kind: "none", from: null, period: null, fromUsd: null, count: 0 };
      } else {
        try {
          const read = await classify(countryCode, app.description, list, signal);
          pay = { ...read, fromUsd: read.from === null ? null : await toUsd(read.from, app.currency), count: list.length };
        } catch (err) {
          failure ??= err;
          return;
        }
      }
      fresh[key(id)] = pay;
      emit({ id, pay });
    }
  };
  try {
    await Promise.all(Array.from({ length: SIDE_BY_SIDE }, worker));
    if (failure && !signal?.aborted) throw failure;
  } finally {
    if (Object.keys(fresh).length > 0) await cachePutMany("pay", fresh);
  }
}
