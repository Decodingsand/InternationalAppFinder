// Dollar equivalents for overseas prices. Rates come from the open endpoint of
// exchangerate-api.com (no key, updated daily, attribution required) and are cached per day.
import { tracked } from "./calls";
import { cached } from "./db";

type Rates = Record<string, number>;

let today: { day: string; rates: Promise<Rates | null> } | null = null;

/** Units of each currency per one US dollar, or null if the rates could not be fetched. */
function usdRates(): Promise<Rates | null> {
  const day = new Date().toISOString().slice(0, 10);
  if (today?.day !== day) {
    const rates = cached<Rates>("rates", day, async () => {
      return tracked({ kind: "rates", what: "exchange rates for today", target: "open.er-api.com" }, async () => {
        const res = await fetch("https://open.er-api.com/v6/latest/USD", { signal: AbortSignal.timeout(8000) });
        const body = (await res.json()) as { result?: string; rates?: Rates };
        if (!res.ok || body.result !== "success" || !body.rates) throw new Error("Exchange rates unavailable");
        return body.rates;
      });
    }).catch(() => null);
    today = { day, rates };
    // A failed fetch is retried on the next request instead of sticking for the day.
    void rates.then((r) => {
      if (r === null && today?.rates === rates) today = null;
    });
  }
  return today!.rates;
}

/** One amount in dollars, or null when the currency has no known rate. */
export async function toUsd(amount: number, currency: string): Promise<number | null> {
  if (currency === "USD") return amount;
  const rate = (await usdRates())?.[currency];
  return rate && rate > 0 ? Math.round((amount / rate) * 100) / 100 : null;
}

/** Fills `priceUsd` on paid apps priced in another currency. Leaves it unset when no rate is known. */
export async function withUsd<T extends { priceAmount: number | null; currency: string; priceUsd?: number | null }>(apps: T[]): Promise<T[]> {
  const needs = apps.filter((a) => a.priceAmount && a.currency && a.currency !== "USD");
  if (needs.length === 0) return apps;
  const rates = await usdRates();
  if (!rates) return apps;
  for (const a of needs) {
    const rate = rates[a.currency];
    if (rate > 0) a.priceUsd = Math.round(((a.priceAmount as number) / rate) * 100) / 100;
  }
  return apps;
}
