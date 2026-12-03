// A study takes one need in one country through the whole method in docs/PROCESS.md:
// native terms -> overseas apps -> review mining -> US check -> rating and Build Better sheet.
// Each step saves its result, so a failed or interrupted study resumes where it stopped.
import { withUsd } from "./rates";
import { z } from "zod";
import { AiError, ask, research, studyModel } from "./ai";
import { closeLostCalls, withCalls } from "./calls";
import { country, HOME } from "./countries";
import { addToDictionary, loadStudy, recordRatings, saveStudy } from "./db";
import { rate } from "./score";
import { chart, lookupApps, reviews as fetchReviews, searchApps } from "./store";
import { STEP_LABELS, STEP_ORDER } from "./types";
import type { CourseCheck, Quote, Review, ReviewGroup, Sheet, SheetItem, Step, StepKey, StoreApp, Study, StudyApp, Term, UsMatch, WebFinding } from "./types";

const SEARCH_DEPTH = 20;
const KEEP_AT = 0.5;
const MAX_APPS = 8;
const APPS_MINED = 6;
const REVIEW_PAGES = 2;
const STALE_MONTHS = 18;
/** When apps for the whole need are short, slice apps fill the list, and no one slice supplies more than this. */
const PER_SLICE = 2;

const STEPS: { key: StepKey; label: string }[] = STEP_ORDER.map((key) => ({ key, label: STEP_LABELS[key] }));

// Survives hot reloads in development, so a study in flight is not mistaken for a dead one.
const globals = globalThis as { __finderRunning?: Set<string>; __finderLive?: Map<string, Study> };
const running = (globals.__finderRunning ??= new Set<string>());
// The studies being worked on, as they are in memory. Disk only has the last checkpoint.
const live = (globals.__finderLive ??= new Map<string, Study>());

export function isRunning(id: string): boolean {
  return running.has(id);
}

/** The steps of a study in flight, with each call's status as of this moment. */
export function liveSteps(id: string): Step[] | undefined {
  return live.get(id)?.steps;
}

export function newStudy(input: { country: string; text: string; seedAppId?: number }): Study {
  const now = new Date().toISOString();
  return {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    createdAt: now,
    updatedAt: now,
    country: input.country,
    input: input.text,
    seedAppId: input.seedAppId,
    need: "",
    status: "running",
    steps: STEPS.map((s): Step => ({ ...s, state: "pending" })),
    terms: [],
    appNotes: {},
    usTerms: [],
    apps: [],
    reviewsTotal: 0,
    groups: [],
    usMatches: [],
    web: [],
    webSearched: false,
  };
}

/** Runs every step that is not already done. Never throws; failures are recorded on the study. */
export async function run(study: Study): Promise<void> {
  if (running.has(study.id)) return;
  running.add(study.id);
  live.set(study.id, study);
  study.status = "running";
  study.error = undefined;
  study.model = studyModel();
  // Studies saved before the steps were reordered are put into the current order.
  study.steps.sort((a, b) => STEP_ORDER.indexOf(a.key) - STEP_ORDER.indexOf(b.key));
  for (const step of study.steps) {
    if (step.state === "done") continue;
    step.state = "pending";
    step.note = undefined; // drop the message from an earlier failed attempt
    step.startedAt = step.endedAt = undefined;
    step.calls = undefined;
  }
  await saveStudy(study);

  const work: Record<StepKey, (s: Study) => Promise<string | void>> = {
    terms: termLab,
    apps: gatherApps,
    reviews: mineReviews,
    us: usCheck,
    sheet: rateAndWrite,
  };
  try {
    for (const step of study.steps) {
      if (step.state === "done") continue;
      step.state = "running";
      step.note = undefined;
      step.startedAt = new Date().toISOString();
      step.endedAt = undefined;
      step.calls = [];
      await saveStudy(study);
      try {
        step.note = (await withCalls(step, () => work[step.key](study))) || undefined;
        step.state = "done";
        step.endedAt = new Date().toISOString();
      } catch (err) {
        step.state = "error";
        step.endedAt = new Date().toISOString();
        // Calls running beside the one that failed are abandoned with the step.
        closeLostCalls(step, "Abandoned when the step failed.");
        step.note = err instanceof Error ? err.message : "Failed";
        study.status = "error";
        study.error = `${step.label}: ${step.note}`;
        if (!(err instanceof AiError)) console.error(`[study ${study.id}] ${step.key}`, err);
        return;
      }
    }
    study.status = "done";
  } finally {
    // Save first, then give up ownership. The other way round, a status check landing in between
    // sees a running study with no owner, marks it interrupted and overwrites the finished result.
    await saveStudy(study);
    running.delete(study.id);
    live.delete(study.id);
  }
}

export async function resume(id: string): Promise<Study | null> {
  const study = await loadStudy(id);
  if (!study) return null;
  if (!running.has(id) && study.status !== "done") void run(study);
  return study;
}

async function pool<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

const brief = (a: StoreApp) => ({
  id: a.id,
  name: a.name,
  genre: a.genre,
  ratings: a.ratingCount,
  about: a.description.replace(/\s+/g, " ").slice(0, 260),
});

// ---------------------------------------------------------------- Direction
// A study drifts when each step works from the last step's output instead of from what the user asked.
// Three things hold it on course. Every prompt carries the user's own words. Apps that cover only one
// slice of the need are labelled and rationed by code. And a checker that did not write the work looks at
// the need, the app list and the sheet; when one has drifted, that step is redone with the correction.

/** What the user asked for, in their words when they gave any, with the restated need beside it. */
const asked = (study: Study) => ({ askedFor: study.input || study.need, need: study.need });

const HOLD =
  `"askedFor" is the request in the user's own words and "need" is a restatement of it. Hold to the user's words: ` +
  `where the two differ in breadth, the user's words decide. `;

const Course = z.object({
  verdict: z.enum(["on course", "narrowed", "widened", "off topic"]),
  why: z.string().describe("One plain sentence. Name what drifted, or what shows it is on course."),
  correction: z.string().describe("If not on course: one or two sentences telling the writer exactly what to change to get back to the request. Otherwise empty."),
  dropIds: z.array(z.number()).describe("Only when checking a list of apps: ids of apps that have nothing to do with the request. Otherwise empty."),
  sliceIds: z
    .array(z.object({ id: z.number(), slice: z.string().describe("The slice in one or two lower-case English words. Reuse a slice name already in the list when one fits.") }))
    .describe("Only when checking a list of apps: apps marked as covering the whole request that really cover one slice of it. Otherwise empty."),
});

/** Asks the checker whether a step's output is still about what the user asked for. Never fails the study. */
async function courseCheck(study: Study, stage: CourseCheck["stage"], checking: string, produced: unknown): Promise<z.infer<typeof Course> | null> {
  // A step that is run again replaces its earlier check instead of adding a second one.
  const record = (check: Omit<CourseCheck, "stage" | "corrected" | "at">) =>
    void (study.checks = [...(study.checks ?? []).filter((c) => c.stage !== stage), { stage, corrected: false, at: new Date().toISOString(), ...check }]);
  try {
    const out = await ask({
      what: `study: direction check, ${stage}`,
      schema: Course,
      effort: "low",
      system:
        `You are the direction checker for a market study. You did not write what you are checking. ` +
        `The user asked for something in their own words. Later steps can drift from it without noticing. ` +
        `Compare what was produced with what the user asked for and give one verdict:\n` +
        `- on course: it is about what the user asked for, at the breadth they asked.\n` +
        `- narrowed: one part of the request (one vertical, one kind of item, one kind of user) is standing in for the whole.\n` +
        `- widened: it has taken in things the user did not ask for.\n` +
        `- off topic: it is about a neighbouring subject.\n` +
        `Judge breadth by the user's words, not by what is popular or plausible. ${checking}`,
      user: JSON.stringify({ askedFor: study.input || study.need, produced }),
    });
    record({ verdict: out.verdict, why: out.why, correction: out.verdict === "on course" ? "" : out.correction });
    return out;
  } catch (err) {
    record({ verdict: "not checked", why: `The checker could not run: ${err instanceof Error ? err.message : "unknown error"}`, correction: "" });
    return null;
  }
}

/** Marks the latest check of a stage as acted on. */
function corrected(study: Study, stage: CourseCheck["stage"]): void {
  const last = study.checks?.findLast((c) => c.stage === stage);
  if (last) last.corrected = true;
}

/** Added to a prompt when a step is redone after the checker found drift. */
const redo = (check: z.infer<typeof Course>) =>
  `\n\nAn earlier attempt at this was checked and had drifted (${check.verdict}): ${check.why} Apply this correction: ${check.correction}`;

const sliceName = (s: string | undefined) => (s ?? "").trim().toLowerCase();

// ---------------------------------------------------------------- 1. Term lab

const Seeds = z.object({
  need: z.string().describe("The job to be done, in plain English, one sentence, at the same breadth as the user's words. Describes the need, not a product category."),
  directTranslation: z.object({
    term: z.string().describe("What a literal translation of the English search phrase would be in the local language"),
    meaning: z.string(),
    whyWrong: z.string().describe("One sentence on why locals would not type this, or 'Locals do use this' if they would"),
  }),
  seeds: z.array(
    z.object({
      term: z.string().describe("Exactly what a local would type into the App Store search box, in local script"),
      reading: z.string().describe("Romanised reading; empty if the term is already Latin script"),
      meaning: z.string().describe("What it means in English, with any cultural nuance"),
    }),
  ),
  usTerms: z.array(z.string()).describe("What an American would type into the US App Store for the same job"),
});

const Judged = z.object({
  terms: z.array(
    z.object({
      term: z.string(),
      sameJobIds: z.array(z.number()).describe("Ids of results that do the job asked for, whether for the whole request or for one slice of it"),
      note: z.string().describe("If most results are lookalikes, say what they are instead. Otherwise empty."),
    }),
  ),
  apps: z.array(
    z.object({
      id: z.number(),
      nameEn: z.string().describe("The app name in English: translate by meaning, keep brand names"),
      oneLine: z.string().describe("One plain English line: what it does, who uses it, why they care there"),
      slice: z
        .string()
        .describe("Empty if the app serves the request as a whole. If it serves only one slice of it (one vertical, one kind of item, one kind of user), name the slice in one or two lower-case English words, e.g. 'reading'. Reuse a name from knownSlices when one fits."),
    }),
  ),
  harvested: z.array(
    z.object({
      term: z.string(),
      reading: z.string(),
      meaning: z.string(),
      seenIn: z.string().describe("Which app title or description the term was seen in"),
    }),
  ),
});

async function judgeTerms(study: Study, found: { term: string; apps: StoreApp[] }[], harvest: boolean, knownSlices: string[]) {
  const place = country(study.country);
  return ask({
    what: "study: judge term results",
    schema: Judged,
    effort: "low",
    system:
      `You check App Store search results for ${place.name}. For each search term you get the top results. ` +
      HOLD +
      `Decide which results do the job asked for. Be strict: an app that only shares a keyword, ` +
      `or serves a different job in the same category, is a lookalike and does not count. ` +
      `For every app you mark as same job, give its English name and one line, and say how much of the request it covers. ` +
      `An app that does the job across the breadth the user asked for covers the whole: leave its slice empty. ` +
      `An app that does it for one part only covers a slice: if the user asked for hobby tracking, a reading log covers ` +
      `the slice "reading" and a log for any hobby covers the whole. A slice is not the whole, however popular the app. ` +
      (harvest
        ? `Then harvest up to 5 further search terms that locals evidently use for this request, taken from the wording ` +
          `in these titles and descriptions (words, slang, abbreviations, category names). Only terms not already searched, ` +
          `and only terms for the request at its full breadth: do not harvest a term that names one slice. ` +
          `If nothing new appears, return none.`
        : `Return no harvested terms.`),
    user: JSON.stringify({
      ...asked(study),
      knownSlices,
      searched: found.map((f) => ({ term: f.term, results: f.apps.map(brief) })),
    }),
  });
}

async function termLab(study: Study): Promise<string> {
  const place = country(study.country);
  let seedApp: StoreApp | undefined;
  if (study.seedAppId) seedApp = (await lookupApps([study.seedAppId], study.country)).get(study.seedAppId);

  const askSeeds = (extra = "") =>
    ask({
      what: "study: seed terms",
      schema: Seeds,
      effort: "medium",
      system:
        `You help find the words people in ${place.name} really type into the App Store when they have a need. ` +
        `Never translate an English search phrase. Start from the need and give what locals type: everyday words, slang, ` +
        `abbreviations, well-known brand or category names used generically, and local spellings, in ${place.language}. ` +
        `Keep the need at the breadth the user gave it: do not narrow it to one vertical or one kind of user, and do not add ` +
        `things they did not ask for. ` +
        `Give 6 to 8 seed terms. These are guesses that will be tested against the store, so prefer variety over near-duplicates. ` +
        `Seed terms are for the need at that breadth; at most 2 may name a single slice of it. ` +
        `Also give 4 to 6 terms an American would type for the same job in the US store.` +
        extra,
      user: seedApp
        ? `Start from this app, which is doing well in ${place.name}. Work out the need it serves, then give the terms.\n\n` +
          JSON.stringify({ name: seedApp.name, genre: seedApp.genre, description: seedApp.description.slice(0, 1500) })
        : `The need, as the user described it: ${study.input}`,
    });

  study.checks = [];
  study.shape = undefined;
  let seeds = await askSeeds();
  // First check: is the restated need, and the terms guessed from it, still what the user typed?
  if (study.input && !seedApp) {
    const check = await courseCheck(study, "need", `You are checking the restated need and the first search terms guessed from it.`, {
      need: seeds.need,
      seedTerms: seeds.seeds.map((t) => ({ term: t.term, meaning: t.meaning })),
      usTerms: seeds.usTerms,
    });
    if (check && check.verdict !== "on course" && check.correction) {
      seeds = await askSeeds(redo(check));
      corrected(study, "need");
    }
  }

  study.need = seeds.need;
  study.directTranslation = seeds.directTranslation;
  study.usTerms = [...new Set(seeds.usTerms.map((t) => t.trim()).filter(Boolean))].slice(0, 6).map((term) => ({ term, resultCount: 0, sameJob: null }));
  await saveStudy(study);

  const results = new Map<string, StoreApp[]>();
  const terms: Term[] = [];
  const notes: Study["appNotes"] = {};

  const round = async (batch: Omit<Term, "resultCount" | "sameJobIds" | "sameJob" | "kept">[], harvest: boolean) => {
    const fresh = batch.filter((b) => b.term && !results.has(b.term));
    if (fresh.length === 0) return [];
    const found = await pool(fresh, 4, async (t) => ({ term: t.term, apps: await searchApps(t.term, study.country, SEARCH_DEPTH) }));
    for (const f of found) results.set(f.term, f.apps);
    const searched = found.filter((f) => f.apps.length > 0);
    const knownSlices = [...new Set(Object.values(notes).map((n) => n.slice).filter((x): x is string => !!x))];
    const judged = searched.length > 0 ? await judgeTerms(study, searched, harvest, knownSlices) : { terms: [], apps: [], harvested: [] };
    // An app keeps the first label it was given, so one app is never whole under one term and a slice under another.
    for (const a of judged.apps) notes[a.id] ??= { nameEn: a.nameEn, oneLine: a.oneLine, slice: sliceName(a.slice) || undefined };
    for (const t of fresh) {
      const apps = results.get(t.term) ?? [];
      const verdict = judged.terms.find((j) => j.term === t.term);
      const ids = new Set(apps.map((a) => a.id));
      const matched = [...new Set(verdict?.sameJobIds ?? [])].filter((id) => ids.has(id));
      // Only apps that serve the whole need count toward keeping a term. Slice apps are counted beside them.
      const sameJobIds = matched.filter((id) => !notes[id]?.slice);
      const sliceIds = matched.filter((id) => notes[id]?.slice);
      const sameJob = apps.length > 0 ? sameJobIds.length / apps.length : null;
      const sliceShare = apps.length > 0 ? sliceIds.length / apps.length : null;
      const slices = sliceIds.map((id) => notes[id].slice as string);
      const topSlice = [...new Set(slices)].sort((a, b) => slices.filter((x) => x === b).length - slices.filter((x) => x === a).length)[0];
      const kept = sameJob !== null && sameJob >= KEEP_AT;
      const sliceNote = !kept && topSlice && (sliceShare ?? 0) > (sameJob ?? 0) ? `Mostly ${topSlice} apps, which cover one slice of this need, not the whole of it.` : "";
      terms.push({ ...t, resultCount: apps.length, sameJobIds, sameJob, sliceIds, sliceShare, kept, note: verdict?.note || sliceNote || undefined });
    }
    return judged.harvested;
  };

  const harvested = await round(seeds.seeds.slice(0, 8).map((s) => ({ ...s, term: s.term.trim(), origin: "seed" as const })), true);
  // One snowball round: search what the store's own wording suggested.
  await round(harvested.slice(0, 5).map((h) => ({ ...h, term: h.term.trim(), origin: "harvested" as const })), false);

  study.terms = terms.sort((a, b) => (b.sameJob ?? -1) - (a.sameJob ?? -1));
  study.appNotes = notes;

  const kept = terms.filter((t) => t.kept);
  await addToDictionary({
    need: study.need,
    country: study.country,
    studyId: study.id,
    date: new Date().toISOString().slice(0, 10),
    terms: kept.map(({ term, reading, meaning, sameJob }) => ({ term, reading, meaning, sameJob })),
  });
  return `${kept.length} of ${terms.length} terms kept`;
}

// ---------------------------------------------------------------- 2. Apps

async function gatherApps(study: Study): Promise<string> {
  const place = country(study.country);
  const kept = study.terms.filter((t) => t.kept);
  // Apps for the whole need come from the kept terms. If no term cleared the bar, from any term that found one.
  const source = kept.length > 0 ? kept : study.terms.filter((t) => t.sameJobIds.length > 0);
  const foundBy = new Map<number, string[]>();
  const add = (id: number, term: string) => void foundBy.set(id, [...(foundBy.get(id) ?? []), term]);
  for (const t of source) for (const id of t.sameJobIds) add(id, t.term);
  // Slice apps are taken from every term: a dropped term still shows how a slice of the need is served.
  for (const t of study.terms) for (const id of t.sliceIds ?? []) add(id, t.term);
  if (foundBy.size === 0) {
    study.apps = [];
    study.shape = undefined;
    return "No apps doing this job were found. Try describing the need differently.";
  }

  const ids = [...foundBy.keys()];
  const [local, home, grossing] = await Promise.all([
    lookupApps(ids, study.country),
    lookupApps(ids, HOME).catch(() => null),
    chart(study.country, "topgrossingapplications").catch(() => null),
  ]);
  const sliceOf = (id: number) => study.appNotes[id]?.slice;
  const all = [...local.values()].sort((a, b) => (b.ratingCount ?? 0) - (a.ratingCount ?? 0));
  const dropped = new Set<number>();
  // The order is the correction. Apps for the whole need lead. Slice apps only fill what is left, taken in turn
  // from each slice, so one big vertical cannot stand in for the need whatever its rating counts.
  const line = () => {
    const live = all.filter((a) => !dropped.has(a.id));
    const whole = live.filter((a) => !sliceOf(a.id));
    const bySlice = new Map<string, StoreApp[]>();
    for (const a of live) {
      const slice = sliceOf(a.id);
      if (slice) bySlice.set(slice, [...(bySlice.get(slice) ?? []), a]);
    }
    const slices = [...bySlice].sort((a, b) => b[1].length - a[1].length);
    const queue = [...whole];
    for (let turn = 0; turn < PER_SLICE; turn++) for (const [, list] of slices) if (list[turn]) queue.push(list[turn]);
    return { whole, slices, picked: queue.slice(0, MAX_APPS) };
  };
  let { whole, slices, picked } = line();

  // Second check: a fresh look at the list itself, by a checker that did not judge the search results.
  const check = await courseCheck(
    study,
    "apps",
    `You are checking the list of apps the study will read reviews from. An app whose "covers" names one slice is known to cover ` +
      `only part of the request; that is allowed, because it is labelled and rationed. Say "narrowed" if an app marked as covering ` +
      `the whole request really covers one slice, or if one slice still dominates the list. Put each such mislabelled app in sliceIds ` +
      `with the slice it covers. Put in dropIds only apps that have nothing to do with the request.`,
    picked.map((a) => ({
      id: a.id,
      name: study.appNotes[a.id]?.nameEn ?? a.name,
      what: study.appNotes[a.id]?.oneLine ?? a.description.replace(/\s+/g, " ").slice(0, 200),
      genre: a.genre,
      covers: sliceOf(a.id) ? `one slice: ${sliceOf(a.id)}` : "the whole request",
    })),
  );
  if (check) {
    const shown = new Set(picked.map((a) => a.id));
    const drop = check.dropIds.filter((id) => shown.has(id));
    const relabel = check.sliceIds.filter((s) => shown.has(s.id) && !drop.includes(s.id) && !sliceOf(s.id) && sliceName(s.slice));
    // A checker that throws out everything is not believed.
    if (drop.length + relabel.length > 0 && drop.length < picked.length) {
      for (const id of drop) dropped.add(id);
      // A relabelled app joins its slice and is rationed like any other slice app; the list is then drawn again.
      for (const s of relabel) {
        const note = study.appNotes[s.id] as (typeof study.appNotes)[number] | undefined;
        study.appNotes[s.id] = { nameEn: note?.nameEn ?? local.get(s.id)?.name ?? "", oneLine: note?.oneLine ?? "", slice: sliceName(s.slice) };
      }
      ({ whole, slices, picked } = line());
      corrected(study, "apps");
    }
  }

  const named = slices.map(([name, list]) => `${name} (${list.length})`).join(", ");
  study.shape = {
    whole: whole.length,
    slices: slices.map(([name, list]) => ({ name, apps: list.length })),
    note:
      slices.length === 0
        ? `Every app found serves the need as a whole.`
        : whole.length >= 3
          ? `${whole.length} apps serve the whole need and lead the list. Apps for single slices were also found: ${named}.`
          : `In ${place.name} this need is served mostly one slice at a time: ${named}. ` +
            `${whole.length === 0 ? "No app was" : whole.length === 1 ? "Only 1 app was" : `Only ${whole.length} apps were`} found that ${whole.length === 1 ? "covers" : "cover"} the whole of it. ` +
            `Slice apps are labelled, and no slice supplies more than ${PER_SLICE}.`,
  };

  void recordRatings(study.country, picked);
  await withUsd(picked);

  study.apps = picked.map((app): StudyApp => {
    const note = study.appNotes[app.id];
    return {
      ...app,
      nameEn: note?.nameEn ?? app.name,
      oneLine: note?.oneLine ?? "",
      slice: note?.slice,
      foundBy: foundBy.get(app.id) ?? [],
      grossingRank: grossing?.find((g) => g.id === app.id)?.rank ?? null,
      inUsStore: home ? home.has(app.id) : null,
      hasEnglish: app.languages.length > 0 ? app.languages.includes("EN") : null,
      reviewsRead: 0,
    };
  });
  const forWhole = study.apps.filter((a) => !a.slice).length;
  const weak = kept.length === 0 ? " No term cleared the same-job bar, so these come from weaker terms." : "";
  return `${study.apps.length} apps: ${forWhole} for the whole need, ${study.apps.length - forWhole} covering one slice.${weak}`;
}

// ---------------------------------------------------------------- 3. Review miner

const CATEGORIES = ["missing feature", "bugs", "price", "ads", "hard to use", "support", "other"] as const;

const Mined = z.object({
  groups: z.array(
    z.object({
      kind: z.enum(["complaint", "love"]),
      label: z.string().describe("Short English label, under 8 words"),
      category: z.enum(CATEGORIES).describe("For loves, use 'other'"),
      summary: z.string().describe("One or two English sentences on what these reviewers are saying"),
      reach: z.enum(["universal", "local"]).describe("local = depends on this country's banks, law, services or customs; universal = would apply in the US too"),
      reachNote: z.string().describe("If local, what it depends on. Otherwise empty."),
      reviewIds: z.array(z.string()).describe("Every review id that belongs in this group"),
      quotes: z.array(z.object({ reviewId: z.string(), english: z.string().describe("Faithful English translation of that review's text") })),
    }),
  ),
});

async function mineReviews(study: Study): Promise<string> {
  const targets = study.apps.slice(0, APPS_MINED);
  if (targets.length === 0) return "No apps to read reviews for.";
  const perApp = await pool(targets, 3, (app) => fetchReviews(app.id, study.country, REVIEW_PAGES));
  const all: Review[] = perApp.flat();
  targets.forEach((app, i) => (app.reviewsRead = perApp[i].length));
  study.reviewsTotal = all.length;
  if (all.length === 0) {
    study.groups = [];
    return "The store returned no reviews for these apps.";
  }

  // Short ids keep the prompt small and make the model's references easy to verify.
  const byRef = new Map(all.map((r, i) => [`r${i + 1}`, r]));
  const place = country(study.country);
  const mined = await ask({
    what: "study: review miner",
    schema: Mined,
    effort: "medium",
    system:
      `You mine App Store reviews from ${place.name} to learn what a better product must keep and must fix. ` +
      `Read them in the original language. What the user asked for: ${study.input || study.need}. Restated as a need: ${study.need}\n\n` +
      `Some of these apps cover only one slice of that request; their "covers" field says which. Reviews of a slice app ` +
      `still count, but a complaint or a love that only makes sense inside one slice goes in its own group. ` +
      `Never merge it into a group about the request as a whole.\n\n` +
      `Group complaints by meaning (not by app): each group is one specific failing, such as a missing feature, a bug, ` +
      `pricing, ads, something hard to use, or support. Read 3-star reviews hardest: those people want the product and say what is missing. ` +
      `Separately, group what people love, the things a rival must not break. ` +
      `Aim for the 5 to 9 complaint groups and 3 to 6 love groups with the most reviews behind them; skip one-off remarks. ` +
      `List every review id that truly belongs to a group, and never put an id in a group it does not support. ` +
      `For each group pick up to 3 short, representative reviews to quote and translate them faithfully.`,
    user: JSON.stringify({
      apps: targets.map((a) => ({ id: a.id, name: a.name, covers: a.slice ? `one slice: ${a.slice}` : "the whole request" })),
      reviews: [...byRef].map(([ref, r]) => ({ id: ref, app: r.appId, stars: r.stars, date: r.date, title: r.title, text: r.text })),
    }),
  });

  const updatedAt = new Map(targets.map((a) => [a.id, a.updated?.slice(0, 10) ?? ""]));
  // Worked out from where the reviews came from, not asked of the model: a group fed by one slice alone is marked as such.
  const appSlice = new Map(targets.map((a) => [a.id, a.slice]));
  const sliceOfGroup = (members: Review[]) => {
    const from = new Set(members.map((r) => appSlice.get(r.appId) ?? ""));
    return from.size === 1 ? [...from][0] || undefined : undefined;
  };
  const counters = { complaint: 0, love: 0 };
  study.groups = mined.groups
    .map((g): ReviewGroup | null => {
      const members = [...new Set(g.reviewIds)].map((ref) => byRef.get(ref)).filter((r): r is Review => r !== undefined);
      if (members.length === 0) return null;
      const quotes: Quote[] = g.quotes
        .map((q) => ({ review: byRef.get(q.reviewId), english: q.english }))
        .filter((q): q is { review: Review; english: string } => q.review !== undefined)
        .slice(0, 3)
        .map(({ review, english }) => ({
          reviewId: review.id,
          appId: review.appId,
          stars: review.stars,
          date: review.date,
          // The original is the store's own text, not the model's recollection of it.
          original: [review.title, review.text].filter(Boolean).join(" / "),
          english,
        }));
      return {
        id: `${g.kind === "complaint" ? "c" : "l"}${++counters[g.kind]}`,
        kind: g.kind,
        label: g.label,
        category: g.kind === "love" ? "loved" : g.category,
        summary: g.summary,
        reach: g.reach,
        reachNote: g.reachNote,
        count: members.length,
        share: members.length / all.length,
        appIds: [...new Set(members.map((r) => r.appId))],
        slice: sliceOfGroup(members),
        lastSeen: members.map((r) => r.date).sort().at(-1) ?? "",
        afterLatestUpdate: members.some((r) => r.date > (updatedAt.get(r.appId) || "9999")),
        quotes,
      };
    })
    .filter((g): g is ReviewGroup => g !== null)
    .sort((a, b) => b.count - a.count);

  const complaints = study.groups.filter((g) => g.kind === "complaint").length;
  return `${all.length} reviews read across ${targets.length} apps, ${complaints} complaint groups`;
}

// ---------------------------------------------------------------- 4. US check

const UsJudged = z.object({
  matches: z.array(
    z.object({
      id: z.number(),
      match: z.enum(["same", "partial", "substitute", "unrelated"]).describe("same = does the same job; partial = covers some of it; substitute = a different kind of tool people use instead"),
      why: z.string().describe("One short sentence"),
    }),
  ),
});

const WebFound = z.object({
  findings: z.array(
    z.object({
      kind: z.enum(["alternative", "demand"]),
      title: z.string(),
      type: z.string().describe("For alternatives: website, Shopify app, Chrome extension, spreadsheet template, built into the phone, etc. For demand: forum thread, article, search trend, etc."),
      url: z.string().describe("Must be copied exactly from the sources list"),
      note: z.string().describe("One sentence: what it shows"),
    }),
  ),
});

async function usCheck(study: Study): Promise<string> {
  const found = await pool(study.usTerms, 4, async (t) => ({ term: t.term, apps: await searchApps(t.term, HOME, 15) }));
  const foundBy = new Map<number, string[]>();
  const pooled = new Map<number, StoreApp>();
  for (const f of found) {
    for (const app of f.apps) {
      pooled.set(app.id, app);
      foundBy.set(app.id, [...(foundBy.get(app.id) ?? []), f.term]);
    }
  }
  const candidates = [...pooled.values()].sort((a, b) => (b.ratingCount ?? 0) - (a.ratingCount ?? 0)).slice(0, 30);

  const judged =
    candidates.length > 0
      ? await ask({
    what: "study: judge US apps",
          schema: UsJudged,
          effort: "low",
          system:
            `You check the US App Store for tools that already serve a need. Match on the job done, not the name. ` +
            HOLD +
            `"same" means it does the job across that breadth; an app that does it for one slice only is "partial". ` +
            `Label every app given. Be strict about "same".`,
          user: JSON.stringify({ ...asked(study), apps: candidates.map(brief) }),
        })
      : { matches: [] };

  const staleBefore = new Date();
  staleBefore.setMonth(staleBefore.getMonth() - STALE_MONTHS);
  const order = { same: 0, partial: 1, substitute: 2 };
  study.usMatches = judged.matches
    .map((m): UsMatch | null => {
      const app = pooled.get(m.id);
      if (!app || m.match === "unrelated") return null;
      return { app, match: m.match, why: m.why, foundBy: foundBy.get(app.id) ?? [], stale: app.updated ? new Date(app.updated) < staleBefore : false };
    })
    .filter((m): m is UsMatch => m !== null)
    .sort((a, b) => order[a.match] - order[b.match] || (b.app.ratingCount ?? 0) - (a.app.ratingCount ?? 0));

  const sameIds = new Set(study.usMatches.filter((m) => m.match === "same").map((m) => m.app.id));
  study.usTerms = found.map((f) => ({
    term: f.term,
    resultCount: f.apps.length,
    sameJob: f.apps.length > 0 ? f.apps.filter((a) => sameIds.has(a.id)).length / f.apps.length : null,
  }));
  await saveStudy(study);

  // Beyond the app store, and whether Americans are asking. A failure here leaves "Wanted here" unknown
  // rather than failing the study.
  let webNote = "";
  try {
    const report = await research(
      "study: US web research",
      `You research the US market for a product need. Search the web and report plainly what you find. ` +
        `Cover two things. (1) Alternatives outside the phone app stores that Americans use for this job: websites and web apps, ` +
        `Shopify apps, Chrome extensions, spreadsheet templates, features built into iOS or Android. ` +
        `(2) Signs of demand: Americans asking for, searching for or complaining about this need, in forums, Reddit, reviews or articles. ` +
        `Report only what the search results show. If you find little, say so; absence of demand is a finding.`,
      `The need: ${study.need}\n\nUS App Store apps already found: ${study.usMatches.slice(0, 8).map((m) => m.app.name).join("; ") || "none"}`,
    );
    if (report.sources.length > 0) {
      const structured = await ask({
    what: "study: structure web findings",
        schema: WebFound,
        effort: "low",
        system:
          `Turn this research report into a list of findings. Use only what the report states. ` +
          `Every finding needs a url copied exactly from the sources list; drop findings that have none. At most 12, strongest first.`,
        user: JSON.stringify({ report: report.text, sources: report.sources }),
      });
      const allowed = new Set(report.sources.map((s) => s.url));
      study.web = structured.findings
        .filter((f) => allowed.has(f.url))
        .map((f, i): WebFinding => ({ id: `w${i + 1}`, ...f }));
    } else {
      study.web = [];
    }
    study.webSearched = true;
  } catch (err) {
    study.web = [];
    study.webSearched = false;
    webNote = ` Web check failed (${err instanceof Error ? err.message : "unknown error"}), so demand is unknown.`;
  }

  const same = study.usMatches.filter((m) => m.match === "same").length;
  return `${same} same-job US apps, ${study.usMatches.length - same} partial or substitute, ${study.web.length} web findings.${webNote}`;
}

// ---------------------------------------------------------------- 5. Rating and Build Better sheet

const Part = z.object({
  score: z.number().nullable().describe("0 to 100, or null when the evidence is too thin to judge"),
  why: z.string().describe("Two sentences at most, naming the evidence"),
  evidence: z.array(z.string()).describe("Evidence ids this rests on"),
});
const Item = z.object({
  text: z.string().describe("One concrete line a builder can act on"),
  evidence: z.array(z.string()).describe("Evidence ids behind this line"),
});
const Final = z.object({
  weak: Part,
  wanted: Part,
  travels: Part,
  fixable: Part,
  builderFit: z.object({ level: z.enum(["easy", "moderate", "hard"]), why: z.string() }),
  sheet: z.object({
    headline: z.string().describe("One sentence: the product to build for the US and for whom"),
    mustKeep: z.array(Item),
    mustFix: z.array(Item),
    nobodyHas: z.array(Item),
    usChanges: z.array(Item),
    firstVersion: z.array(Item),
  }),
});

async function rateAndWrite(study: Study): Promise<string> {
  if (study.apps.length === 0) {
    study.rating = undefined;
    study.sheet = undefined;
    return "Nothing to rate: no overseas apps were found for this need.";
  }
  const place = country(study.country);
  const evidence = {
    ...asked(study),
    country: place.name,
    howTheNeedIsServedThere: study.shape?.note ?? null,
    overseasApps: study.apps.map((a) => ({
      id: `a:${a.id}`,
      name: a.nameEn,
      what: a.oneLine,
      covers: a.slice ? `one slice: ${a.slice}` : "the whole request",
      ratings: a.ratingCount,
      stars: a.rating,
      price: a.price,
      priceUsd: a.priceUsd ?? null,
      topGrossingRank: a.grossingRank,
      alreadyInUsStore: a.inUsStore,
      hasEnglish: a.hasEnglish,
    })),
    reviewGroups: study.groups.map((g) => ({
      id: g.id,
      kind: g.kind,
      label: g.label,
      category: g.category,
      summary: g.summary,
      reach: g.reach,
      reachNote: g.reachNote,
      reviews: g.count,
      shareOfReviews: Number(g.share.toFixed(3)),
      apps: g.appIds.length,
      onlyFromSlice: g.slice ?? null,
      stillSeenAfterLatestUpdate: g.afterLatestUpdate,
    })),
    reviewsRead: study.reviewsTotal,
    usApps: study.usMatches.map((m) => ({
      id: `u:${m.app.id}`,
      name: m.app.name,
      match: m.match,
      why: m.why,
      ratings: m.app.ratingCount,
      stars: m.app.rating,
      price: m.app.price,
      lastUpdated: m.app.updated?.slice(0, 10),
      stale: m.stale,
    })),
    webChecked: study.webSearched,
    web: study.web.map((w) => ({ id: w.id, kind: w.kind, title: w.title, type: w.type, note: w.note })),
  };

  const write = (extra = "") =>
    ask({
    what: "study: rating and sheet",
    schema: Final,
    effort: "high",
    system:
      `You judge whether software that works in ${place.name} is worth rebuilding, better, for the US, and you write the build sheet. ` +
      `Work only from the evidence given. Each piece has an id; cite those ids, and cite nothing else.\n\n` +
      HOLD +
      `The product is for the request at the breadth the user gave it. Evidence marked as one slice (apps whose "covers" names a slice, ` +
      `review groups with "onlyFromSlice") counts only where it would hold across the whole request. Do not let one slice set the headline, ` +
      `and do not write a line that only makes sense inside one slice unless the line names the slice. If the evidence shows the need is ` +
      `served one slice at a time with no general product, say so in the headline: that is a finding.\n\n` +
      `Score four parts from 0 to 100:\n` +
      `- weak: how poorly US tools serve this need now. High when US apps are few, poorly rated, stale, overpriced or missing what overseas users love. Low when strong, well-rated US apps already do the job.\n` +
      `- wanted: whether Americans search, ask or complain about this need. Judge from the web findings and from how many people use the US apps. If webChecked is false and the US apps tell you little, return null.\n` +
      `- travels: whether the product works without ${place.name}'s laws, banks, services or customs. Local-only review groups and cultural habits lower it.\n` +
      `- fixable: whether the top complaints are things a solo builder could solve. Return null if there are no review groups.\n` +
      `Use null when the evidence is too thin. A null is honest; a guess is not. Do not let a big overseas hit inflate wanted or travels.\n\n` +
      `builderFit: how hard this is for one person building with AI coding tools (regulated data, bank links, hardware and large content libraries make it hard).\n\n` +
      `The sheet is what the builder walks away with. The new product is built from scratch with its own name, design and code. 3 to 6 lines per section:\n` +
      `- mustKeep: what overseas users love, from the love groups.\n` +
      `- mustFix: the complaints to solve, biggest first, from complaint groups.\n` +
      `- nobodyHas: things overseas users ask for that neither the overseas apps nor the US apps offer. Leave empty if the evidence shows none.\n` +
      `- usChanges: what must change for Americans (local dependencies to replace, habits that differ, pricing norms).\n` +
      `- firstVersion: the smallest product that tests the idea, as a short feature list.\n` +
      `Every line must cite at least one evidence id, except firstVersion lines, which may cite none. Write plainly. No hype.` +
      extra,
    user: JSON.stringify(evidence),
  });

  let out = await write();
  // Third check: is the sheet a product for what the user asked, or for the biggest slice the evidence happened to hold?
  const texts = (list: z.infer<typeof Item>[]) => list.map((i) => i.text);
  const check = await courseCheck(
    study,
    "sheet",
    `You are checking the build sheet. The product it describes must be for the request at the user's breadth. A sheet that describes ` +
      `a product for one slice (a book tracker when the user asked for hobby tracking) is narrowed, unless it says plainly that it ` +
      `proposes one slice and why.`,
    {
      headline: out.sheet.headline,
      mustKeep: texts(out.sheet.mustKeep),
      mustFix: texts(out.sheet.mustFix),
      nobodyHas: texts(out.sheet.nobodyHas),
      usChanges: texts(out.sheet.usChanges),
      firstVersion: texts(out.sheet.firstVersion),
    },
  );
  if (check && check.verdict !== "on course" && check.correction) {
    out = await write(redo(check));
    corrected(study, "sheet");
  }


  const valid = new Set<string>([
    ...evidence.overseasApps.map((a) => a.id),
    ...evidence.reviewGroups.map((g) => g.id),
    ...evidence.usApps.map((u) => u.id),
    ...evidence.web.map((w) => w.id),
  ]);
  const cite = (ids: string[]) => [...new Set(ids)].filter((id) => valid.has(id));
  const part = (p: z.infer<typeof Part>) => ({ score: p.score, why: p.why, evidence: cite(p.evidence) });
  const items = (list: z.infer<typeof Item>[], needsEvidence = true): SheetItem[] =>
    list.map((i) => ({ text: i.text, evidence: cite(i.evidence) })).filter((i) => !needsEvidence || i.evidence.length > 0);

  study.rating = rate({
    apps: study.apps,
    usMatches: study.usMatches,
    reviewsTotal: study.reviewsTotal,
    webSearched: study.webSearched,
    judged: { weak: part(out.weak), wanted: part(out.wanted), travels: part(out.travels), fixable: part(out.fixable) },
    builderFit: out.builderFit,
  });
  const sheet: Sheet = {
    headline: out.sheet.headline,
    mustKeep: items(out.sheet.mustKeep),
    mustFix: items(out.sheet.mustFix),
    nobodyHas: items(out.sheet.nobodyHas),
    usChanges: items(out.sheet.usChanges),
    firstVersion: items(out.sheet.firstVersion, false),
  };
  study.sheet = sheet;
  return study.rating.total === null ? "Not enough evidence for a score." : `Score ${study.rating.total}, ${study.rating.confidence} confidence`;
}
