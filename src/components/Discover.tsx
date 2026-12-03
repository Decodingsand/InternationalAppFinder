"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { CHARTS, COUNTRIES, GENRES, country, isChart, isCountry, needsTranslation } from "@/lib/countries";
import { api } from "@/lib/format";
import type { FeedApp } from "@/lib/types";
import { AppList } from "./AppList";
import { AppProfile } from "./AppProfile";
import { TopBar } from "./TopBar";

const GAMES = 6014;

export function Discover() {
  const router = useRouter();
  const params = useSearchParams();
  const code = isCountry(params.get("country")) ? (params.get("country") as string) : "jp";
  const chartKey = isChart(params.get("chart")) ? (params.get("chart") as string) : CHARTS[0].key;
  const genre = Number(params.get("genre")) || 0;
  const selected = Number(params.get("app")) || 0;

  const [apps, setApps] = useState<FeedApp[] | null>(null);
  const [error, setError] = useState("");
  const [hideGames, setHideGames] = useState(true);
  const [hideUsHits, setHideUsHits] = useState(true);
  // English first: the reader cannot be assumed to read the storefront's language.
  const [wantsEnglish, setEnglish] = useState(true);
  const english = wantsEnglish && needsTranslation(code);
  const [translateError, setTranslateError] = useState("");

  function set(next: Record<string, string | number | null>) {
    const q = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(next)) {
      if (v === null || v === 0 || v === "") q.delete(k);
      else q.set(k, String(v));
    }
    router.replace(`/?${q.toString()}`, { scroll: false });
  }

  useEffect(() => {
    let live = true;
    setApps(null);
    setError("");
    setTranslateError("");
    api<{ apps: FeedApp[] }>(`/api/feed?country=${code}&chart=${chartKey}${genre ? `&genre=${genre}` : ""}`)
      .then((r) => live && setApps(r.apps))
      .catch((err: Error) => live && setError(err.message));
    return () => {
      live = false;
    };
  }, [code, chartKey, genre]);

  const shown = useMemo(
    () =>
      (apps ?? []).filter((a) => {
        if (hideGames && genre !== GAMES && a.genreId === GAMES) return false;
        if (hideUsHits && a.usRank !== null) return false;
        return true;
      }),
    [apps, hideGames, hideUsHits, genre],
  );

  const chartLabel = CHARTS.find((c) => c.key === chartKey)?.label ?? "";
  const picked = apps?.find((a) => a.id === selected);
  const place = country(code);

  return (
    <div className="shell">
      <TopBar defaultCountry={code} />
      <main className="discover" id="content" tabIndex={-1}>
        {selected ? <h1 className="sr-only">Overseas app charts</h1> : null}
        <div className="listcol">
          <div className="filters">
            <select className="select" aria-label="Country" value={code} onChange={(e) => set({ country: e.target.value, app: null })}>
              {COUNTRIES.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.flag} {c.name}
                </option>
              ))}
            </select>
            <div className="seg" role="group" aria-label="Chart">
              {CHARTS.map((c) => (
                <button key={c.key} aria-pressed={chartKey === c.key} onClick={() => set({ chart: c.key, app: null })}>
                  {c.label}
                </button>
              ))}
            </div>
            <select className="select" aria-label="Category" value={genre} onChange={(e) => set({ genre: Number(e.target.value), app: null })}>
              <option value={0}>All categories</option>
              {GENRES.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
            <label className="check">
              <input type="checkbox" checked={hideUsHits} onChange={(e) => setHideUsHits(e.target.checked)} />
              Hide US hits{apps ? ` (${apps.filter((a) => a.usRank !== null).length})` : ""}
            </label>
            {genre !== GAMES && (
              <label className="check">
                <input type="checkbox" checked={hideGames} onChange={(e) => setHideGames(e.target.checked)} />
                Hide games{apps ? ` (${apps.filter((a) => a.genreId === GAMES).length})` : ""}
              </label>
            )}
            {needsTranslation(code) && (
              <div className="seg push" role="group" aria-label="Language">
                <button aria-pressed={english} onClick={() => setEnglish(true)}>
                  English
                </button>
                <button aria-pressed={!english} onClick={() => setEnglish(false)}>
                  Original
                </button>
              </div>
            )}
          </div>

          <AppList
            key={`${code}-${chartKey}-${genre}`}
            fill
            apps={shown}
            countryCode={code}
            heading={apps ? `${shown.length} of the top ${apps.length} · ${place.name} · ${chartLabel}` : "App"}
            english={english}
            selected={selected}
            onSelect={(id) => set({ app: id })}
            onTranslateError={(message) => {
              setTranslateError(message);
              setEnglish(false);
            }}
          >
            {translateError && <div className="error" role="alert" style={{ margin: 12 }}>{translateError}</div>}
            {error && <div className="error" role="alert" style={{ margin: 12 }}>{error}</div>}
            {!error && apps === null && <div className="blank"><span className="spinner" />Loading the {place.name} chart…</div>}
            {apps && shown.length === 0 && (
              <div className="blank">
                {apps.length === 0 ? "The store returned no apps for this chart." : "Every app in this chart is hidden by the filters."}
              </div>
            )}
          </AppList>
        </div>

        <aside className="pane" data-open={selected > 0} aria-label="App profile">
          {selected ? (
            <>
            <button className="btn pane-close" onClick={() => set({ app: null })}>
              Back to the list
            </button>
            <AppProfile
              key={`${code}-${selected}`}
              id={selected}
              countryCode={code}
              rank={picked ? { chart: `${chartLabel}, ${place.name}${genre ? `, ${GENRES.find((g) => g.id === genre)?.name}` : ""}`, position: picked.rank } : undefined}
            />
            </>
          ) : (
            <div className="intro">
              <h1>See what is winning abroad, then build it better for the US.</h1>
              <ol>
                <li>
                  <span className="n">1</span>
                  <span>
                    <b>Browse a country’s chart</b>
                    <span className="muted">Apps already charting in the US are hidden, so what is left is local. Pick one to see its screens, proof and description.</span>
                  </span>
                </li>
                <li>
                  <span className="n">2</span>
                  <span>
                    <b>Or describe a need</b>
                    <span className="muted">The search box finds the words locals really type, never a direct translation, and tests each one against the store.</span>
                  </span>
                </li>
                <li>
                  <span className="n">3</span>
                  <span>
                    <b>Get a study</b>
                    <span className="muted">Native terms, the apps that win, what their reviewers love and hate, what the US already has, a rated opportunity and a Build Better sheet.</span>
                  </span>
                </li>
              </ol>
              <p className="muted small">
                Store data comes live from Apple’s App Store. Ratings are per country. Downloads and earnings are not public, so they show as unknown.
              </p>
            </div>
          )}
        </aside>
      </main>
    </div>
  );
}
