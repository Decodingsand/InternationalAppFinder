// How many people an app has reached. Apple publishes no download counts, so this works from
// what developers say themselves: many listings state a total ("5 million downloads").
// 1. The fast model pulls that figure out of the listing, and it only counts if the quoted words
//    really are in the listing.
// 2. Apps that state a total give a downloads-per-rating ratio. Apps that state nothing get a range
//    from their own rating count and the ratios seen in the same country and category.
// A stated total usually covers every platform and country the developer counts, so it is a ceiling
// for one storefront. The UI marks stated figures as "Developer says" and worked-out ones as estimates.
import { streamText } from "./ai";
import { country } from "./countries";
import { cacheGetMany, cachePutMany, cacheAll } from "./db";
import { lookupApps } from "./store";
import type { Emit } from "./translate";
import type { Reach } from "./types";

/** What one listing says about itself, kept with the numbers needed to calibrate against it. */
interface Claim {
  claimed: number | null;
  unit: "downloads" | "users" | null;
  quote: string;
  /** the figure counts people everywhere, not just this country, so it cannot calibrate a local estimate */
  worldwide: boolean;
  ratings: number | null;
  genreId: number | null;
}

// Words that mark a figure as worldwide, and words that mark it as something other than a running total.
const WORLDWIDE = /世界|全球|グローバル|global|world|전 ?세계|글로벌|weltweit|mondial|mundial|mondo|wereldwijd|[0-9０-９]+ ?(カ国|ヵ国|ケ国|か国|개국|countries|pays|países|länder|paesi)/i;
const NOT_A_TOTAL = /毎月|月間|毎日|1日|monthly|per month|a month|daily|매월|월간|每月|アンケート|調査|対象|survey|설문/i;

const BATCH = 8;
const MIN_SAMPLES = 3;
const squash = (s: string) => s.replace(/\s+/g, "");

// A stated total must name what it counts. The model sometimes offers a number that counts something
// else (shops, songs), so its quote has to contain one of these words for people or downloads.
const COUNTS_PEOPLE =
  /download|install|\buser|member|customer|subscriber|player|account|people|ダウンロード|DL|ユーザ|利用者|会員|登録者|万人|億人|다운로드|사용자|이용자|가입자|회원|만 ?명|下载|下載|用户|用戶|会员|會員|nutzer|kund|mitglied|utilisateur|téléchargement|abonné|membre|usuario|descarga|usuário|utent|scaricat|iscritt|gebruiker|användare|nedladdning|użytkownik|pobra|kullanıcı|indirme|pengguna|unduh|ผู้ใช้|ดาวน์โหลด|người dùng|lượt tải/i;

/** Only the sentences that hold a number: a stated total is always one of them. */
function numberLines(description: string): string {
  return description
    .split(/\n|。|．|(?<=[.!?])\s/)
    .map((l) => l.trim())
    .filter((l) => /[0-9０-９]/.test(l))
    .join("\n")
    .slice(0, 1500);
}

function percentile(sorted: number[], p: number): number {
  const at = (sorted.length - 1) * p;
  const lo = Math.floor(at);
  const hi = Math.ceil(at);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (at - lo);
}

/** Downloads-per-rating ratios from every app that states a total, narrowest matching group first. */
function ratioRange(all: Record<string, Claim>, countryCode: string, genreId: number | null): Pick<Reach, "basis" | "scope"> & { low: number; high: number } | null {
  const ratios = (keep: (key: string, c: Claim) => boolean) =>
    Object.entries(all)
      .filter(([key, c]) => c.claimed && !c.worldwide && c.ratings && c.ratings >= 100 && keep(key, c))
      .map(([, c]) => (c.claimed as number) / (c.ratings as number))
      .filter((r) => r >= 2 && r <= 2000)
      .sort((a, b) => a - b);
  const here = (key: string) => key.startsWith(`${countryCode}:`);
  const groups: [Reach["scope"], number[]][] = [
    ["category", ratios((key, c) => here(key) && genreId !== null && c.genreId === genreId)],
    ["country", ratios((key) => here(key))],
    ["all", ratios(() => true)],
  ];
  for (const [scope, list] of groups) {
    // A category needs enough apps to give a middle half; otherwise the wider country group is the steadier guide.
    if (list.length < (scope === "category" ? 6 : MIN_SAMPLES)) continue;
    // With few samples the whole spread is shown; with more, the middle half.
    const wide = list.length < 6;
    return { scope, basis: list.length, low: percentile(list, wide ? 0 : 0.25), high: percentile(list, wide ? 1 : 0.75) };
  }
  return null;
}

/** Emits `{ id, reach }` per app: the developer's stated total where there is one, otherwise an estimated range, otherwise nothing known. */
export async function reachFor(countryCode: string, ids: number[], emit: Emit, signal?: AbortSignal): Promise<void> {
  const apps = await lookupApps(ids, countryCode);
  const key = (id: number) => `${countryCode}:${id}:${apps.get(id)?.version ?? ""}`;
  const have = await cacheGetMany<Claim>("claims-3", ids.map(key));
  const fresh: Record<string, Claim> = {};
  const blank = (id: number): Claim => ({ claimed: null, unit: null, quote: "", worldwide: false, ratings: apps.get(id)?.ratingCount ?? null, genreId: apps.get(id)?.genreId ?? null });

  const ask: { id: number; lines: string }[] = [];
  for (const id of ids) {
    const app = apps.get(id);
    if (!app || key(id) in have) continue;
    const lines = numberLines(app.description);
    if (lines) ask.push({ id, lines });
    else fresh[key(id)] = blank(id); // no numbers in the listing, so nothing to read
  }

  const batches: (typeof ask)[] = [];
  for (let i = 0; i < ask.length; i += BATCH) batches.push(ask.slice(i, i + BATCH));
  let failure: unknown = null;
  try {
    const results = await Promise.allSettled(
      batches.map(async (batch) => {
        const answer = await streamText({
          what: "downloads: read stated totals",
          signal,
          maxTokens: 1200,
          system:
            `Each item is the number-bearing lines from an App Store listing in ${country(countryCode).name}. For each app, find a figure the listing itself states for its total downloads, installs, users, members or accounts. ` +
            `It must be a running total of people or downloads. Ignore monthly or daily figures, survey sample sizes, and numbers about anything else: items, songs, shops, reviews, ratings, rankings, prices, years, version numbers. Only a figure the text explicitly states; never estimate.\n` +
            `Write exactly one line of JSON per app and nothing else:\n` +
            `{"id": <id>, "claimed": <the figure as a plain whole number, e.g. 5000000; 0 if the listing states none>, "unit": "downloads" | "users", "where": "local" | "worldwide" | "unclear", "quote": "<the exact words from the listing that state it, copied character for character, at most 60 characters; empty if none>"}\n` +
            `"where": "local" if the figure is for ${country(countryCode).name} only (for example a domestic service); "worldwide" if it counts people in many countries or the app is an international one; "unclear" if you cannot tell.`,
          user: JSON.stringify(batch),
          onText: () => {},
        });
        for (const raw of answer.split("\n")) {
          const line = raw.trim();
          if (!line.startsWith("{")) continue;
          try {
            const o = JSON.parse(line) as { id?: unknown; claimed?: unknown; unit?: unknown; where?: unknown; quote?: unknown };
            const id = Number(o.id);
            const app = apps.get(id);
            if (!app || !batch.some((b) => b.id === id)) continue;
            const quote = typeof o.quote === "string" ? o.quote.trim() : "";
            const claimed = typeof o.claimed === "number" ? Math.round(o.claimed) : 0;
            // The figure only counts if its quote really is in the listing.
            const real = claimed >= 1000 && COUNTS_PEOPLE.test(quote) && !NOT_A_TOTAL.test(quote) && squash(app.description).includes(squash(quote));
            // Only a figure the model called local, with no worldwide wording, may calibrate local estimates.
            const worldwide = o.where !== "local" || WORLDWIDE.test(quote);
            fresh[key(id)] = real ? { ...blank(id), claimed, unit: o.unit === "users" ? "users" : "downloads", quote, worldwide } : blank(id);
          } catch {
            // a malformed line leaves that app unread; it is asked for again next time
          }
        }
      }),
    );
    failure = results.find((r) => r.status === "rejected")?.reason ?? null;
  } finally {
    if (Object.keys(fresh).length > 0) await cachePutMany("claims-3", fresh);
  }

  const all = await cacheAll<Claim>("claims-3");
  for (const id of ids) {
    const claim = have[key(id)] ?? fresh[key(id)];
    const app = apps.get(id);
    if (!claim || !app) continue;
    let reach: Reach;
    if (claim.claimed) {
      reach = { claimed: claim.claimed, unit: claim.unit, quote: claim.quote, worldwide: claim.worldwide, low: null, high: null, basis: 0, scope: null };
    } else {
      const range = app.ratingCount && app.ratingCount >= 50 ? ratioRange(all, countryCode, app.genreId ?? null) : null;
      reach = range
        ? { claimed: null, unit: null, quote: "", worldwide: false, low: Math.round(app.ratingCount! * range.low), high: Math.round(app.ratingCount! * range.high), basis: range.basis, scope: range.scope }
        : { claimed: null, unit: null, quote: "", worldwide: false, low: null, high: null, basis: 0, scope: null };
    }
    emit({ id, reach });
  }
  if (failure && !signal?.aborted) throw failure;
}
