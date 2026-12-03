// File-backed storage under ./data. Small JSON files are enough for a single-user local tool,
// and they keep the term dictionary and rating history readable outside the app.
import { promises as fs } from "node:fs";
import path from "node:path";
import type { Study, StudySummary } from "./types";

const ROOT = path.join(process.cwd(), "data");

async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await fs.readFile(path.join(ROOT, file), "utf8")) as T;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return fallback;
    throw err;
  }
}

// Writes go through a per-file queue so overlapping saves cannot interleave, and land via
// rename so a crash mid-write cannot leave a half-written file.
const queues = new Map<string, Promise<unknown>>();

function writeJson(file: string, value: unknown): Promise<void> {
  const target = path.join(ROOT, file);
  const run = async () => {
    await fs.mkdir(path.dirname(target), { recursive: true });
    const tmp = `${target}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(value, null, 1));
    await fs.rename(tmp, target);
  };
  const next = (queues.get(file) ?? Promise.resolve()).then(run, run);
  queues.set(file, next);
  return next;
}

async function update<T>(file: string, fallback: T, change: (current: T) => T): Promise<void> {
  const run = async () => {
    const target = path.join(ROOT, file);
    const current = await readJson(file, fallback);
    await fs.mkdir(path.dirname(target), { recursive: true });
    const tmp = `${target}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(change(current), null, 1));
    await fs.rename(tmp, target);
  };
  const next = (queues.get(file) ?? Promise.resolve()).then(run, run);
  queues.set(file, next);
  return next;
}

// ---- studies

const studyFile = (id: string) => `studies/${id}.json`;

export function isStudyId(id: string): boolean {
  return /^[a-z0-9]{6,24}$/.test(id);
}

export async function saveStudy(study: Study): Promise<void> {
  study.updatedAt = new Date().toISOString();
  await writeJson(studyFile(study.id), study);
}

export async function loadStudy(id: string): Promise<Study | null> {
  if (!isStudyId(id)) return null;
  return readJson<Study | null>(studyFile(id), null);
}

export async function deleteStudy(id: string): Promise<void> {
  if (!isStudyId(id)) return;
  await fs.rm(path.join(ROOT, studyFile(id)), { force: true });
}

export async function listStudies(): Promise<StudySummary[]> {
  let names: string[];
  try {
    names = await fs.readdir(path.join(ROOT, "studies"));
  } catch {
    return [];
  }
  const studies = await Promise.all(
    names.filter((n) => n.endsWith(".json")).map((n) => loadStudy(n.slice(0, -5))),
  );
  return studies
    .filter((s): s is Study => s !== null)
    .map((s) => ({
      id: s.id,
      createdAt: s.createdAt,
      country: s.country,
      need: s.need || s.input,
      status: s.status,
      total: s.rating?.total ?? null,
      confidence: s.rating?.confidence,
    }))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

// ---- rating-count history (our own momentum signal; needs time to become useful)

export interface Snapshot {
  d: string;
  n: number;
  r: number | null;
}

type History = Record<string, Snapshot[]>;

export async function recordRatings(
  countryCode: string,
  apps: { id: number; ratingCount: number | null; rating: number | null }[],
): Promise<void> {
  const today = new Date().toISOString().slice(0, 10);
  const rows = apps.filter((a) => a.ratingCount !== null);
  if (rows.length === 0) return;
  await update<History>(`history/${countryCode}.json`, {}, (history) => {
    for (const app of rows) {
      const series = (history[app.id] ??= []);
      const last = series[series.length - 1];
      const point = { d: today, n: app.ratingCount as number, r: app.rating };
      if (last?.d === today) series[series.length - 1] = point;
      else series.push(point);
    }
    return history;
  });
}

export async function ratingHistory(countryCode: string, appId: number): Promise<Snapshot[]> {
  const history = await readJson<History>(`history/${countryCode}.json`, {});
  return history[appId] ?? [];
}

// ---- translation cache

export async function cached<T>(bucket: string, key: string, make: () => Promise<T>): Promise<T> {
  const file = `cache/${bucket}.json`;
  const store = await readJson<Record<string, T>>(file, {});
  if (key in store) return store[key];
  const value = await make();
  await update<Record<string, T>>(file, {}, (current) => ({ ...current, [key]: value }));
  return value;
}

export async function cacheGetMany<T>(bucket: string, keys: string[]): Promise<Record<string, T>> {
  const store = await readJson<Record<string, T>>(`cache/${bucket}.json`, {});
  const out: Record<string, T> = {};
  for (const k of keys) if (k in store) out[k] = store[k];
  return out;
}

/** Every entry in a bucket. */
export async function cacheAll<T>(bucket: string): Promise<Record<string, T>> {
  return readJson<Record<string, T>>(`cache/${bucket}.json`, {});
}

export async function cachePutMany<T>(bucket: string, entries: Record<string, T>): Promise<void> {
  await update<Record<string, T>>(`cache/${bucket}.json`, {}, (current) => ({ ...current, ...entries }));
}

// ---- term dictionary: need -> the words locals use, per country. Grows with every study.

export interface DictionaryEntry {
  need: string;
  country: string;
  studyId: string;
  date: string;
  terms: { term: string; reading: string; meaning: string; sameJob: number | null }[];
}

export async function addToDictionary(entry: DictionaryEntry): Promise<void> {
  await update<DictionaryEntry[]>("dictionary.json", [], (all) => [
    ...all.filter((e) => e.studyId !== entry.studyId),
    entry,
  ]);
}
