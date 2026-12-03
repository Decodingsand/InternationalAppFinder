// The opportunity rating. Rules from docs/OPPORTUNITY-RATING.md:
// unknown parts are left out (never counted as zero), the total is capped when the idea
// is not wanted or does not travel, and a confidence level always sits beside the score.
import type { PartKey, Rating, ScorePart, StudyApp, UsMatch } from "./types";

export const PARTS: { key: PartKey; label: string; weight: number; means: string }[] = [
  { key: "proven", label: "Proven there", weight: 25, means: "Strong ratings, several winners, paying users" },
  { key: "weak", label: "Weak here", weight: 25, means: "US tools are poorly rated, stale, overpriced or missing features" },
  { key: "wanted", label: "Wanted here", weight: 25, means: "Americans search, ask or complain about this need" },
  { key: "travels", label: "Travels well", weight: 15, means: "Does not depend on local law, banks or culture" },
  { key: "fixable", label: "Fixable", weight: 10, means: "The top complaints are things a small team can solve" },
];

const CAP = 40;
const CAP_BELOW = 20;
const WINNER_RATINGS = 10_000;

const clamp = (n: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, n));
const fmt = (n: number) => n.toLocaleString("en-US");

/** "Proven there" is computed from store data alone, so it never depends on a model's opinion. */
export function provenThere(apps: StudyApp[]): Pick<ScorePart, "score" | "why" | "evidence"> {
  const rated = apps.filter((a) => a.ratingCount !== null && a.ratingCount > 0);
  if (rated.length === 0) {
    return { score: null, why: "No same-job apps with ratings were found, so demand there is unknown.", evidence: [] };
  }
  const top = Math.max(...rated.map((a) => a.ratingCount as number));
  const winners = rated.filter((a) => (a.ratingCount as number) >= WINNER_RATINGS);
  const charting = apps.filter((a) => a.grossingRank !== null);
  // 300 ratings scores nothing, 300,000 scores the full volume share.
  const volume = clamp(((Math.log10(top) - 2.5) / 3) * 100) * 0.65;
  const depth = (Math.min(winners.length, 4) / 4) * 35;
  const score = Math.round(clamp(volume + depth + (charting.length > 0 ? 15 : 0)));
  const why = [
    `Largest app has ${fmt(top)} ratings in this store.`,
    `${winners.length} of ${rated.length} apps have ${fmt(WINNER_RATINGS)}+ ratings.`,
    charting.length > 0
      ? `${charting.length} in the top-grossing 100 (best rank #${Math.min(...charting.map((a) => a.grossingRank as number))}).`
      : "None are in the overall top-grossing 100, which says nothing either way about smaller earners.",
  ].join(" ");
  const evidence = [...rated]
    .sort((a, b) => (b.ratingCount as number) - (a.ratingCount as number))
    .slice(0, 4)
    .map((a) => `a:${a.id}`);
  return { score, why, evidence };
}

export function makesMoney(apps: StudyApp[]): Rating["makesMoney"] {
  const charting = apps.filter((a) => a.grossingRank !== null);
  if (charting.length > 0) {
    return { level: "yes", why: `${charting.length} of these apps rank in the country's top-grossing 100. Amounts are not public.` };
  }
  const paid = apps.filter((a) => !a.free);
  if (paid.length > 0) return { level: "some", why: `${paid.length} charge up front. No earnings figures are available.` };
  return { level: "unknown", why: "All are free to download and none are in the top-grossing 100. Earnings data is not connected." };
}

function pattern(usMatches: UsMatch[], wanted: number | null): { pattern: string; patternNote: string } {
  const same = usMatches.filter((m) => m.match === "same" && (m.app.ratingCount ?? 0) >= 5000);
  const crowded = same.length >= 3;
  if (crowded) {
    const weight = same.reduce((sum, m) => sum + (m.app.ratingCount ?? 0), 0);
    const average = same.reduce((sum, m) => sum + (m.app.rating ?? 0) * (m.app.ratingCount ?? 0), 0) / weight;
    return average >= 4.5
      ? { pattern: "Crowded, happy users", patternNote: `${same.length} established US apps averaging ${average.toFixed(1)} stars. Needs a real angle or an overlooked group.` }
      : { pattern: "Crowded, unhappy users", patternNote: `${same.length} established US apps averaging ${average.toFixed(1)} stars. Money is proven and people want better.` };
  }
  if (wanted === null) return { pattern: "Empty, demand unknown", patternNote: "Few established US apps do this job, and US demand could not be checked." };
  return wanted >= 50
    ? { pattern: "Empty, Americans asking", patternNote: "Few established US apps do this job and there are signs of demand. Rare, so move fast." }
    : { pattern: "Empty, nobody asking", patternNote: "Few established US apps do this job and little sign of demand. May be a cultural mismatch, not a gap." };
}

export function rate(input: {
  apps: StudyApp[];
  usMatches: UsMatch[];
  reviewsTotal: number;
  webSearched: boolean;
  judged: Record<Exclude<PartKey, "proven">, { score: number | null; why: string; evidence: string[] }>;
  builderFit: Rating["builderFit"];
}): Rating {
  const proven = provenThere(input.apps);
  const parts: ScorePart[] = PARTS.map((p) => {
    const source = p.key === "proven" ? proven : input.judged[p.key];
    return {
      key: p.key,
      label: p.label,
      weight: p.weight,
      score: source.score === null ? null : Math.round(clamp(source.score)),
      why: source.why,
      evidence: source.evidence,
      basis: p.key === "proven" ? "computed" : "judged",
    };
  });

  const known = parts.filter((p) => p.score !== null);
  const weight = known.reduce((sum, p) => sum + p.weight, 0);
  let total: number | null = weight > 0 ? Math.round(known.reduce((sum, p) => sum + (p.score as number) * p.weight, 0) / weight) : null;

  const blockers = parts.filter((p) => (p.key === "wanted" || p.key === "travels") && p.score !== null && p.score < CAP_BELOW);
  let capped = false;
  let capReason: string | undefined;
  if (total !== null && blockers.length > 0 && total > CAP) {
    total = CAP;
    capped = true;
    capReason = `Capped at ${CAP} because "${blockers.map((b) => b.label).join('" and "')}" scored under ${CAP_BELOW}.`;
  }

  const unknown = parts.length - known.length;
  const facts = [
    `${input.apps.length} app${input.apps.length === 1 ? "" : "s"} found`,
    `${fmt(input.reviewsTotal)} reviews read`,
    input.webSearched ? "web checked" : "web not checked",
    ...(unknown > 0 ? [`${unknown} part${unknown === 1 ? "" : "s"} unknown`] : []),
  ];
  const confidence: Rating["confidence"] =
    input.apps.length < 3 || input.reviewsTotal < 50 || unknown >= 2
      ? "low"
      : input.apps.length >= 5 && input.reviewsTotal >= 200 && unknown === 0 && input.webSearched
        ? "high"
        : "medium";

  const wanted = parts.find((p) => p.key === "wanted")?.score ?? null;
  return {
    total,
    capped,
    capReason,
    confidence,
    confidenceWhy: facts.join(", "),
    ...pattern(input.usMatches, wanted),
    parts,
    makesMoney: makesMoney(input.apps),
    builderFit: input.builderFit,
  };
}
