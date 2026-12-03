// On-demand translation for the feed and the app profile.
// Every function reports results through `emit` as they are written, so the page can fill in
// piece by piece. Finished results are cached on disk, so each app is translated once.
import { streamText } from "./ai";
import { country } from "./countries";
import { cacheGetMany, cachePutMany } from "./db";
import { lookupApps } from "./store";

export type Emit = (event: Record<string, unknown>) => void;

export interface FeedLine {
  name: string;
  line: string;
  /** the original name in Latin letters; empty when it already is */
  reading?: string;
}

export interface TranslatedListing {
  name: string;
  reading: string;
  culturalNote: string;
  description: string;
}

export interface ScreenLine {
  original: string;
  english: string;
  /** centre of the text in its image, percent from the left and top edges */
  x: number;
  y: number;
}

export interface TranslatedScreen {
  url: string;
  shows: string;
  lines: ScreenLine[];
}

const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/** Feeds streamed text in, calls back once per complete line that holds a JSON object. */
function jsonLines(onObject: (o: Record<string, unknown>) => void) {
  let buffer = "";
  const take = (raw: string) => {
    const line = raw.trim();
    if (!line.startsWith("{")) return;
    try {
      onObject(JSON.parse(line) as Record<string, unknown>);
    } catch {
      // A malformed line is skipped; the app it belonged to stays untranslated and is asked for again later.
    }
  };
  return {
    push(delta: string) {
      buffer += delta;
      let end: number;
      while ((end = buffer.indexOf("\n")) >= 0) {
        take(buffer.slice(0, end));
        buffer = buffer.slice(end + 1);
      }
    },
    end() {
      take(buffer);
      buffer = "";
    },
  };
}

const READING = "the original name spelled in Latin letters so an English speaker can say it and search for it (romaji, pinyin and so on), with no explanation or brackets; empty string if the name is already in Latin letters";

type FeedItem = { id: number; name: string; summary: string };
// Small batches run side by side, so the first rows arrive within a second or two.
const FEED_BATCH = 8;

export async function translateFeed(countryCode: string, items: FeedItem[], emit: Emit, signal?: AbortSignal): Promise<void> {
  const key = (id: number) => `${countryCode}:${id}`;
  const have = await cacheGetMany<FeedLine>("feed-lines", items.map((i) => key(i.id)));
  for (const i of items) if (key(i.id) in have) emit({ id: i.id, ...have[key(i.id)] });

  const missing = items.filter((i) => !(key(i.id) in have));
  const batches: FeedItem[][] = [];
  for (let i = 0; i < missing.length; i += FEED_BATCH) batches.push(missing.slice(i, i + FEED_BATCH));
  const fresh: Record<string, FeedLine> = {};
  const system =
    `You translate App Store listings from ${country(countryCode).name} for an American who reads only English. ` +
    `For each app given, in the order given, write exactly one line of JSON and nothing else (no code fences, no commentary):\n` +
    `{"id": <the id>, "name": "<the name in English: translate by meaning, keep brand names as they are>", "reading": "<${READING}>", "line": "<one plain English line, under 16 words: what the app does and for whom>"}`;
  try {
    const results = await Promise.allSettled(
      batches.map(async (batch) => {
        const ids = new Set(batch.map((b) => b.id));
        const lines = jsonLines((o) => {
          const id = Number(o.id);
          if (!ids.has(id) || !text(o.name)) return;
          const line: FeedLine = { name: text(o.name), line: text(o.line), reading: text(o.reading) };
          fresh[key(id)] = line;
          emit({ id, ...line });
        });
        await streamText({
    what: "translate: feed names",
          system,
          signal,
          user: JSON.stringify(batch.map((b) => ({ id: b.id, name: b.name, about: b.summary.replace(/\s+/g, " ").slice(0, 300) }))),
          onText: lines.push,
        });
        lines.end();
      }),
    );
    const failed = results.find((r) => r.status === "rejected");
    if (failed && !signal?.aborted) throw failed.reason;
  } finally {
    // Whatever arrived is kept, even if another batch failed or the reader moved on.
    if (Object.keys(fresh).length > 0) await cachePutMany("feed-lines", fresh);
  }
}

const BREAK = "=====";

/** Events: `{ name, reading, culturalNote }` once, then `{ text }` pieces of the English description. */
export async function translateListing(countryCode: string, appId: number, emit: Emit, signal?: AbortSignal): Promise<boolean> {
  const app = (await lookupApps([appId], countryCode)).get(appId);
  if (!app) return false;
  const key = `${countryCode}:${appId}:${app.version ?? ""}`;
  const saved = (await cacheGetMany<TranslatedListing>("listings-2", [key]))[key];
  if (saved) {
    emit({ name: saved.name, reading: saved.reading, culturalNote: saved.culturalNote });
    emit({ text: saved.description });
    return true;
  }

  const head = { name: app.name, reading: "", culturalNote: "" };
  let all = "";
  let sent = -1; // -1 until the header has been read; then how much of the description has gone out
  const flush = () => {
    if (sent < 0) {
      const at = all.indexOf(`\n${BREAK}`);
      // Wait for the whole divider line before reading the header.
      const bodyAt = at < 0 ? -1 : all.indexOf("\n", at + 1);
      if (bodyAt < 0) return;
      for (const line of all.slice(0, at).split("\n")) {
        const [, label, value] = /^(NAME|READING|NOTE):\s*(.*)$/.exec(line.trim()) ?? [];
        if (label === "NAME" && value) head.name = value.trim();
        if (label === "READING") head.reading = value.trim();
        if (label === "NOTE") head.culturalNote = value.trim();
      }
      emit({ ...head });
      // Fold the header away so `all` holds only the description from here on.
      all = all.slice(bodyAt + 1).replace(/^\s+/, "");
      sent = 0;
    }
    if (all.length > sent) {
      emit({ text: all.slice(sent) });
      sent = all.length;
    }
  };
  await streamText({
    what: "translate: description",
    signal,
    maxTokens: 8000,
    system:
      `You translate an App Store listing from ${country(countryCode).name} into English for an American product researcher who reads only English. ` +
      `Translate by meaning. Do not add or drop claims. Reply in exactly this layout and nothing else:\n` +
      `NAME: <the name in English: translate by meaning, keep brand names as they are>\n` +
      `READING: <${READING}; leave blank if so>\n` +
      `NOTE: <one or two sentences on anything an American would not understand without context; leave blank if nothing>\n` +
      `${BREAK}\n` +
      `<the full description in English, keeping the paragraph breaks>`,
    user: JSON.stringify({ name: app.name, description: app.description }),
    onText: (delta) => {
      all += delta;
      flush();
    },
  });
  if (sent < 0) {
    // The layout was not followed, so treat everything as the description.
    emit({ ...head });
    emit({ text: all });
  }
  const description = all.trim();
  if (description) await cachePutMany<TranslatedListing>("listings-2", { [key]: { ...head, description } });
  return true;
}

export const MAX_SCREENS = 5;

/** Events per screenshot, by position: `{ screen, shows }`, `{ screen, line }` for each piece of text, then `{ screen, done }`. */
export async function translateScreens(countryCode: string, appId: number, emit: Emit, signal?: AbortSignal): Promise<boolean> {
  const app = (await lookupApps([appId], countryCode)).get(appId);
  if (!app) return false;
  const urls = app.screenshots.slice(0, MAX_SCREENS);
  const key = `${countryCode}:${appId}:${app.version ?? ""}`;
  const saved = (await cacheGetMany<TranslatedScreen[]>("screens-2", [key]))[key];
  if (saved) {
    saved.forEach((s, screen) => {
      emit({ screen, shows: s.shows });
      for (const line of s.lines) emit({ screen, line });
      emit({ screen, done: true });
    });
    return true;
  }

  const system =
    `This is an App Store screenshot of an app from ${country(countryCode).name}. Read the visible text and translate it into English for an American who reads only English. ` +
    `Keep marketing captions and the main interface labels; skip tiny or repeated text. Only report text you can actually read. ` +
    `Write one line of JSON per item and nothing else (no code fences, no commentary). First line:\n` +
    `{"shows": "<one English sentence: what this screen is for>"}\n` +
    `Then at most 8 lines, top to bottom, one per piece of text:\n` +
    `{"x": <centre of the text, percent from the left edge of the image, 0-100>, "y": <percent from the top edge, 0-100>, "original": "<the text as written>", "english": "<its meaning in English>"}`;
  // One request per image, side by side, so each screenshot fills in on its own.
  const results = await Promise.allSettled(
    urls.map(async (url, screen): Promise<TranslatedScreen> => {
      const out: TranslatedScreen = { url, shows: "", lines: [] };
      const lines = jsonLines((o) => {
        if (text(o.shows)) {
          out.shows = text(o.shows);
          emit({ screen, shows: out.shows });
        } else if (text(o.english) && out.lines.length < 8) {
          const line: ScreenLine = { original: text(o.original), english: text(o.english), x: Number(o.x), y: Number(o.y) };
          out.lines.push(line);
          emit({ screen, line });
        }
      });
      await streamText({
    what: "translate: screenshot",
        system,
        signal,
        maxTokens: 2000,
        user: [
          { type: "image", source: { type: "url", url } },
          { type: "text", text: `App: ${app.name}. Screenshot ${screen + 1} of ${urls.length}.` },
        ],
        onText: lines.push,
      });
      lines.end();
      emit({ screen, done: true });
      return out;
    }),
  );
  const failed = results.find((r) => r.status === "rejected");
  if (failed) {
    if (!signal?.aborted) throw failed.reason;
    return true;
  }
  await cachePutMany<TranslatedScreen[]>("screens-2", { [key]: results.map((r) => (r as PromiseFulfilledResult<TranslatedScreen>).value) });
  return true;
}
