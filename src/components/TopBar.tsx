"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { COUNTRIES, country } from "@/lib/countries";
import { api, post } from "@/lib/format";
import type { StudySummary } from "@/lib/types";

/** Starts a study and opens it. Shared by the need box and "Study this need" on an app. */
export function useStartStudy() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function start(input: { country: string; text?: string; seedAppId?: number }) {
    setBusy(true);
    setError("");
    try {
      const { id } = await post<{ id: string }>("/api/study", input);
      router.push(`/study/${id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start the study");
      setBusy(false);
    }
  }
  return { start, busy, error };
}

function Studies() {
  const [open, setOpen] = useState(false);
  const [studies, setStudies] = useState<StudySummary[] | null>(null);
  const [error, setError] = useState("");
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    setError("");
    api<{ studies: StudySummary[] }>("/api/study")
      .then((r) => setStudies(r.studies))
      .catch((err: Error) => setError(err.message));
    const away = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  return (
    <div className="pop" ref={ref}>
      <button className="btn quiet" aria-expanded={open} onClick={() => setOpen(!open)}>
        Studies
      </button>
      {open && (
        <div className="pop-panel">
          {error && <div className="error" role="alert">{error}</div>}
          {!error && studies === null && <div className="pop-empty">Loading…</div>}
          {studies?.length === 0 && <div className="pop-empty">No studies yet. Describe a need above, or pick an app and choose “Study this need”.</div>}
          {studies?.map((s) => (
            <Link key={s.id} href={`/study/${s.id}`} className="pop-row" onClick={() => setOpen(false)}>
              <b className="truncate">{s.need}</b>
              <span className="num">
                {s.status === "running" ? "running" : s.status === "error" ? "stopped" : s.total === null ? "no score" : s.total}
              </span>
              <span className="muted small">
                {country(s.country).flag} {country(s.country).name} · {new Date(s.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
              </span>
              <span className="muted small">{s.status === "done" && s.confidence ? `${s.confidence} confidence` : ""}</span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

export function TopBar({ defaultCountry = "jp" }: { defaultCountry?: string }) {
  const [text, setText] = useState("");
  const [code, setCode] = useState(defaultCountry);
  const { start, busy, error } = useStartStudy();
  useEffect(() => setCode(defaultCountry), [defaultCountry]);

  return (
    <header className="topbar">
      <a className="skip" href="#content">
        Skip to content
      </a>
      <Link href="/" className="wordmark">
        <i />
        International App Finder
      </Link>
      <form
        className="needform"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) void start({ country: code, text });
        }}
      >
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Describe a need, e.g. track household spending"
          aria-label="Describe a need"
          maxLength={500}
        />
        <select value={code} onChange={(e) => setCode(e.target.value)} aria-label="Country to search">
          {COUNTRIES.map((c) => (
            <option key={c.code} value={c.code}>
              {c.flag} {c.name}
            </option>
          ))}
        </select>
        <button disabled={busy || !text.trim()}>{busy ? "Starting…" : "Study"}</button>
      </form>
      {error && <span className="tag bad">{error}</span>}
      <span className="spacer" />
      <Studies />
    </header>
  );
}
