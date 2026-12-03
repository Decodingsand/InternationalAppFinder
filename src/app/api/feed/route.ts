import { NextResponse } from "next/server";
import { GENRES, HOME, isChart, isCountry } from "@/lib/countries";
import { recordRatings } from "@/lib/db";
import { fail, failure } from "@/lib/http";
import { withUsd } from "@/lib/rates";
import { chart, lookupApps } from "@/lib/store";
import type { FeedApp } from "@/lib/types";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const countryCode = params.get("country");
  const key = params.get("chart");
  const genreId = Number(params.get("genre")) || undefined;
  if (!isCountry(countryCode) || !isChart(key)) return fail("Unknown country or chart");
  if (genreId && !GENRES.some((g) => g.id === genreId)) return fail("Unknown category");

  try {
    const entries = await chart(countryCode, key, genreId);
    const ids = entries.map((e) => e.id);
    // The US lookups are extra context. If they fail, the feed still loads and shows "unknown".
    const [local, home, homeChart] = await Promise.all([
      lookupApps(ids, countryCode).catch(() => null),
      lookupApps(ids, HOME).catch(() => null),
      chart(HOME, key, genreId).catch(() => null),
    ]);
    if (local) await withUsd([...local.values()]);
    const apps: FeedApp[] = entries.map((e) => {
      const detail = local?.get(e.id);
      return {
        ...e,
        // The feed carries whole descriptions; the list only needs enough to translate a one-liner from.
        summary: e.summary.slice(0, 400),
        price: detail?.price || e.price,
        priceUsd: detail?.priceUsd ?? null,
        priceAmount: detail?.priceAmount ?? null,
        rating: detail?.rating ?? null,
        ratingCount: detail?.ratingCount ?? null,
        inUsStore: home ? home.has(e.id) : null,
        usRank: homeChart?.find((h) => h.id === e.id)?.rank ?? null,
        hasEnglish: detail && detail.languages.length > 0 ? detail.languages.includes("EN") : null,
      };
    });
    if (local) void recordRatings(countryCode, [...local.values()]);
    return NextResponse.json({ apps });
  } catch (err) {
    return failure(err);
  }
}
