// Apple's public App Store endpoints: chart feeds, search, lookup and customer reviews.
// Everything here is real store data. Nothing in this file estimates anything.
import { genreName, type ChartKey } from "./countries";
import { tracked } from "./calls";
import type { Review, StoreApp } from "./types";

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";

const memo = new Map<string, { at: number; value: unknown }>();

/** What a store request is for, in words, read back from its address. */
function describe(url: string): string {
  const u = new URL(url);
  const cc = (u.searchParams.get("country") ?? u.searchParams.get("cc") ?? u.pathname.split("/")[1] ?? "").toUpperCase();
  const where = cc.length === 2 ? ` (${cc})` : "";
  if (u.pathname === "/search") return `search “${u.searchParams.get("term") ?? ""}”${where}`;
  if (u.pathname === "/lookup") {
    const n = (u.searchParams.get("id") ?? "").split(",").length;
    return `look up ${n} app${n === 1 ? "" : "s"}${where}`;
  }
  const review = /customerreviews\/page=(\d+)\/id=(\d+)/.exec(u.pathname);
  if (review) return `reviews page ${review[1]} of app ${review[2]}${where}`;
  const top = /\/rss\/([a-z]+)\//.exec(u.pathname);
  if (top) return `chart ${top[1]}${where}`;
  return u.pathname;
}

async function getJson(url: string, ttlMs: number, tries = 3): Promise<unknown> {
  const hit = memo.get(url);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value;
  return tracked({ kind: "store", what: describe(url), target: new URL(url).hostname }, async (call) => {
    let lastError: unknown;
    for (let attempt = 0; attempt < tries; attempt++) {
      if (attempt > 0) call.set({ detail: `attempt ${attempt + 1} of ${tries}` });
      try {
        const res = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(20_000) });
        if (res.ok) {
          call.set({ state: "running", detail: attempt > 0 ? `attempt ${attempt + 1} of ${tries}, reading the answer` : "reading the answer" });
          const value: unknown = await res.json();
          memo.set(url, { at: Date.now(), value });
          call.set({ detail: attempt > 0 ? `took ${attempt + 1} attempts` : undefined });
          return value;
        }
        lastError = new Error(`App Store returned ${res.status} for ${new URL(url).pathname}`);
        // 4xx other than throttling will not improve on retry.
        if (res.status < 500 && res.status !== 429 && res.status !== 403) break;
      } catch (err) {
        lastError = err;
      }
      const last = attempt === tries - 1;
      call.set({ state: "sent", detail: tries === 1 ? undefined : last ? `gave up after ${tries} attempts` : `attempt ${attempt + 1} of ${tries} failed, waiting to retry` });
      await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
    }
    throw lastError instanceof Error ? lastError : new Error("App Store request failed");
  });
}

type Raw = Record<string, unknown>;
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const obj = (v: unknown): Raw => (v && typeof v === "object" ? (v as Raw) : {});
const label = (v: unknown): string => str(obj(v).label);

function toApp(raw: Raw, countryCode: string): StoreApp {
  const count = num(raw.userRatingCount);
  const shots = arr(raw.screenshotUrls).map(str).filter(Boolean);
  const ipad = arr(raw.ipadScreenshotUrls).map(str).filter(Boolean);
  const price = num(raw.price);
  return {
    id: num(raw.trackId) ?? 0,
    name: str(raw.trackName),
    developer: str(raw.artistName),
    icon: str(raw.artworkUrl100) || str(raw.artworkUrl60),
    genre: genreName(num(raw.primaryGenreId) ?? undefined, str(raw.primaryGenreName)),
    genreId: num(raw.primaryGenreId) ?? undefined,
    description: str(raw.description),
    screenshots: shots.length > 0 ? shots : ipad,
    // The store writes "free" in its own language, so a zero price is labelled here instead.
    price: price === 0 ? "Free" : str(raw.formattedPrice) || (price !== null ? String(price) : ""),
    priceAmount: price,
    currency: str(raw.currency),
    free: price === 0,
    // A count of zero means the storefront has no ratings yet, so the average is not meaningful.
    rating: count ? num(raw.averageUserRating) : null,
    ratingCount: count,
    released: str(raw.releaseDate) || undefined,
    updated: str(raw.currentVersionReleaseDate) || undefined,
    version: str(raw.version) || undefined,
    languages: arr(raw.languageCodesISO2A).map(str),
    url: str(raw.trackViewUrl),
    country: countryCode,
  };
}

export async function searchApps(term: string, countryCode: string, limit = 20): Promise<StoreApp[]> {
  const url = `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&country=${countryCode}&entity=software&limit=${limit}`;
  const data = obj(await getJson(url, 6 * 3600_000));
  return arr(data.results)
    .map((r) => toApp(obj(r), countryCode))
    .filter((a) => a.id > 0);
}

/** Looks up apps by id in one storefront. Ids missing from the result are not sold there. */
export async function lookupApps(ids: number[], countryCode: string): Promise<Map<number, StoreApp>> {
  const out = new Map<number, StoreApp>();
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100);
    const url = `https://itunes.apple.com/lookup?id=${chunk.join(",")}&country=${countryCode}&entity=software`;
    const data = obj(await getJson(url, 3600_000));
    for (const r of arr(data.results)) {
      const app = toApp(obj(r), countryCode);
      if (app.id > 0 && obj(r).wrapperType !== "artist") out.set(app.id, app);
    }
  }
  return out;
}

export interface ChartEntry {
  id: number;
  rank: number;
  name: string;
  developer: string;
  icon: string;
  genre: string;
  genreId?: number;
  summary: string;
  price: string;
}

export async function chart(countryCode: string, key: ChartKey, genreId?: number): Promise<ChartEntry[]> {
  const genre = genreId ? `/genre=${genreId}` : "";
  const url = `https://itunes.apple.com/${countryCode}/rss/${key}/limit=100${genre}/json`;
  const feed = obj(obj(await getJson(url, 3600_000)).feed);
  // A single-entry feed comes back as an object, not an array.
  const entries = Array.isArray(feed.entry) ? feed.entry : feed.entry ? [feed.entry] : [];
  return entries
    .map((e, i) => {
      const entry = obj(e);
      const images = arr(entry["im:image"]);
      const category = obj(obj(entry.category).attributes);
      const id = Number(str(obj(obj(entry.id).attributes)["im:id"]));
      const amount = Number(str(obj(obj(entry["im:price"]).attributes).amount));
      return {
        id,
        rank: i + 1,
        name: label(entry["im:name"]),
        developer: label(entry["im:artist"]),
        icon: label(images[images.length - 1]),
        genre: genreName(Number(str(category["im:id"])) || undefined, str(category.label)),
        genreId: Number(str(category["im:id"])) || undefined,
        summary: label(entry.summary),
        price: amount === 0 ? "Free" : label(entry["im:price"]),
      };
    })
    .filter((e) => Number.isFinite(e.id) && e.id > 0);
}

function toReview(raw: Raw, appId: number): Review | null {
  const stars = Number(label(raw["im:rating"]));
  const text = label(raw.content);
  if (!stars || !text) return null;
  return {
    id: `${appId}-${label(raw.id)}`,
    appId,
    stars,
    title: label(raw.title),
    text,
    date: label(raw.updated).slice(0, 10),
    version: label(raw["im:version"]) || undefined,
  };
}

async function reviewPage(appId: number, countryCode: string, page: number): Promise<Review[]> {
  // This feed intermittently answers 200 with an empty body of entries. The two URL spellings
  // are served independently, so alternate between them before believing an empty page.
  const urls = [
    `https://itunes.apple.com/${countryCode}/rss/customerreviews/page=${page}/id=${appId}/sortby=mostrecent/json`,
    `https://itunes.apple.com/rss/customerreviews/page=${page}/id=${appId}/sortby=mostrecent/json?cc=${countryCode}`,
  ];
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const feed = obj(obj(await getJson(urls[attempt % 2], 6 * 3600_000, 1)).feed);
      const entries = Array.isArray(feed.entry) ? feed.entry : feed.entry ? [feed.entry] : [];
      const reviews = entries.map((e) => toReview(obj(e), appId)).filter((r): r is Review => r !== null);
      if (reviews.length > 0) return reviews;
      memo.delete(urls[attempt % 2]);
    } catch {
      // fall through to the next spelling
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  return [];
}

/** Most recent reviews for one app in one storefront, newest first. Apple serves 50 per page, 10 pages at most. */
export async function reviews(appId: number, countryCode: string, pages = 2): Promise<Review[]> {
  const out: Review[] = [];
  const seen = new Set<string>();
  for (let page = 1; page <= Math.min(pages, 10); page++) {
    const batch = await reviewPage(appId, countryCode, page);
    if (batch.length === 0) break;
    for (const r of batch) {
      if (!seen.has(r.id)) {
        seen.add(r.id);
        out.push(r);
      }
    }
  }
  return out;
}
