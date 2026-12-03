"use client";

// Full-size screenshot viewer: previous and next, arrow keys, Escape, a counter, and the
// translation pins when the screen has been translated.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ScreenLine } from "@/lib/translate";

/** Apple serves any size up to the original from the same address; the list uses small ones, the viewer a large one. */
function large(url: string): string {
  return url.replace(/\/\d+x\d+bb\.(jpg|png|webp)$/, "/1000x2000bb.$1");
}

export function ScreenViewer({
  urls,
  start,
  appName,
  translated,
  lang,
  onClose,
}: {
  urls: string[];
  start: number;
  appName: string;
  /** translation for each screenshot by position, where one exists */
  translated?: ({ shows: string; lines: ScreenLine[] } | undefined)[];
  lang: string;
  onClose: () => void;
}) {
  const [at, setAt] = useState(start);
  const [hot, setHot] = useState(-1);
  const [failed, setFailed] = useState<Record<number, boolean>>({});
  const box = useRef<HTMLDivElement>(null);
  const many = urls.length > 1;
  const step = (by: number) => {
    setHot(-1);
    setAt((i) => (i + by + urls.length) % urls.length);
  };

  // Keys are taken before anything behind the viewer sees them, so Escape closes only the viewer.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    box.current?.querySelector<HTMLElement>("button")?.focus();
    const keys = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight" && many) step(1);
      else if (e.key === "ArrowLeft" && many) step(-1);
      else if (e.key === "Tab" && box.current) {
        const stops = [...box.current.querySelectorAll<HTMLElement>("button")];
        const first = stops[0];
        const last = stops[stops.length - 1];
        if (e.shiftKey && document.activeElement === first) last.focus();
        else if (!e.shiftKey && document.activeElement === last) first.focus();
        else return e.stopPropagation();
        e.preventDefault();
      } else return;
      e.stopPropagation();
    };
    window.addEventListener("keydown", keys, true);
    return () => {
      window.removeEventListener("keydown", keys, true);
      opener?.focus();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const notes = translated?.[at];
  const label = `Screenshot ${at + 1} of ${urls.length}`;

  return createPortal(
    <div className="viewer" role="dialog" aria-modal="true" aria-label={`${appName} screenshots`} ref={box} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="viewer-bar">
        <span className="num" aria-live="polite">
          {label}
        </span>
        <button className="btn" onClick={onClose}>
          Close
        </button>
      </div>
      <div className="viewer-stage" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
        {many && (
          <button className="viewer-nav" aria-label="Previous screenshot" onClick={() => step(-1)}>
            ‹
          </button>
        )}
        <figure className="viewer-shot">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            key={at}
            src={failed[at] ? urls[at] : large(urls[at])}
            alt={notes?.shows || label}
            onError={() => setFailed((f) => ({ ...f, [at]: true }))}
          />
          {notes?.lines.map(
            (l, i) =>
              Number.isFinite(l.x) &&
              Number.isFinite(l.y) && (
                <span
                  key={i}
                  className="pin"
                  data-hot={hot === i}
                  style={{ left: `${Math.min(97, Math.max(3, l.x))}%`, top: `${Math.min(98, Math.max(2, l.y))}%` }}
                  onMouseEnter={() => setHot(i)}
                  onMouseLeave={() => setHot(-1)}
                >
                  {i + 1}
                </span>
              ),
          )}
        </figure>
        {notes && (
          <aside className="viewer-notes">
            <b>{notes.shows || "No readable text found"}</b>
            <ol>
              {notes.lines.map((l, i) => (
                <li key={i} data-hot={hot === i} onMouseEnter={() => setHot(i)} onMouseLeave={() => setHot(-1)}>
                  <span className="pin">{i + 1}</span>
                  <span>
                    {l.english}
                    <span className="orig" lang={lang}>
                      {l.original}
                    </span>
                  </span>
                </li>
              ))}
            </ol>
          </aside>
        )}
        {many && (
          <button className="viewer-nav" aria-label="Next screenshot" onClick={() => step(1)}>
            ›
          </button>
        )}
      </div>
    </div>,
    document.body,
  );
}
