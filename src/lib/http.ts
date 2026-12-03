import { NextResponse } from "next/server";
import { AiError } from "./ai";

export function fail(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

/** Turns a thrown error into a response the UI can show as-is. */
export function failure(err: unknown) {
  if (err instanceof AiError) return fail(err.message, 502);
  console.error(err);
  return fail(err instanceof Error ? err.message : "Something went wrong", 500);
}
