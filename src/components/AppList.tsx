"use client";

// The one app list used everywhere: the Discover chart, the apps a study finds and the US apps it checks.
// It owns the trickle: English names and payment types are fetched only for rows on screen and revealed one at a time.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { country, needsTranslation } from "@/lib/countries";
import { compact, payLabel, reachLabel, reachNote, stars, streamPost, usd } from "@/lib/format";
import type { FeedLine } from "@/lib/translate";
import type { FeedApp, PayInfo, Reach, StoreApp } from "@/lib/types";

const ROW = 66; // row height in px, matching .row in globals.css
const AHEAD = 4; // rows fetched below the fold, so a small scroll is already covered

export function UsStatus({ app }: { app: FeedApp }) {
  if (app.usRank !== null) return <span className="tag">US chart #{app.usRank}</span>;
  if (app.inUsStore === false) {
    return (
      <span className="tag good" title="This exact listing is not sold in the US App Store. A US version can still exist as a separate listing; a study checks for that.">
        Not in US store
      </span>
    );
  }
  if (app.inUsStore === null) return <span className="tag">US unknown</span>;
  if (app.hasEnglish === false) return <span className="tag info">In US, no English</span>;
  return <span className="muted small">In US store</span>;
}

/** Shapes a full store record into a list row. */
export function toRow(app: StoreApp, rank: number, us: Pick<FeedApp, "inUsStore" | "usRank" | "hasEnglish">): FeedApp {
  return {
    id: app.id,
    rank,
    name: app.name,
    developer: app.developer,
    icon: app.icon,
    genre: app.genre,
    genreId: app.genreId,
    summary: app.description.slice(0, 400),
    rating: app.rating,
    ratingCount: app.ratingCount,
    // Studies saved earlier may hold the store's own word for free.
    price: app.free ? "Free" : app.price,
    priceUsd: app.priceUsd ?? null,
    priceAmount: app.priceAmount ?? null,
    ...us,
  };
}

type SortKey = "rank" | "name" | "genre" | "price" | "rated" | "last";

/** Default order of the "In the US" column: the most open opportunities first. */
function usOrder(app: FeedApp): number {
  if (app.inUsStore === false) return 0;
  if (app.inUsStore === null) return 1;
  if (app.usRank !== null) return 4;
  return app.hasEnglish === false ? 2 : 3;
}

export function AppList({
  apps: given,
  countryCode,
  heading,
  english = true,
  known,
  selected,
  onSelect,
  onTranslateError,
  fill = false,
  last,
  sub,
  anchor,
  children,
}: {
  apps: FeedApp[];
  countryCode: string;
  /** header text over the name column */
  heading: string;
  english?: boolean;
  /** English lines already in hand, so those rows are not translated again */
  known?: Record<string, FeedLine>;
  selected?: number;
  onSelect: (id: number) => void;
  onTranslateError?: (message: string) => void;
  /** true = the list fills its parent and scrolls inside it; false = it grows with the page */
  fill?: boolean;
  /** replaces the "In the US" column; `order` gives its sort position, lowest first */
  last?: { header: string; render: (app: FeedApp) => ReactNode; order?: (app: FeedApp) => number };
  /** replaces the second line under the name */
  sub?: (app: FeedApp) => string | undefined;
  anchor?: (app: FeedApp) => string;
  /** messages shown above the rows: loading, empty, errors */
  children?: ReactNode;
}) {
  const translate = english && needsTranslation(countryCode);
  const [lines, setLines] = useState<Record<string, FeedLine>>({});
  const [sort, setSort] = useState<{ key: SortKey; down: boolean }>({ key: "rank", down: false });
  const [pay, setPay] = useState<Record<string, PayInfo>>({});
  const [reach, setReach] = useState<Record<string, Reach>>({});
  const [inFlight, setInFlight] = useState(0);
  // Which rows are on screen. Only these are fetched: the rest wait until they are scrolled to.
  const [range, setRange] = useState({ from: 0, to: fill ? 16 : 40 });
  const rowsEl = useRef<HTMLDivElement>(null);
  const abort = useRef<AbortController | null>(null);
  const order = useRef<number[]>([]);
  const asked = useRef(new Set<number>()); // requested, whether or not the answer is back
  const ready = useRef(new Map<number, FeedLine>()); // answered, waiting for its turn to appear
  const askedPay = useRef(new Set<number>());
  const readyPay = useRef(new Map<number, PayInfo>());
  const askedReach = useRef(new Set<number>());
  const readyReach = useRef(new Map<number, Reach>());

  // Sorting happens before anything else, so "rows on screen" always means the rows the reader sees.
  // Names sort by what is shown: the English name once it has arrived.
  const lastOrder = last?.order;
  const apps = useMemo(() => {
    if (sort.key === "rank") return sort.down ? [...given].reverse() : given;
    const shownName = (a: FeedApp) => (translate ? (known?.[a.id]?.name ?? lines[a.id]?.name) : undefined) ?? a.name;
    const value = (a: FeedApp): string | number | null => {
      switch (sort.key) {
        case "name":
          return shownName(a).toLowerCase();
        case "genre":
          return a.genre.toLowerCase();
        case "price":
          return a.price === "Free" ? 0 : (a.priceUsd ?? a.priceAmount ?? null);
        case "rated":
          return a.ratingCount;
        default:
          return lastOrder ? lastOrder(a) : usOrder(a);
      }
    };
    return [...given].sort((a, b) => {
      const x = value(a);
      const y = value(b);
      // Unknown values stay at the bottom whichever way the column is sorted.
      if (x === null || y === null) return x === y ? a.rank - b.rank : x === null ? 1 : -1;
      const order = typeof x === "string" ? x.localeCompare(y as string) : x - (y as number);
      return (sort.down ? -order : order) || a.rank - b.rank;
    });
    // `lines` only matters when sorting by name.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [given, sort, translate, known, lastOrder, sort.key === "name" ? lines : null]);

  // Numbers read best largest first; text and rank read best in natural order.
  const sortBy = (key: SortKey) =>
    setSort((s) => (s.key === key ? { key, down: !s.down } : { key, down: key === "rated" || key === "price" }));
  const head = (key: SortKey, label: ReactNode, right = false, title?: string) => (
    <button
      type="button"
      className={`colbtn${right ? " r" : ""}`}
      title={title}
      aria-pressed={sort.key === key}
      aria-label={`Sort by ${typeof label === "string" ? label : "rank"}${sort.key === key ? (sort.down ? ", now descending" : ", now ascending") : ""}`}
      onClick={() => sortBy(key)}
    >
      {label}
      <span className="arrow" aria-hidden="true">{sort.key === key ? (sort.down ? "▼" : "▲") : ""}</span>
    </button>
  );

  // One controller for every request this list makes. Leaving the list cancels them and forgets what was asked.
  useEffect(() => {
    const controller = new AbortController();
    abort.current = controller;
    return () => {
      controller.abort();
      asked.current = new Set();
      askedPay.current = new Set();
      askedReach.current = new Set();
    };
  }, []);

  // Track which rows are on screen, once scrolling settles.
  useEffect(() => {
    const el = rowsEl.current;
    if (!fill || !el) return;
    let timer = 0;
    const measure = () => {
      const from = Math.max(0, Math.floor(el.scrollTop / ROW));
      const to = Math.ceil((el.scrollTop + el.clientHeight) / ROW) + AHEAD;
      setRange((r) => (r.from === from && r.to === to ? r : { from, to }));
    };
    const settle = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(measure, 250);
    };
    measure();
    el.addEventListener("scroll", settle, { passive: true });
    window.addEventListener("resize", settle);
    return () => {
      window.clearTimeout(timer);
      el.removeEventListener("scroll", settle);
      window.removeEventListener("resize", settle);
    };
  }, [fill, apps.length]);

  // Translate the rows on screen. Answers stream back one row at a time and queue up in `ready`.
  useEffect(() => {
    order.current = apps.map((a) => a.id);
    if (!translate) return;
    const wanted = apps.slice(range.from, range.to).filter((a) => !asked.current.has(a.id) && !known?.[a.id]);
    if (wanted.length === 0) return;
    const signal = abort.current?.signal;
    for (const a of wanted) asked.current.add(a.id);
    setInFlight((n) => n + 1);
    streamPost(
      "/api/translate",
      { kind: "feed", country: countryCode, items: wanted.map((a) => ({ id: a.id, name: a.name, summary: a.summary })) },
      (e) => {
        if (typeof e.id === "number" && typeof e.name === "string") ready.current.set(e.id, e as unknown as FeedLine);
      },
      signal,
    )
      .catch((err: Error) => {
        if (!signal?.aborted) onTranslateError?.(err.message);
      })
      .finally(() => {
        setInFlight((n) => n - 1);
        if (signal?.aborted) return;
        // Anything asked for but not answered can be asked for again.
        for (const a of wanted) if (!ready.current.has(a.id)) asked.current.delete(a.id);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [translate, apps, countryCode, range]);

  // Read how the apps on screen charge. A failure here is quiet: the line just stays empty.
  useEffect(() => {
    const wanted = apps.slice(range.from, range.to).filter((a) => !askedPay.current.has(a.id));
    if (wanted.length === 0) return;
    const signal = abort.current?.signal;
    for (const a of wanted) askedPay.current.add(a.id);
    streamPost(
      "/api/translate",
      { kind: "pay", country: countryCode, items: wanted.map((a) => a.id) },
      (e) => {
        if (typeof e.id === "number" && e.pay) readyPay.current.set(e.id, e.pay as PayInfo);
      },
      signal,
    ).catch(() => {
      if (signal?.aborted) return;
      for (const a of wanted) if (!readyPay.current.has(a.id)) askedPay.current.delete(a.id);
    });
  }, [apps, countryCode, range]);

  // Read how many people each app on screen has reached. Quiet on failure, like the payment line.
  useEffect(() => {
    const wanted = apps.slice(range.from, range.to).filter((a) => !askedReach.current.has(a.id));
    if (wanted.length === 0) return;
    const signal = abort.current?.signal;
    for (const a of wanted) askedReach.current.add(a.id);
    streamPost(
      "/api/translate",
      { kind: "reach", country: countryCode, items: wanted.map((a) => a.id) },
      (e) => {
        if (typeof e.id === "number" && e.reach) readyReach.current.set(e.id, e.reach as Reach);
      },
      signal,
    ).catch(() => {
      if (signal?.aborted) return;
      for (const a of wanted) if (!readyReach.current.has(a.id)) askedReach.current.delete(a.id);
    });
  }, [apps, countryCode, range]);

  // Reveal queued answers a few at a time, top of the list first, so it fills in like a picture loading.
  useEffect(() => {
    const timer = window.setInterval(() => {
      const queue = ready.current;
      if (queue.size === 0) return;
      const next = order.current.filter((id) => queue.has(id)).slice(0, queue.size > 12 ? 2 : 1);
      const batch = next.length > 0 ? next : [...queue.keys()].slice(0, 4);
      const add: Record<string, FeedLine> = {};
      for (const id of batch) {
        add[id] = queue.get(id) as FeedLine;
        queue.delete(id);
      }
      setLines((prev) => ({ ...prev, ...add }));
    }, 70);
    const payTimer = window.setInterval(() => {
      const queue = readyPay.current;
      if (queue.size === 0) return;
      const id = order.current.find((i) => queue.has(i)) ?? [...queue.keys()][0];
      const info = queue.get(id) as PayInfo;
      queue.delete(id);
      setPay((prev) => ({ ...prev, [id]: info }));
    }, 90);
    const reachTimer = window.setInterval(() => {
      const queue = readyReach.current;
      if (queue.size === 0) return;
      const id = order.current.find((i) => queue.has(i)) ?? [...queue.keys()][0];
      const info = queue.get(id) as Reach;
      queue.delete(id);
      setReach((prev) => ({ ...prev, [id]: info }));
    }, 90);
    return () => {
      window.clearInterval(timer);
      window.clearInterval(payTimer);
      window.clearInterval(reachTimer);
    };
  }, []);

  const lang = country(countryCode).lang;
  const lineFor = (a: FeedApp): FeedLine | undefined => (translate ? (known?.[a.id] ?? lines[a.id]) : undefined);
  const inView = apps.slice(range.from, range.to);
  const inViewDone = inView.filter((a) => lineFor(a)).length;
  const translating = translate && (inFlight > 0 || inViewDone < inView.filter((a) => asked.current.has(a.id) || known?.[a.id]).length);

  return (
    <div className={`applist${fill ? " fill" : ""}`}>
      <div className="cols">
        {head("rank", "#", true)}
        <span />
        {head("name", heading)}
        {head("genre", "Category")}
        {head("price", "Price and payment", true)}
        {head("rated", "Rated by · reach", true, "How many people have rated the app in this country’s store and their average. Under it: downloads the developer states, or an estimate marked est.")}
        {head("last", last?.header ?? "In the US")}
      </div>

      <div className="loadbar" data-on={translating} aria-hidden="true">
        <span style={{ width: `${inView.length ? Math.round((inViewDone / inView.length) * 100) : 0}%` }} />
      </div>

      <span className="sr-only" role="status">
        {translating ? "Translating app names into English" : ""}
      </span>

      <div className="rows" ref={rowsEl}>
        {children}
        {apps.map((a) => {
          const line = lineFor(a);
          // Lines known up front are simply there; only ones that arrive get the wipe.
          const state = line ? (known?.[a.id] ? undefined : "arrived") : translate && asked.current.has(a.id) ? "pending" : undefined;
          const second = sub?.(a) ?? line?.line ?? a.developer;
          return (
            <button key={a.id} id={anchor?.(a)} className="row" data-state={state} aria-current={a.id === selected} onClick={() => onSelect(a.id)}>
              <span className="rank num">{a.rank}</span>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="icon" src={a.icon} width={40} height={40} alt="" loading="lazy" />
              <span className="txt" style={{ minWidth: 0 }}>
                <span className="name truncate" style={{ display: "block" }}>
                  {line ? line.name : <span lang={lang}>{a.name}</span>}
                  {line && (line.name !== a.name || line.reading) && (
                    <span className="orig">
                      {line.name !== a.name && <span lang={lang}>{a.name}</span>}
                      {line.name !== a.name && line.reading ? " · " : ""}
                      {line.reading}
                    </span>
                  )}
                </span>
                <span className="sub truncate" style={{ display: "block" }} title={second} lang={second === a.developer ? lang : undefined}>
                  {second}
                </span>
              </span>
              <span className="sub truncate">{a.genre}</span>
              <span className="r num price">
                <span className="truncate" style={{ display: "block" }}>
                  {a.price === "Free" ? <span className="muted">Free</span> : a.price || <span className="muted">unknown</span>}
                  {a.priceUsd ? <span className="muted"> · {usd(a.priceUsd)}</span> : null}
                </span>
                {pay[a.id] ? (
                  <span className="sub truncate arrive" title="Worked out from the app’s in-app purchase list. Dollar figures use today’s rate.">
                    {payLabel(pay[a.id], a.price === "Free")}
                  </span>
                ) : (
                  <span className="sub">&nbsp;</span>
                )}
              </span>
              <span className="r num reach">
                <span style={{ display: "block" }}>
                  <b>{a.ratingCount === null ? <span className="muted">unknown</span> : compact(a.ratingCount)}</b>
                  {a.rating !== null && <span className="muted"> · {stars(a.rating)}★</span>}
                </span>
                {reach[a.id] && reachLabel(reach[a.id]) ? (
                  <span className="sub truncate arrive" style={{ display: "block" }} title={reachNote(reach[a.id])}>
                    {reachLabel(reach[a.id])}
                    {reach[a.id].claimed ? "" : " est."}
                  </span>
                ) : (
                  <span className="sub" style={{ display: "block" }}>&nbsp;</span>
                )}
              </span>
              <span>{last ? last.render(a) : <UsStatus app={a} />}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
