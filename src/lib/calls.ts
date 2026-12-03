// A live record of every outside call a study step makes (model, App Store, exchange rates),
// so the study page can show what is in flight and for how long.
// The step being worked on is carried in async context: code deep in the AI or store layer
// reports its calls without being handed the study. Outside a study step, tracking does nothing.
import { AsyncLocalStorage } from "node:async_hooks";
import type { Call, Step } from "./types";

// Kept on globalThis so a hot reload in development does not split one study across two contexts.
const globals = globalThis as { __finderCallContext?: AsyncLocalStorage<Step> };
const context = (globals.__finderCallContext ??= new AsyncLocalStorage<Step>());

let counter = 0;

/** Runs one study step so that every call made inside it is listed on `step.calls`. */
export function withCalls<T>(step: Step, fn: () => Promise<T>): Promise<T> {
  return context.run(step, fn);
}

export interface CallHandle {
  /** Changes what the page shows for this call. No disk or network work happens here. */
  set(patch: Partial<Pick<Call, "state" | "detail" | "target" | "chars" | "tokensIn" | "tokensOut" | "estimated">>): void;
}

const nothing: CallHandle = { set() {} };

/**
 * Wraps one outside call. It shows as sent at once, as done when `fn` returns and as failed when it throws.
 * `fn` gets a handle to report progress in between (queued, running, text received so far).
 */
export async function tracked<T>(info: Pick<Call, "kind" | "what" | "target">, fn: (call: CallHandle) => Promise<T>): Promise<T> {
  const step = context.getStore();
  if (!step) return fn(nothing);
  const call: Call = { id: `${Date.now().toString(36)}-${++counter}`, ...info, state: "sent", startedAt: new Date().toISOString() };
  (step.calls ??= []).push(call);
  try {
    const out = await fn({ set: (patch) => void Object.assign(call, patch) });
    call.state = "done";
    return out;
  } catch (err) {
    call.state = "error";
    call.error = (err instanceof Error ? err.message : String(err)).slice(0, 300);
    throw err;
  } finally {
    call.endedAt = new Date().toISOString();
  }
}

/** Calls still marked in flight after their step stopped can never finish. Says so instead of leaving them ticking. */
export function closeLostCalls(step: Step, why: string): void {
  for (const call of step.calls ?? []) {
    if (call.state === "done" || call.state === "error") continue;
    call.state = "error";
    call.error = why;
    call.endedAt ??= new Date().toISOString();
  }
}
