import { NextResponse } from "next/server";
import { HOME, isCountry } from "@/lib/countries";
import { ratingHistory, recordRatings } from "@/lib/db";
import { fail, failure } from "@/lib/http";
import { withUsd } from "@/lib/rates";
import { lookupApps } from "@/lib/store";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const countryCode = params.get("country");
  const id = Number(params.get("id"));
  if (!isCountry(countryCode) && countryCode !== HOME) return fail("Unknown country");
  if (!Number.isInteger(id) || id <= 0) return fail("Missing app id");
  try {
    const code = countryCode as string;
    const [local, home] = await Promise.all([
      lookupApps([id], code),
      code === HOME ? null : lookupApps([id], HOME).catch(() => null),
    ]);
    const app = local.get(id);
    if (!app) return fail("App not found in this store", 404);
    await Promise.all([recordRatings(code, [app]), withUsd([app])]);
    const us = home?.get(id);
    return NextResponse.json({
      app,
      history: await ratingHistory(code, id),
      // null = the US store could not be checked
      us: code === HOME || home === null ? null : us ? { ratingCount: us.ratingCount, rating: us.rating } : false,
    });
  } catch (err) {
    return failure(err);
  }
}
