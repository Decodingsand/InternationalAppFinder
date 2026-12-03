"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState, useRef } from "react";
import { country, HOME } from "@/lib/countries";
import { api, compact, day, full, percent, post, stars, usd } from "@/lib/format";
import { STEP_LABELS, STEP_ORDER, type Call, type ReviewGroup, type Sheet, type SheetItem, type Step, type Study, type StudyApp } from "@/lib/types";
import { AppList, toRow, UsStatus } from "./AppList";
import { AppProfile } from "./AppProfile";
import { TopBar } from "./TopBar";

const SHEET_SECTIONS: { key: keyof Omit<Sheet, "headline">; title: string; empty: string; wide?: boolean }[] = [
  { key: "mustKeep", title: "Must keep", empty: "No clear loves came out of the reviews." },
  { key: "mustFix", title: "Must fix", empty: "No complaint groups to work from." },
  { key: "nobodyHas", title: "Nobody has it yet", empty: "The evidence shows no unmet request." },
  { key: "usChanges", title: "Changes for the US", empty: "Nothing specific found." },
  { key: "firstVersion", title: "First version", empty: "Not enough evidence to scope a first version.", wide: true },
];

type Refs = Map<string, { label: string; anchor: string }>;

const anchorFor = (ref: string) => `ev-${ref.replace(":", "-")}`;

function buildRefs(study: Study): Refs {
  const refs: Refs = new Map();
  for (const g of study.groups) refs.set(g.id, { label: g.label, anchor: anchorFor(g.id) });
  for (const a of study.apps) refs.set(`a:${a.id}`, { label: a.nameEn || a.name, anchor: anchorFor(`a:${a.id}`) });
  for (const m of study.usMatches) refs.set(`u:${m.app.id}`, { label: `US: ${m.app.name}`, anchor: anchorFor(`u:${m.app.id}`) });
  for (const w of study.web) refs.set(w.id, { label: `Web: ${w.title}`, anchor: anchorFor(w.id) });
  return refs;
}

function jump(anchor: string) {
  const el = document.getElementById(anchor);
  if (!el) return;
  el.scrollIntoView({ block: "center", behavior: "smooth" });
  el.classList.remove("flash");
  // Restart the highlight if the same evidence is opened twice.
  void el.offsetWidth;
  el.classList.add("flash");
}

function Evidence({ ids, refs }: { ids: string[]; refs: Refs }) {
  const known = ids.filter((id) => refs.has(id));
  if (known.length === 0) return null;
  return (
    <span className="refs noprint">
      {known.map((id) => (
        <button key={id} className="ref truncate" title="Show the evidence" onClick={() => jump(refs.get(id)!.anchor)}>
          {refs.get(id)!.label}
        </button>
      ))}
    </span>
  );
}

function toMarkdown(study: Study): string {
  const place = country(study.country);
  const lines: string[] = [`# Build Better sheet: ${study.need}`, "", `Source market: ${place.name}. Target market: United States.`, ""];
  if (study.sheet) {
    lines.push(study.sheet.headline, "");
    for (const s of SHEET_SECTIONS) {
      lines.push(`## ${s.title}`);
      const items = study.sheet[s.key];
      lines.push(...(items.length > 0 ? items.map((i) => `- ${i.text}`) : [`- ${s.empty}`]), "");
    }
  }
  if (study.rating) {
    const r = study.rating;
    lines.push("## Opportunity rating");
    lines.push(`${r.total === null ? "No score" : `${r.total}/100`}, ${r.confidence} confidence (${r.confidenceWhy}). ${r.pattern}.`);
    if (r.capReason) lines.push(r.capReason);
    for (const p of r.parts) lines.push(`- ${p.label}: ${p.score === null ? "unknown" : p.score}. ${p.why}`);
    lines.push("");
  }
  const complaints = study.groups.filter((g) => g.kind === "complaint");
  if (complaints.length > 0) {
    lines.push("## What overseas reviewers complain about");
    for (const g of complaints) lines.push(`- ${g.label} (${g.count} of ${study.reviewsTotal} reviews, ${g.reach}): ${g.summary}`);
    lines.push("");
  }
  const loves = study.groups.filter((g) => g.kind === "love");
  if (loves.length > 0) {
    lines.push("## What they love (do not break)");
    for (const g of loves) lines.push(`- ${g.label}: ${g.summary}`);
    lines.push("");
  }
  if (study.apps.length > 0) {
    lines.push(`## Apps studied (${place.name})`);
    if (study.shape) lines.push(study.shape.note, "");
    for (const a of study.apps) lines.push(`- ${a.nameEn} (${a.name}), ${full(a.ratingCount)} ratings${a.slice ? `, covers one slice (${a.slice})` : ""}: ${a.oneLine}`);
    lines.push("");
  }
  const same = study.usMatches.filter((m) => m.match === "same");
  if (same.length > 0) {
    lines.push("## US apps doing the same job");
    for (const m of same) lines.push(`- ${m.app.name}, ${full(m.app.ratingCount)} ratings, ${stars(m.app.rating)} stars`);
    lines.push("");
  }
  lines.push("Build the new product from scratch: its own name, design, code and text.");
  return lines.join("\n");
}

const CHECK_STAGE = { need: "The need and first search terms", apps: "The apps chosen", sheet: "The build sheet" } as const;

/** What the direction checker found at each stage, held against the user's own words, and what was done about it. */
function Direction({ study }: { study: Study }) {
  const checks = study.checks ?? [];
  if (checks.length === 0 && !study.shape) return null; // saved before direction checks existed
  const drifted = checks.filter((c) => c.verdict !== "on course" && c.verdict !== "not checked");
  return (
    <section className="sec" id="direction">
      <header>
        <h2>Direction check</h2>
        <p>
          Each stage is checked against what you asked for{study.input ? <>: “{study.input}”</> : null}. A stage that drifts is redone with the correction.
        </p>
      </header>
      <div className="card direction">
        {study.shape && (
          <p className="dirshape">
            <span className={`tag ${study.shape.slices.length > 0 && study.shape.whole < 3 ? "warn" : "good"}`}>
              {study.shape.slices.length > 0 && study.shape.whole < 3 ? "Served in slices" : "Served as a whole"}
            </span>
            {study.shape.note}
          </p>
        )}
        {checks.length > 0 && (
          <ul>
            {checks.map((c) => (
              <li key={c.stage}>
                <span className="dirstage">{CHECK_STAGE[c.stage]}</span>
                <span className={`tag ${c.verdict === "on course" ? "good" : c.verdict === "not checked" ? "" : "warn"}`}>
                  {c.verdict === "on course" ? "On course" : c.verdict === "not checked" ? "Not checked" : `Drifted: ${c.verdict}`}
                </span>
                {c.verdict !== "on course" && c.verdict !== "not checked" && <span className={`tag ${c.corrected ? "info" : "bad"}`}>{c.corrected ? "Corrected and redone" : "Not corrected"}</span>}
                <span className="dirwhy">
                  {c.why}
                  {c.correction && <> Correction given: {c.correction}</>}
                </span>
              </li>
            ))}
          </ul>
        )}
        {drifted.some((c) => !c.corrected) && <p className="dirwarn">A stage drifted and could not be put right automatically. Read the results below with that in mind.</p>}
      </div>
    </section>
  );
}

const inFlight = (c: Call) => c.state !== "done" && c.state !== "error";

/** A running count of time: 0:07, 1:42, 1:02:03. */
function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const pad = (n: number) => String(n).padStart(2, "0");
  return s >= 3600 ? `${Math.floor(s / 3600)}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}` : `${Math.floor(s / 60)}:${pad(s % 60)}`;
}

/** How long something took: 0.8s, 12s, 1:42. */
function took(ms: number): string {
  if (ms < 10_000) return `${(Math.max(0, ms) / 1000).toFixed(1)}s`;
  return ms < 60_000 ? `${Math.round(ms / 1000)}s` : clock(ms);
}

const span = (from: string, to: string | undefined, now: number) => (to ? Date.parse(to) : now) - Date.parse(from);

const KIND: Record<Call["kind"], string> = { ai: "Model", store: "App Store", rates: "Rates" };

function callStatus(c: Call): string {
  const parts = [
    c.state === "sent" ? "Sent, no reply yet" : c.state === "queued" ? "Queued at the provider, not started" : c.state === "running" ? "Running" : c.state === "done" ? "Done" : `Failed: ${c.error ?? "no reason given"}`,
  ];
  if (c.detail) parts.push(c.detail);
  if (c.chars) parts.push(`${full(c.chars)} characters ${inFlight(c) ? "so far" : "received"}`);
  if (c.tokensIn !== undefined) parts.push(`${full(c.tokensIn)} tokens in, ${full(c.tokensOut ?? 0)} out${c.estimated ? " (estimated)" : ""}`);
  return parts.join(" · ");
}

/** One line for a step: how long it has run or took, and how its calls stand. */
function stepTally(step: Step, now: number): string {
  const calls = step.calls ?? [];
  const open = calls.filter(inFlight).length;
  const failed = calls.filter((c) => c.state === "error").length;
  const parts: string[] = [];
  if (step.startedAt) parts.push(step.state === "running" ? `${clock(span(step.startedAt, undefined, now))} so far` : `${step.state === "error" ? "failed after" : step.state === "pending" ? "stopped after" : "took"} ${took(span(step.startedAt, step.endedAt, now))}`);
  parts.push(`${calls.length} call${calls.length === 1 ? "" : "s"}`);
  if (open) parts.push(`${open} in flight`);
  if (failed) parts.push(`${failed} failed`);
  return parts.join(" · ");
}

/** Every outside call a step made, on the step itself: status in words and time since it was sent. */
function StepCalls({ step, now }: { step?: Step; now: number }) {
  if (!step?.startedAt) return null; // not started, or saved before calls were recorded
  const calls = step.calls ?? [];
  // In flight first, longest-waiting on top. Then finished calls, newest first.
  const rows = [...calls.filter(inFlight), ...calls.filter((c) => !inFlight(c)).reverse()];
  return (
    <details className="calls noprint" open={step.state !== "done"}>
      <summary>
        {step.state === "running" && <span className="spinner" />}
        <span className="callsum">Calls</span> <span className="num">{stepTally(step, now)}</span>
      </summary>
      {rows.length === 0 ? (
        <p className="callnone">{step.state === "running" ? "No call sent yet." : "This step made no outside calls. Everything it needed was already stored."}</p>
      ) : (
        <ul tabIndex={0} aria-label={`Calls made by ${step.label}`}>
          {rows.map((c) => (
            <li key={c.id} className={`call ${c.state}`}>
              <span className="callmark" aria-hidden="true">{inFlight(c) ? <span className="spinner" /> : c.state === "done" ? "✓" : "✕"}</span>
              <span className="callwhat">
                {KIND[c.kind]}: {c.what} <span className="calltarget">{c.target}</span>
              </span>
              <span className="calltime num" title={`Sent at ${new Date(c.startedAt).toLocaleTimeString()}`}>
                {inFlight(c) ? `${clock(span(c.startedAt, undefined, now))} since sent` : `${c.state === "error" ? "failed after" : "took"} ${took(span(c.startedAt, c.endedAt, now))}`}
              </span>
              <span className="callstate">{callStatus(c)}</span>
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}

function Waiting({ study, step, idle }: { study: Study; step: Study["steps"][number]["key"]; idle: string }) {
  const s = study.steps.find((x) => x.key === step);
  if (s?.state === "running") return <div className="card waiting"><span className="spinner" />Working on this now…</div>;
  if (s?.state === "error") return <div className="error" role="alert">{s.note}</div>;
  if (s?.state === "done") return <div className="card waiting">{s.note || idle}</div>;
  return <div className="card waiting">{study.status === "running" ? "Waiting for the earlier steps." : idle}</div>;
}

function SheetCard({ study, refs }: { study: Study; refs: Refs }) {
  const [copied, setCopied] = useState(false);
  const sheet = study.sheet!;
  return (
    <div className="card sheet">
      <p className="headline">{sheet.headline}</p>
      <div className="sheet-grid">
        {SHEET_SECTIONS.map((s) => {
          const items: SheetItem[] = sheet[s.key];
          return (
            <div key={s.key} className={s.wide ? "wide" : undefined}>
              <h3>{s.title}</h3>
              <ul>
                {items.length === 0 && <li className="muted">{s.empty}</li>}
                {items.map((item, i) => (
                  <li key={i}>
                    <span>{item.text}</span>
                    <Evidence ids={item.evidence} refs={refs} />
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
      <div className="actions noprint">
        <button
          className="btn primary"
          onClick={async () => {
            await navigator.clipboard.writeText(toMarkdown(study));
            setCopied(true);
            setTimeout(() => setCopied(false), 1800);
          }}
        >
          {copied ? "Copied" : "Copy as build brief"}
        </button>
        <button className="btn" onClick={() => window.print()}>
          Print or save PDF
        </button>
      </div>
    </div>
  );
}

function Group({ g, study }: { g: ReviewGroup; study: Study }) {
  const names = g.appIds.map((id) => study.apps.find((a) => a.id === id)?.nameEn).filter(Boolean);
  return (
    <div className="card group" id={anchorFor(g.id)}>
      <div className="group-head">
        <div>
          <h4>{g.label}</h4>
          <p style={{ color: "var(--ink-2)" }}>{g.summary}</p>
          <div className="chips">
            {g.kind === "complaint" && <span className="tag">{g.category}</span>}
            {g.slice && <span className="tag warn" title="Every review in this group came from apps that cover this one slice of the need">One slice only: {g.slice}</span>}
            <span className={`tag wrap ${g.reach === "universal" ? "good" : "warn"}`}>
              {g.reach === "universal" ? "Carries to the US" : `Local${g.reachNote ? `: ${g.reachNote}` : ""}`}
            </span>
            <span className="tag" title={names.join(", ")}>
              {g.appIds.length} of {study.apps.filter((a) => a.reviewsRead > 0).length} apps
            </span>
            {g.kind === "complaint" && g.afterLatestUpdate && <span className="tag bad">Still reported after latest update</span>}
          </div>
        </div>
        <div className="share">
          <b className="num">{g.count}</b>
          <span className="muted small num">
            reviews · {percent(g.share)}
            <br />
            last {day(g.lastSeen)}
          </span>
        </div>
      </div>
      {g.quotes.map((q) => (
        <div className="quote" key={q.reviewId}>
          <div className="orig">
            <span className="stars">{"★".repeat(q.stars)}{"☆".repeat(5 - q.stars)}</span>
            <p lang={country(study.country).lang}>{q.original}</p>
          </div>
          <div>
            <span className="muted small">{day(q.date)} · translated</span>
            <p>{q.english}</p>
          </div>
        </div>
      ))}
    </div>
  );
}

function RatingRail({ study, refs }: { study: Study; refs: Refs }) {
  const r = study.rating;
  if (!r) {
    const sheetStep = study.steps.find((s) => s.key === "sheet");
    return (
      <div className="card side">
        <b>Opportunity rating</b>
        <span className="muted">
          {sheetStep?.state === "done" ? sheetStep.note : study.status === "running" ? "Appears when the evidence is in." : "Not rated yet."}
        </span>
      </div>
    );
  }
  return (
    <>
      <div className="card score">
        <div>
          <div className="total">
            <b className="num">{r.total ?? "?"}</b>
            <span>
              <span className={`tag ${r.confidence === "high" ? "good" : r.confidence === "low" ? "bad" : "warn"}`}>{r.confidence} confidence</span>
              <span className="muted small" style={{ display: "block", marginTop: 4 }}>{r.confidenceWhy}</span>
            </span>
          </div>
          {r.capReason && <p className="note small" style={{ marginTop: 10 }}>{r.capReason}</p>}
        </div>
        <div>
          <p className="pattern">{r.pattern}</p>
          <p className="muted small">{r.patternNote}</p>
        </div>
        {r.parts.map((p) => (
          <div className="part" key={p.key}>
            <div className="part-top">
              <b>{p.label}</b>
              <span className="num">
                {p.score === null ? <span className="tag">unknown, left out</span> : <b>{p.score}</b>}
                <span className="muted small"> · weight {p.weight}</span>
              </span>
            </div>
            <div className="bar" aria-hidden="true"><i style={{ width: `${p.score ?? 0}%` }} /></div>
            <p>
              {p.why} <span className="muted">({p.basis === "computed" ? "computed from store data" : "judged from the evidence"})</span>
            </p>
            <Evidence ids={p.evidence} refs={refs} />
          </div>
        ))}
      </div>
      <div className="card side">
        <div className="kv">
          <span>
            <b>Makes money there</b>{" "}
            <span className={`tag ${r.makesMoney.level === "yes" ? "good" : ""}`}>{r.makesMoney.level}</span>
          </span>
          <span className="muted small">{r.makesMoney.why}</span>
        </div>
        <div className="kv">
          <span>
            <b>Fits a solo builder</b>{" "}
            <span className={`tag ${r.builderFit.level === "easy" ? "good" : r.builderFit.level === "hard" ? "bad" : "warn"}`}>{r.builderFit.level}</span>{" "}
            <span className="tag warn">Estimate</span>
          </span>
          <span className="muted small">{r.builderFit.why}</span>
        </div>
        <span className="muted small">These two are kept out of the score on purpose.</span>
      </div>
    </>
  );
}

export function StudyView({ id }: { id: string }) {
  const router = useRouter();
  const [study, setStudy] = useState<Study | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<{ id: number; country: string } | null>(null);

  // The server's clock, ticking once a second while the study runs, so every call shows time since it was sent.
  const [skew, setSkew] = useState(0);
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(async () => {
    try {
      const got = await api<{ study: Study; now?: string }>(`/api/study/${id}`);
      if (got.now) setSkew(Date.parse(got.now) - Date.now());
      setStudy(got.study);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load the study");
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  const live = study?.status === "running";
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(load, 1000);
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      clearInterval(timer);
      clearInterval(tick);
    };
  }, [live, load]);

  // The app profile opens as a dialog: focus moves into it, Tab stays inside it,
  // Escape closes it, and focus returns to the row that opened it.
  const dialog = useRef<HTMLDivElement>(null);
  const isOpen = open !== null;
  useEffect(() => {
    if (!isOpen) return;
    const opener = document.activeElement as HTMLElement | null;
    dialog.current?.querySelector<HTMLElement>("button")?.focus();
    const keys = (e: KeyboardEvent) => {
      if (e.key === "Escape") return setOpen(null);
      if (e.key !== "Tab" || !dialog.current) return;
      const stops = [...dialog.current.querySelectorAll<HTMLElement>("button:not([disabled]), a[href], select, input")];
      if (stops.length === 0) return;
      const first = stops[0];
      const last = stops[stops.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", keys);
    return () => {
      document.removeEventListener("keydown", keys);
      opener?.focus();
    };
  }, [isOpen]);

  const refs = useMemo(() => (study ? buildRefs(study) : new Map()), [study]);

  if (error && !study) {
    return (
      <div className="shell">
        <TopBar />
        <div className="blank"><div className="error" role="alert">{error}</div></div>
      </div>
    );
  }
  if (!study) {
    return (
      <div className="shell">
        <TopBar />
        <div className="blank"><span className="spinner" />Loading study…</div>
      </div>
    );
  }

  const place = country(study.country);
  const complaints = study.groups.filter((g) => g.kind === "complaint");
  const loves = study.groups.filter((g) => g.kind === "love");
  const alternatives = study.web.filter((w) => w.kind === "alternative");
  const demand = study.web.filter((w) => w.kind === "demand");
  const stepOf = (key: Step["key"]) => study.steps.find((s) => s.key === key);
  const stepDone = (key: Step["key"]) => stepOf(key)?.state === "done";
  const clockNow = now + skew;
  const flying = study.steps.reduce((n, s) => n + (s.calls ?? []).filter(inFlight).length, 0);

  return (
    <div className="shell">
      <TopBar defaultCountry={study.country} />
      <main className="study" id="content" tabIndex={-1}>
        <div className="study-inner">
          <header className="study-head">
            <div className="meta">
              <span>{place.flag} {place.name} → 🇺🇸 United States</span>
              <span className="muted">Started {day(study.createdAt)}</span>
              {study.model && <span className="muted">{study.model}</span>}
              {study.status === "running" && <span className="tag info num">Running · {flying} call{flying === 1 ? "" : "s"} in flight</span>}
            </div>
            <h1>{study.need || study.input || "Working out the need…"}</h1>
            {study.input && study.need && study.input !== study.need && <p className="muted">You asked: “{study.input}”</p>}
            {study.status === "error" && (
              <div className="error noprint" style={{ display: "flex", gap: 12, alignItems: "center", justifyContent: "space-between" }}>
                <span>{study.error}</span>
                <span className="actions">
                  <button className="btn" onClick={async () => { await post(`/api/study/${id}`); void load(); }}>
                    Resume
                  </button>
                  <button
                    className="btn quiet"
                    onClick={async () => {
                      await api(`/api/study/${id}`, { method: "DELETE" });
                      router.push("/");
                    }}
                  >
                    Delete
                  </button>
                </span>
              </div>
            )}
          </header>

          <nav className="steps" aria-label="Study steps">
            {[...study.steps].sort((a, b) => STEP_ORDER.indexOf(a.key) - STEP_ORDER.indexOf(b.key)).map((s) => (
              <a key={s.key} href={`#${s.key}`} className={s.state}>
                {s.state === "running" ? <span className="spinner" style={{ marginTop: 3 }} /> : <span className="dot" />}
                <span>
                  <span className="label">{STEP_LABELS[s.key]}</span>
                  <span className="sr-only">{s.state === "done" ? ", done" : s.state === "running" ? ", running now" : s.state === "error" ? ", failed" : ", not started"}</span>
                  {s.startedAt && <span className="stepnote num">{stepTally(s, clockNow)}</span>}
                  {s.note && s.state !== "error" && <span className="stepnote">{s.note}</span>}
                  {s.state === "error" && <span className="stepnote" style={{ color: "var(--red)" }}>Failed</span>}
                </span>
              </a>
            ))}
          </nav>

          <div className="sections">
            <Direction study={study} />
            <section className="sec" id="sheet">
              <header>
                <h2>Build Better sheet</h2>
                <p>What to keep, what to fix and what to ship first. Each line opens the evidence behind it.</p>
              </header>
              <StepCalls step={stepOf("sheet")} now={clockNow} />
              {study.sheet ? <SheetCard study={study} refs={refs} /> : <Waiting study={study} step="sheet" idle="No sheet yet." />}
            </section>

            <section className="sec" id="terms">
              <header>
                <h2>Term lab</h2>
                <p>The words people in {place.name} type for this need. Each was searched in the store and kept only if at least half its top results do the same job for the whole need, not one slice of it.</p>
              </header>
              <StepCalls step={stepOf("terms")} now={clockNow} />
              {study.directTranslation && (
                <div className="card callout">
                  <div>
                    <span className="muted small">A direct translation would search</span>
                    <p className="big" lang={place.lang}>{study.directTranslation.term}</p>
                    <p className="muted">{study.directTranslation.meaning}. {study.directTranslation.whyWrong}</p>
                  </div>
                  <div>
                    <span className="muted small">Locals search</span>
                    <p className="big" lang={place.lang}>{study.terms.filter((t) => t.kept).slice(0, 3).map((t) => t.term).join(" · ") || (stepDone("terms") ? "No term cleared the bar" : "…")}</p>
                    <p className="muted">{study.terms.find((t) => t.kept)?.meaning}</p>
                  </div>
                </div>
              )}
              {study.terms.length > 0 ? (
                <div className="card">
                  <table className="table">
                    <thead>
                      <tr>
                        <th scope="col">Term</th>
                        <th scope="col">Meaning</th>
                        <th scope="col">Source</th>
                        <th scope="col">Same job, top {study.terms[0].resultCount || 20}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {study.terms.map((t) => (
                        <tr key={t.term} className={t.kept ? undefined : "dropped"}>
                          <td>
                            <span className="term" lang={place.lang}>{t.term}</span>
                            {t.reading && <span className="muted small" style={{ display: "block" }}>{t.reading}</span>}
                          </td>
                          <td>
                            {t.meaning}
                            {t.note && <span className="muted small" style={{ display: "block" }}>{t.kept ? "" : "Dropped: "}{t.note}</span>}
                            {!!t.sliceShare && <span className="muted small" style={{ display: "block" }}>{percent(t.sliceShare)} of results cover one slice only</span>}
                          </td>
                          <td>
                            {t.origin === "seed" ? <span className="tag warn">AI guess</span> : <span className="tag good" title={t.seenIn}>From the store</span>}
                          </td>
                          <td className="num">
                            <span className={`meter ${t.kept ? "" : "low"}`}>
                              <i><b style={{ width: `${(t.sameJob ?? 0) * 100}%` }} /></i>
                              {percent(t.sameJob)}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <Waiting study={study} step="terms" idle="No terms yet." />
              )}
            </section>

            <section className="sec" id="apps">
              <header>
                <h2>Apps that win there</h2>
                <p>Apps that do this job in the {place.name} store. Apps for the whole need come first, by rating count. Apps that cover one slice of it fill the rest, in turn from each slice.</p>
              </header>
              <StepCalls step={stepOf("apps")} now={clockNow} />
              {study.apps.length > 0 ? (
                <div className="card listcard">
                  <AppList
                    apps={study.apps.map((a, i) => toRow(a, i + 1, { inUsStore: a.inUsStore, usRank: null, hasEnglish: a.hasEnglish }))}
                    countryCode={study.country}
                    heading={`${study.apps.length} apps · ${place.name}`}
                    known={Object.fromEntries(study.apps.filter((a) => a.nameEn !== a.name || a.oneLine).map((a) => [a.id, { name: a.nameEn, line: a.slice ? `Covers one slice of the need (${a.slice}). ${a.oneLine}` : a.oneLine }]))}
                    selected={open?.country === study.country ? open.id : undefined}
                    onSelect={(id) => setOpen({ id, country: study.country })}
                    anchor={(a) => anchorFor(`a:${a.id}`)}
                    last={{
                      header: "In the US",
                      render: (a) => {
                        const rank = study.apps.find((x) => x.id === a.id)?.grossingRank ?? null;
                        return (
                          <>
                            <UsStatus app={a} />
                            {rank !== null && <span className="sub" style={{ display: "block" }}>Top grossing #{rank}</span>}
                          </>
                        );
                      },
                    }}
                  />
                </div>
              ) : (
                <Waiting study={study} step="apps" idle="No apps found." />
              )}
            </section>

            <section className="sec" id="us">
              <header>
                <h2>US check</h2>
                <p>What Americans already have for this job, found with American search terms and matched on the job done, not the name.</p>
              </header>
              <StepCalls step={stepOf("us")} now={clockNow} />
              {stepDone("us") || study.usMatches.length > 0 ? (
                <div style={{ display: "grid", gap: 12 }}>
                  {study.usTerms.length > 0 && (
                    <div className="chips" style={{ marginTop: 0 }}>
                      <span className="muted small">Searched:</span>
                      {study.usTerms.map((t) => (
                        <span key={t.term} className="tag" title={`${t.resultCount} results`}>
                          {t.term} · {percent(t.sameJob)} same job
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="card listcard">
                    {study.usMatches.length === 0 ? (
                      <div className="waiting">No US App Store apps doing this job were found with these terms.</div>
                    ) : (
                      <AppList
                        apps={study.usMatches.map((m, i) => toRow(m.app, i + 1, { inUsStore: true, usRank: null, hasEnglish: true }))}
                        countryCode={HOME}
                        heading={`${study.usMatches.length} US apps`}
                        selected={open?.country === HOME ? open.id : undefined}
                        onSelect={(id) => setOpen({ id, country: HOME })}
                        anchor={(a) => anchorFor(`u:${a.id}`)}
                        sub={(a) => study.usMatches.find((m) => m.app.id === a.id)?.why}
                        last={{
                          header: "Match",
                          order: (a) => {
                            const match = study.usMatches.find((x) => x.app.id === a.id)?.match;
                            return match === "same" ? 0 : match === "partial" ? 1 : 2;
                          },
                          render: (a) => {
                            const m = study.usMatches.find((x) => x.app.id === a.id);
                            if (!m) return null;
                            return (
                              <>
                                <span className={`tag ${m.match === "same" ? "bad" : m.match === "partial" ? "warn" : ""}`}>
                                  {m.match === "same" ? "Same job" : m.match === "partial" ? "Partial" : "Substitute"}
                                </span>
                                <span className="sub truncate" style={{ display: "block" }} title="Last updated">
                                  {m.stale ? `Stale · ${day(m.app.updated)}` : day(m.app.updated)}
                                </span>
                              </>
                            );
                          },
                        }}
                      />
                    )}
                  </div>
                  {!study.webSearched && stepDone("us") && (
                    <div className="note">The web check did not run, so alternatives outside the app store and US demand are unknown.</div>
                  )}
                  {study.webSearched && (
                    <div className="two">
                      {[
                        { title: "Beyond the app store", list: alternatives, empty: "No alternatives outside the app store turned up." },
                        { title: "Are Americans asking?", list: demand, empty: "No signs of demand turned up." },
                      ].map((col) => (
                        <div className="card side" key={col.title}>
                          <b>{col.title}</b>
                          {col.list.length === 0 && <span className="muted">{col.empty}</span>}
                          {col.list.map((w) => (
                            <div className="kv" key={w.id} id={anchorFor(w.id)}>
                              <a href={w.url} target="_blank" rel="noreferrer">
                                <b>{w.title}</b>
                              </a>
                              <span className="muted small">{w.type}</span>
                              <span style={{ color: "var(--ink-2)" }}>{w.note}</span>
                            </div>
                          ))}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <Waiting study={study} step="us" idle="US check not run." />
              )}
            </section>

            <section className="sec" id="reviews">
              <header>
                <h2>Review miner</h2>
                <p>
                  {study.reviewsTotal > 0
                    ? `${full(study.reviewsTotal)} recent reviews, read in the original and grouped by meaning. Quotes are the store’s own text beside a translation.`
                    : "Recent reviews, read in the original and grouped by meaning."}
                </p>
              </header>
              <StepCalls step={stepOf("reviews")} now={clockNow} />
              {study.groups.length > 0 ? (
                <div className="groups">
                  <div className="section-h"><h3>Where they fail ({complaints.length})</h3></div>
                  {complaints.map((g) => <Group key={g.id} g={g} study={study} />)}
                  <div className="section-h" style={{ marginTop: 14 }}><h3>Do not break ({loves.length})</h3></div>
                  {loves.map((g) => <Group key={g.id} g={g} study={study} />)}
                </div>
              ) : (
                <Waiting study={study} step="reviews" idle="No reviews mined." />
              )}
            </section>
          </div>

          <aside className="rail">
            <RatingRail study={study} refs={refs} />
          </aside>
        </div>
      </main>

      {open && (
        <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && setOpen(null)}>
          <div className="sheetover" role="dialog" aria-modal="true" aria-label="App profile" ref={dialog}>
            <button className="btn close" onClick={() => setOpen(null)}>
              Close
            </button>
            <AppProfile
              key={`${open.country}-${open.id}`}
              id={open.id}
              countryCode={open.country}
              canStudy={false}
              known={(() => {
                const app = study.apps.find((a) => a.id === open.id);
                return app && app.nameEn !== app.name ? { name: app.nameEn } : undefined;
              })()}
            />
          </div>
        </div>
      )}
    </div>
  );
}
