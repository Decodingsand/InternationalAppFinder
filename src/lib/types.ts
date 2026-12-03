// Shared shapes for the store layer, the study pipeline and the UI.

/** "claimed" = the developer's own statement, not checked by anyone */
export type Proof = "real" | "estimate" | "claimed" | "none";

export interface StoreApp {
  id: number;
  name: string;
  developer: string;
  icon: string;
  genre: string;
  genreId?: number;
  description: string;
  screenshots: string[];
  price: string;
  /** numeric price in the storefront's own currency */
  priceAmount: number | null;
  currency: string;
  /** dollar equivalent at the day's rate; unset when free, already in dollars, or no rate was found */
  priceUsd?: number | null;
  free: boolean;
  rating: number | null;
  ratingCount: number | null;
  released?: string;
  updated?: string;
  version?: string;
  languages: string[];
  url: string;
  country: string;
}

/** How an app charges, read from the in-app purchase list on its store page. An inference, not Apple data. */
export interface PayInfo {
  /** "none" = no in-app purchases listed; "unknown" = purchases exist but their type is unclear */
  kind: "subscription" | "one-off" | "both" | "none" | "unknown";
  /** lowest recurring price in the local currency, or lowest one-off price if nothing recurs */
  from: number | null;
  period: "week" | "month" | "year" | "once" | null;
  fromUsd: number | null;
  /** how many purchases the store page listed */
  count: number;
}

/** How many people an app has reached: the developer's own stated total, or a range worked out from ratings. */
export interface Reach {
  claimed: number | null;
  unit: "downloads" | "users" | null;
  /** the listing's own words stating the total */
  quote: string;
  /** the stated total covers many countries, not just this storefront */
  worldwide: boolean;
  low: number | null;
  high: number | null;
  /** how many apps with stated totals the range is based on */
  basis: number;
  scope: "category" | "country" | "all" | null;
}

export interface FeedApp {
  id: number;
  rank: number;
  name: string;
  developer: string;
  icon: string;
  genre: string;
  genreId?: number;
  summary: string;
  rating: number | null;
  ratingCount: number | null;
  price: string;
  /** dollar equivalent for paid apps priced in another currency */
  priceUsd?: number | null;
  /** numeric price in the storefront's currency, for sorting */
  priceAmount?: number | null;
  /** null = could not be checked */
  inUsStore: boolean | null;
  usRank: number | null;
  hasEnglish: boolean | null;
}

export interface Review {
  id: string;
  appId: number;
  stars: number;
  title: string;
  text: string;
  date: string;
  version?: string;
}

export interface Term {
  term: string;
  reading: string;
  meaning: string;
  origin: "seed" | "harvested";
  seenIn?: string;
  resultCount: number;
  /** results that serve the need as a whole */
  sameJobIds: number[];
  /** share of top results that do the same job, 0..1; null if the search returned nothing */
  sameJob: number | null;
  /** results that serve only one slice of the need (one vertical, one kind of item or user) */
  sliceIds?: number[];
  sliceShare?: number | null;
  kept: boolean;
  note?: string;
}

export interface StudyApp extends StoreApp {
  oneLine: string;
  nameEn: string;
  /** set when the app serves only one slice of the need, e.g. "reading" for a need of hobby tracking */
  slice?: string;
  foundBy: string[];
  grossingRank: number | null;
  inUsStore: boolean | null;
  hasEnglish: boolean | null;
  reviewsRead: number;
}

export interface Quote {
  reviewId: string;
  appId: number;
  stars: number;
  date: string;
  original: string;
  english: string;
}

export interface ReviewGroup {
  id: string;
  kind: "complaint" | "love";
  label: string;
  category: string;
  summary: string;
  reach: "universal" | "local";
  reachNote: string;
  count: number;
  share: number;
  appIds: number[];
  /** set when every review in the group came from apps of one slice of the need */
  slice?: string;
  lastSeen: string;
  /** a review in this group was written after that app's latest release */
  afterLatestUpdate: boolean;
  quotes: Quote[];
}

export interface UsMatch {
  app: StoreApp;
  match: "same" | "partial" | "substitute";
  why: string;
  foundBy: string[];
  stale: boolean;
}

export interface WebFinding {
  id: string;
  kind: "alternative" | "demand";
  title: string;
  type: string;
  url: string;
  note: string;
}

export type PartKey = "proven" | "weak" | "wanted" | "travels" | "fixable";

export interface ScorePart {
  key: PartKey;
  label: string;
  weight: number;
  /** null = unknown, left out of the total */
  score: number | null;
  why: string;
  evidence: string[];
  basis: "computed" | "judged";
}

export interface Rating {
  total: number | null;
  capped: boolean;
  capReason?: string;
  confidence: "low" | "medium" | "high";
  confidenceWhy: string;
  pattern: string;
  patternNote: string;
  parts: ScorePart[];
  makesMoney: { level: "yes" | "some" | "unknown"; why: string };
  builderFit: { level: "easy" | "moderate" | "hard"; why: string };
}

export interface SheetItem {
  text: string;
  evidence: string[];
}

export interface Sheet {
  headline: string;
  mustKeep: SheetItem[];
  mustFix: SheetItem[];
  nobodyHas: SheetItem[];
  usChanges: SheetItem[];
  firstVersion: SheetItem[];
}

/** One look by the direction checker at what a step produced, held against the user's own words. */
export interface CourseCheck {
  stage: "need" | "apps" | "sheet";
  verdict: "on course" | "narrowed" | "widened" | "off topic" | "not checked";
  why: string;
  /** what the checker told the step to change; empty when on course */
  correction: string;
  /** true when the step was redone, or its output trimmed, because of this check */
  corrected: boolean;
  at: string;
}

/** How the overseas store serves the need: by apps for the whole of it, or one slice at a time. */
export interface NeedShape {
  whole: number;
  slices: { name: string; apps: number }[];
  note: string;
}

export type StepKey = "terms" | "apps" | "reviews" | "us" | "sheet";
/** The order steps run and show in. The US check comes before review mining, so a crowded US market is seen early. */
export const STEP_ORDER: StepKey[] = ["terms", "apps", "us", "reviews", "sheet"];
export const STEP_LABELS: Record<StepKey, string> = {
  terms: "Term lab",
  apps: "Apps",
  us: "US check",
  reviews: "Review miner",
  sheet: "Build Better sheet",
};
export type StepState = "pending" | "running" | "done" | "error";

/** sent: request left, no word back. queued: the provider has it but has not started. running: being worked on. */
export type CallState = "sent" | "queued" | "running" | "done" | "error";

/** One outside call made by a study step, as shown on the study page. */
export interface Call {
  id: string;
  kind: "ai" | "store" | "rates";
  /** what the call is for, e.g. "seed terms" or "search 大工 アプリ" */
  what: string;
  /** the model, or the host the request went to */
  target: string;
  state: CallState;
  /** the provider's own progress, e.g. "Replicate: processing" or "attempt 2 of 3" */
  detail?: string;
  startedAt: string;
  endedAt?: string;
  /** characters of the answer received so far, where the provider shows them */
  chars?: number;
  tokensIn?: number;
  tokensOut?: number;
  /** true when the provider gave no token counts and these were worked out from text length */
  estimated?: boolean;
  error?: string;
}

export interface Step {
  key: StepKey;
  label: string;
  state: StepState;
  note?: string;
  /** when the latest run of this step began and ended */
  startedAt?: string;
  endedAt?: string;
  /** every outside call the latest run of this step made, oldest first */
  calls?: Call[];
}

export interface Study {
  id: string;
  createdAt: string;
  updatedAt: string;
  country: string;
  /** what the user typed, or the app they started from */
  input: string;
  seedAppId?: number;
  need: string;
  directTranslation?: { term: string; meaning: string; whyWrong: string };
  status: "running" | "done" | "error";
  error?: string;
  /** the model that ran the latest pass of this study */
  model?: string;
  steps: Step[];
  terms: Term[];
  /** English name and one-line description for apps judged to do the same job, keyed by app id */
  appNotes: Record<string, { nameEn: string; oneLine: string; slice?: string }>;
  /** every direction check made on the latest run, oldest first */
  checks?: CourseCheck[];
  shape?: NeedShape;
  usTerms: { term: string; resultCount: number; sameJob: number | null }[];
  apps: StudyApp[];
  reviewsTotal: number;
  groups: ReviewGroup[];
  usMatches: UsMatch[];
  web: WebFinding[];
  webSearched: boolean;
  rating?: Rating;
  sheet?: Sheet;
}

export interface StudySummary {
  id: string;
  createdAt: string;
  country: string;
  need: string;
  status: Study["status"];
  total: number | null;
  confidence?: Rating["confidence"];
}
