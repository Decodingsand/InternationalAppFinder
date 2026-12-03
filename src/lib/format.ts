import type { PayInfo, Reach } from "./types";

export function compact(n: number | null | undefined): string {
  if (n === null || n === undefined) return "unknown";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M`;
  if (n >= 10_000) return `${Math.round(n / 1000)}K`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K`;
  return String(n);
}

export function full(n: number | null | undefined): string {
  return n === null || n === undefined ? "unknown" : n.toLocaleString("en-US");
}

export function stars(n: number | null | undefined): string {
  return n === null || n === undefined ? "unknown" : n.toFixed(1);
}

export function usd(n: number): string {
  return n.toLocaleString("en-US", { style: "currency", currency: "USD" });
}

const PER = { week: "wk", month: "mo", year: "yr" } as const;

/** Short label for how an app charges. `free` = the download itself costs nothing. */
export function payLabel(pay: PayInfo, free: boolean): string {
  const recurring = pay.fromUsd !== null && pay.period !== null && pay.period !== "once" ? ` ${usd(pay.fromUsd)}/${PER[pay.period]}` : "";
  switch (pay.kind) {
    case "subscription":
      return `Subscription${recurring}`;
    case "both":
      return recurring ? `Subs${recurring} + one-off` : "Subscription + one-off";
    case "one-off":
      return pay.fromUsd !== null ? `One-off from ${usd(pay.fromUsd)}` : "One-off purchases";
    case "none":
      return free ? "No in-app purchases" : "Pay once";
    default:
      return "In-app purchases";
  }
}

/** Short text for a row: a stated total, an estimated range, or nothing. */
export function reachLabel(reach: Reach): string {
  if (reach.claimed) return `${compact(reach.claimed)}+ ${reach.worldwide ? "worldwide" : reach.unit === "users" ? "users" : "downloads"}`;
  if (reach.low !== null && reach.high !== null) return `≈ ${compact(reach.low)}–${compact(reach.high)}`;
  return "";
}

export function reachNote(reach: Reach): string {
  if (reach.claimed) {
    const span = reach.worldwide ? "A worldwide figure, so this country is only part of it." : "Usually counts every platform, not just iPhone.";
    return `The developer’s own figure for ${reach.unit === "users" ? "users" : "downloads"}, from the listing: “${reach.quote}”. ${span}`;
  }
  if (reach.low !== null) {
    const where = reach.scope === "category" ? "this country and category" : reach.scope === "country" ? "this country" : "all countries seen so far";
    return `Estimated downloads: this app’s ratings × the downloads-per-rating seen in ${reach.basis} apps from ${where} that state a local total. A rough range, all platforms.`;
  }
  return "Too few apps here state their totals to estimate from.";
}

export function percent(share: number | null): string {
  return share === null ? "no results" : `${Math.round(share * 100)}%`;
}

export function day(iso: string | undefined): string {
  if (!iso) return "unknown";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
}

export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
  return body as T;
}

/** POSTs and reads a line-per-event reply as it arrives. An `error` event ends the stream by throwing. */
export async function streamPost(url: string, body: unknown, onEvent: (event: Record<string, unknown>) => void, signal?: AbortSignal): Promise<void> {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal });
  if (!res.ok || !res.body) {
    const failed = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(failed.error || `Request failed (${res.status})`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let end: number;
    while ((end = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, end).trim();
      buffer = buffer.slice(end + 1);
      if (!line) continue;
      const event = JSON.parse(line) as Record<string, unknown>;
      if (typeof event.error === "string") throw new Error(event.error);
      onEvent(event);
    }
  }
}

export function post<T>(url: string, body?: unknown): Promise<T> {
  return api<T>(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) });
}
