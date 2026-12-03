import { NextResponse } from "next/server";
import { isCountry } from "@/lib/countries";
import { listStudies, saveStudy } from "@/lib/db";
import { fail, failure } from "@/lib/http";
import { newStudy, run } from "@/lib/pipeline";

export async function GET() {
  try {
    return NextResponse.json({ studies: await listStudies() });
  } catch (err) {
    return failure(err);
  }
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { country?: unknown; text?: unknown; seedAppId?: unknown };
  if (!isCountry(body.country)) return fail("Pick a country");
  const text = typeof body.text === "string" ? body.text.trim().slice(0, 500) : "";
  const seedAppId = typeof body.seedAppId === "number" && body.seedAppId > 0 ? body.seedAppId : undefined;
  if (!text && !seedAppId) return fail("Describe a need, or start from an app");
  try {
    const study = newStudy({ country: body.country, text, seedAppId });
    await saveStudy(study);
    void run(study);
    return NextResponse.json({ id: study.id });
  } catch (err) {
    return failure(err);
  }
}
