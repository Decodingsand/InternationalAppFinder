"use client";

import { useEffect, useRef, useState } from "react";
import { country, HOME, needsTranslation } from "@/lib/countries";
import type { Snapshot } from "@/lib/db";
import { api, compact, day, full, payLabel, reachLabel, reachNote, stars, streamPost, usd } from "@/lib/format";
import type { ScreenLine } from "@/lib/translate";
import type { PayInfo, Proof, Reach, StoreApp } from "@/lib/types";
import { ScreenViewer } from "./ScreenViewer";
import { useStartStudy } from "./TopBar";

const MAX_SCREENS = 5; // screenshots read per app, matching lib/translate.ts

interface Head {
  name: string;
  reading?: string;
  culturalNote?: string;
}

interface Screen {
  url: string;
  shows: string;
  lines: ScreenLine[];
  done: boolean;
}

interface Loaded {
  app: StoreApp;
  history: Snapshot[];
  us: { ratingCount: number | null; rating: number | null } | false | null;
}

const PROOF: Record<Proof, { label: string; tone: string }> = {
  real: { label: "Real", tone: "good" },
  estimate: { label: "Estimate", tone: "warn" },
  claimed: { label: "Developer says", tone: "info" },
  none: { label: "No data", tone: "" },
};

function Fact({ label, value, proof, note }: { label: string; value: string | null; proof: Proof; note?: string }) {
  return (
    <div>
      <span className="k">
        {label}
        <span className={`tag ${PROOF[proof].tone}`}>{PROOF[proof].label}</span>
      </span>
      <span className={`v num ${value === null ? "nil" : ""}`}>{value ?? "Unknown"}</span>
      {note && <span className="muted small">{note}</span>}
    </div>
  );
}

function momentum(history: Snapshot[]): { value: string | null; note: string } {
  const first = history[0];
  const last = history[history.length - 1];
  if (!first || !last || first.d === last.d) {
    return { value: null, note: first ? `Tracking began ${day(first.d)}. Needs a later visit to show growth.` : "Tracking begins now." };
  }
  const gained = last.n - first.n;
  return { value: `${gained >= 0 ? "+" : ""}${full(gained)}`, note: `ratings since ${day(first.d)}` };
}

export function AppProfile({
  id,
  countryCode,
  rank,
  canStudy = true,
  known,
}: {
  id: number;
  countryCode: string;
  rank?: { chart: string; position: number };
  canStudy?: boolean;
  /** English name already translated elsewhere, shown at once while the full listing arrives */
  known?: { name: string; reading?: string };
}) {
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState("");
  const translatable = needsTranslation(countryCode);
  // English first: the listing is translated as soon as the app opens.
  const [english, setEnglish] = useState(translatable);
  const [hot, setHot] = useState("");
  const [head, setHead] = useState<Head | null>(null);
  // The English description as received so far, and how much of it has been shown.
  const [description, setDescription] = useState("");
  const [typed, setTyped] = useState(0);
  const [listingBusy, setListingBusy] = useState(false);
  const [screens, setScreens] = useState<Screen[] | null>(null);
  const [screensBusy, setScreensBusy] = useState(false);
  const [translateError, setTranslateError] = useState("");
  const abort = useRef<AbortController | null>(null);
  const [pay, setPay] = useState<PayInfo | null>(null);
  const [payRead, setPayRead] = useState(false);
  const [reach, setReach] = useState<Reach | null>(null);
  // Which screenshot the full-size viewer is showing; null = closed.
  const [viewing, setViewing] = useState<number | null>(null);
  const study = useStartStudy();
  const foreign = countryCode !== HOME;

  function loadListing(signal: AbortSignal) {
    setListingBusy(true);
    setTranslateError("");
    streamPost(
      "/api/translate",
      { kind: "listing", country: countryCode, id },
      (e) => {
        if (typeof e.name === "string") setHead(e as unknown as Head);
        if (typeof e.text === "string") setDescription((d) => d + (e.text as string));
      },
      signal,
    )
      .catch((err: Error) => {
        if (signal.aborted) return;
        setTranslateError(err.message);
        setEnglish(false);
      })
      .finally(() => !signal.aborted && setListingBusy(false));
  }

  function loadScreens(urls: string[]) {
    const signal = abort.current?.signal;
    setScreens(urls.map((url) => ({ url, shows: "", lines: [], done: false })));
    setScreensBusy(true);
    setTranslateError("");
    const change = (index: number, edit: (s: Screen) => Screen) =>
      setScreens((all) => all && all.map((s, i) => (i === index ? edit(s) : s)));
    streamPost(
      "/api/translate",
      { kind: "screens", country: countryCode, id },
      (e) => {
        if (typeof e.screen !== "number") return;
        if (typeof e.shows === "string") change(e.screen, (s) => ({ ...s, shows: e.shows as string }));
        if (e.line) change(e.screen, (s) => ({ ...s, lines: [...s.lines, e.line as ScreenLine] }));
        if (e.done) change(e.screen, (s) => ({ ...s, done: true }));
      },
      signal,
    )
      .catch((err: Error) => {
        if (signal?.aborted) return;
        setTranslateError(err.message);
        setScreens(null);
      })
      .finally(() => !signal?.aborted && setScreensBusy(false));
  }

  useEffect(() => {
    let live = true;
    const controller = new AbortController();
    abort.current = controller;
    setData(null);
    setError("");
    setEnglish(translatable);
    setHead(null);
    setDescription("");
    setTyped(0);
    setScreens(null);
    setTranslateError("");
    api<Loaded>(`/api/app?id=${id}&country=${countryCode}`)
      .then((d) => live && setData(d))
      .catch((err: Error) => live && setError(err.message));
    setPay(null);
    setPayRead(false);
    setReach(null);
    setViewing(null);
    streamPost("/api/translate", { kind: "reach", country: countryCode, items: [id] }, (e) => e.reach && setReach(e.reach as Reach), controller.signal).catch(() => {});
    // How the app charges. Quiet on failure: the cell then reads as unknown.
    streamPost("/api/translate", { kind: "pay", country: countryCode, items: [id] }, (e) => e.pay && setPay(e.pay as PayInfo), controller.signal)
      .catch(() => {})
      .finally(() => !controller.signal.aborted && setPayRead(true));
    if (translatable) loadListing(controller.signal);
    return () => {
      live = false;
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, countryCode, translatable]);

  // Write the description out a little each frame. A long backlog moves faster, so saved translations do not drag.
  useEffect(() => {
    if (typed >= description.length) return;
    const frame = requestAnimationFrame(() => setTyped((n) => Math.min(description.length, n + Math.max(4, Math.ceil((description.length - n) / 24)))));
    return () => cancelAnimationFrame(frame);
  }, [typed, description]);

  if (error) return <div className="profile"><div className="error" role="alert">{error}</div></div>;
  if (!data) return <div className="blank"><span className="spinner" />Loading app…</div>;

  const { app, history, us } = data;
  const growth = momentum(history);
  const place = country(countryCode);
  const translated: Head | null = english ? (head ?? known ?? null) : null;
  const showOriginalName = !!translated && translated.name !== app.name;
  const writing = english && (listingBusy || typed < description.length);

  return (
    <article className="profile">
      {viewing !== null && (
        <ScreenViewer
          urls={app.screenshots}
          start={viewing}
          appName={translated?.name ?? app.name}
          translated={screens ? app.screenshots.map((_, i) => (screens[i]?.done ? screens[i] : undefined)) : undefined}
          lang={place.lang}
          onClose={() => setViewing(null)}
        />
      )}
      <header className="profile-head">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="icon" src={app.icon} width={64} height={64} alt="" />
        <div>
          <h2 key={translated?.name ?? "original"} className={translated ? "arrive" : undefined} lang={translated ? undefined : place.lang}>
            {translated?.name ?? app.name}
          </h2>
          {translated && (showOriginalName || translated.reading) && (
            <p className="muted">
              {showOriginalName && <span lang={place.lang}>{app.name}</span>}
              {showOriginalName && translated.reading ? " · " : ""}
              {translated.reading}
            </p>
          )}
          <p className="muted truncate">{app.developer}</p>
          <p className="muted small">
            {app.genre} · {place.flag} {place.name}
          </p>
        </div>
      </header>

      <div className="actions">
        {canStudy && foreign && (
          <button className="btn primary" disabled={study.busy} onClick={() => study.start({ country: countryCode, seedAppId: id })}>
            {study.busy ? "Starting…" : "Study this need"}
          </button>
        )}
        <a className="btn" href={app.url} target="_blank" rel="noreferrer">
          Open in App Store
        </a>
      </div>
      {study.error && <div className="error" role="alert">{study.error}</div>}

      {app.screenshots.length > 0 && (
        <section>
          <div className="section-h">
            <h3>Screens</h3>
            {translatable && !screens && (
              <button className="btn quiet" onClick={() => loadScreens(app.screenshots.slice(0, MAX_SCREENS))}>
                Translate screens
              </button>
            )}
            {screens && screensBusy && <span className="muted small">Reading screens…</span>}
            {screens && !screensBusy && (
              <button className="btn quiet" onClick={() => setScreens(null)}>
                Show originals only
              </button>
            )}
          </div>
          {screens ? (
            <div className="screens">
              {screens.map((s, at) => (
                <div className="screen" key={s.url}>
                  <div className="shot" data-reading={!s.done}>
                    <button className="shotbtn" aria-label={`Open screenshot ${at + 1} full size`} onClick={() => setViewing(at)}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={s.url} alt={s.shows || "App screenshot"} loading="lazy" />
                    </button>
                    {s.lines.map(
                      (l, i) =>
                        Number.isFinite(l.x) &&
                        Number.isFinite(l.y) && (
                          <span
                            key={i}
                            className="pin"
                            data-hot={hot === `${s.url}#${i}`}
                            style={{ left: `${Math.min(96, Math.max(4, l.x))}%`, top: `${Math.min(97, Math.max(3, l.y))}%` }}
                            onMouseEnter={() => setHot(`${s.url}#${i}`)}
                            onMouseLeave={() => setHot("")}
                          >
                            {i + 1}
                          </span>
                        ),
                    )}
                  </div>
                  <div>
                    <b className={s.shows ? "arrive" : "muted"}>{s.shows || (s.done ? "No readable text found" : "Reading…")}</b>
                    <ol>
                      {s.lines.map((l, i) => (
                        <li key={i} data-hot={hot === `${s.url}#${i}`} onMouseEnter={() => setHot(`${s.url}#${i}`)} onMouseLeave={() => setHot("")}>
                          <span className="pin">{i + 1}</span>
                          <span>
                            {l.english}
                            <span className="orig" lang={place.lang}>{l.original}</span>
                          </span>
                        </li>
                      ))}
                    </ol>
                  </div>
                </div>
              ))}
              {app.screenshots.length > screens.length && (
                <p className="muted small">First {screens.length} of {app.screenshots.length} screens translated.</p>
              )}
            </div>
          ) : (
            <div className="shots">
              {app.screenshots.map((url, i) => (
                <button key={url} className="shotbtn" aria-label={`Open screenshot ${i + 1} of ${app.screenshots.length} full size`} onClick={() => setViewing(i)}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={url} alt="" loading="lazy" />
                </button>
              ))}
            </div>
          )}
        </section>
      )}

      <section>
        <div className="section-h">
          <h3>Proof</h3>
        </div>
        <div className="proof">
          <Fact label="Ratings" value={app.ratingCount === null ? null : full(app.ratingCount)} proof={app.ratingCount === null ? "none" : "real"} note={`in the ${place.name} store`} />
          <Fact label="Average" value={app.rating === null ? null : `${stars(app.rating)} ★`} proof={app.rating === null ? "none" : "real"} />
          {rank && <Fact label="Chart rank" value={`#${rank.position}`} proof="real" note={rank.chart} />}
          <Fact label="Price" value={app.price || null} proof={app.price ? "real" : "none"} note={app.free ? undefined : app.priceUsd ? `About ${usd(app.priceUsd)} at today’s rate (exchangerate-api.com)` : undefined} />
          <Fact
            label="Payment"
            value={pay ? payLabel(pay, app.free) : null}
            proof={pay ? "estimate" : "none"}
            note={pay ? (pay.count > 0 ? `Worked out from the names of ${pay.count} in-app purchases on the store page` : "The store page lists no in-app purchases") : payRead ? "The store page could not be read" : "Reading the store page…"}
          />
          <Fact label="New ratings" value={growth.value} proof={growth.value === null ? "none" : "real"} note={growth.note} />
          <Fact label="Last update" value={app.updated ? day(app.updated) : null} proof={app.updated ? "real" : "none"} note={app.released ? `First released ${day(app.released)}` : undefined} />
          {foreign && (
            <Fact
              label="In US store"
              value={us === null ? null : us === false ? "No" : "Yes"}
              proof={us === null ? "none" : "real"}
              note={us ? `${compact(us.ratingCount)} US ratings${app.languages.includes("EN") ? ", has English" : ", no English"}` : us === false ? "Not sold in the US" : "Could not check"}
            />
          )}
          <Fact
            label="Downloads"
            value={reach && reachLabel(reach) ? reachLabel(reach) : null}
            proof={reach?.claimed ? "claimed" : reach?.low != null ? "estimate" : "none"}
            note={reach ? reachNote(reach) : "Apple does not publish downloads"}
          />
          <Fact label="Earnings" value={null} proof="none" note="No estimate source is connected" />
        </div>
      </section>

      <section>
        <div className="section-h">
          <h3>Description</h3>
          {translatable && (
            <div className="seg">
              <button
                aria-pressed={english}
                onClick={() => {
                  setEnglish(true);
                  if (!description && !listingBusy && abort.current) loadListing(abort.current.signal);
                }}
              >
                English
              </button>
              <button aria-pressed={!english} onClick={() => setEnglish(false)}>
                Original
              </button>
            </div>
          )}
        </div>
        {translateError && <div className="error" role="alert">{translateError}</div>}
        {english && head?.culturalNote && <p className="note arrive" style={{ marginBottom: 10 }}>{head.culturalNote}</p>}
        {english && description ? (
          <p className="prose" aria-busy={writing}>
            {description.slice(0, typed).trimStart()}
            {writing && <span className="caret" aria-hidden="true" />}
          </p>
        ) : (
          // Until the first English words arrive, the original waits underneath, dimmed.
          <p className="prose" data-pending={english && listingBusy} lang={place.lang}>{app.description}</p>
        )}
      </section>
    </article>
  );
}
