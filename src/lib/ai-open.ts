// The AI layer for every provider other than Claude, over plain HTTP.
// - Replicate: its own predictions API. Translation and other high-volume work uses openai/gpt-5-nano, the
//   cheapest model there that reads both text and images ($0.05 in, $0.40 out per million tokens). Study steps
//   use openai/gpt-5-mini ($0.25 in, $2 out). Prices read from replicate.com on 2026-12-01.
// - DeepSeek, and any other provider with an OpenAI-style chat API (FINDER_BASE_URL and FINDER_API_KEY).
// Facts about each API below were read from the providers' own docs and model schemas on 2026-12-01.
import * as z from "zod";
import { AiError } from "./ai-error";
import { tracked, type CallHandle } from "./calls";
import { recordUsage } from "./usage";

interface Provider {
  name: string;
  base: string;
  key: string | undefined;
  keyEnv: string;
  billing: string;
  /** model for study steps, and for translation and other high-volume work */
  model: string;
  fast: string;
  /** takes `thinking: { type }` to switch reasoning on and off */
  thinkingSwitch: boolean;
  /** the provider's own server-side web search tool, if it has one */
  webTool: Record<string, unknown> | null;
}

/** Which backend is in use. DeepSeek is chosen by setting its key; nothing else needs changing. */
const NAMES = ["anthropic", "replicate", "deepseek", "custom"] as const;
type ProviderName = (typeof NAMES)[number];
export const providerName: ProviderName = NAMES.includes(process.env.FINDER_PROVIDER as ProviderName)
  ? (process.env.FINDER_PROVIDER as ProviderName)
  : process.env.REPLICATE_API_TOKEN
    ? "replicate"
    : process.env.DEEPSEEK_API_KEY
      ? "deepseek"
      : process.env.FINDER_BASE_URL
        ? "custom"
        : "anthropic";

/** FINDER_REASONING=off runs study steps with no reasoning: the fastest setting, at some cost in judgment. */
const REASONING = process.env.FINDER_REASONING;

/** The study model and where it runs, as shown on a study. */
export function studyModelName(): string {
  const p = provider();
  return `${p.model} via ${p.name}${REASONING === "off" ? ", reasoning off" : ""}`;
}

function provider(): Provider {
  if (providerName === "custom") {
    const model = process.env.FINDER_MODEL ?? "";
    return {
      name: "the model provider",
      base: (process.env.FINDER_BASE_URL ?? "").replace(/\/$/, ""),
      key: process.env.FINDER_API_KEY,
      keyEnv: "FINDER_API_KEY",
      billing: "your provider's billing page",
      model,
      fast: process.env.FINDER_FAST_MODEL || model,
      thinkingSwitch: false,
      webTool: null,
    };
  }
  if (providerName === "replicate") {
    return {
      name: "Replicate",
      base: "https://api.replicate.com/v1",
      key: process.env.REPLICATE_API_TOKEN,
      keyEnv: "REPLICATE_API_TOKEN",
      billing: "replicate.com/account/billing",
      // Study steps judge and group, which the smallest model did badly in testing, so they use the next size up.
      model: process.env.FINDER_MODEL || "openai/gpt-5-mini",
      fast: process.env.FINDER_FAST_MODEL || "openai/gpt-5-nano",
      thinkingSwitch: false,
      webTool: null,
    };
  }
  return {
    name: "DeepSeek",
    base: "https://api.deepseek.com",
    key: process.env.DEEPSEEK_API_KEY,
    keyEnv: "DEEPSEEK_API_KEY",
    billing: "platform.deepseek.com",
    // The Flash model is the cheap one and the only one that reads images.
    model: process.env.FINDER_MODEL || "deepseek-flash",
    fast: process.env.FINDER_FAST_MODEL || "deepseek-flash",
    thinkingSwitch: true,
    webTool: { type: "deepseek_web_search" },
  };
}

type Part = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };
export type OpenContent = string | Part[];

interface Usage {
  prompt_tokens?: number;
  completion_tokens?: number;
  prompt_cache_hit_tokens?: number;
  prompt_tokens_details?: { cached_tokens?: number };
  completion_tokens_details?: { reasoning_tokens?: number };
}

interface ChatRequest {
  /** added to the call's name on the study page, e.g. to mark a second try */
  callNote?: string;
  what: string;
  model: string;
  system: string;
  user: OpenContent;
  json?: boolean;
  /** how much reasoning to spend; left out means as little as possible */
  reason?: "low" | "medium";
  maxTokens: number;
  tools?: Record<string, unknown>[];
  signal?: AbortSignal;
  onText?: (delta: string) => void;
}

function refused(p: Provider, status: number, said: string): AiError {
  if (status === 401) return new AiError(`${p.name} rejected the API key. Check ${p.keyEnv} in .env.local, then restart.`);
  if (status === 402) return new AiError(`The ${p.name} account is out of credit. Top up at ${p.billing}, then try again.`);
  if (status === 429) return new AiError(`${p.name} rate limit reached. Wait a minute and try again.`);
  return new AiError(`${p.name} API error ${status}: ${said}`);
}

/** A rough token count for providers that report none: about four Latin characters or one CJK or Thai character per token. */
function roughTokens(text: string): number {
  const dense = (text.match(/[\u0e00-\u0e7f\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g) ?? []).length;
  return Math.ceil(dense + (text.length - dense) / 4);
}

/** One input field of a Replicate model: the values it allows, and its upper limit, where it has them. */
type Field = { enum?: string[]; maximum?: number };
const schemas = new Map<string, Promise<Record<string, Field>>>();

/**
 * The input fields a Replicate model takes, read once from the schema it publishes.
 * Models name the same things differently (system_prompt or system_instruction, max_tokens or
 * max_output_tokens, reasoning_effort or thinking_level), so the request is built from what the model lists.
 */
function fieldsOf(p: Provider, model: string, headers: Record<string, string>): Promise<Record<string, Field>> {
  let known = schemas.get(model);
  if (!known) {
    known = (async () => {
      const res = await fetch(`${p.base}/models/${model}`, { headers });
      if (!res.ok) throw refused(p, res.status, res.status === 404 ? `there is no model called ${model}` : res.statusText);
      type Prop = { enum?: string[]; maximum?: number; allOf?: { $ref?: string }[] };
      const body = (await res.json()) as { latest_version?: { openapi_schema?: { components?: { schemas?: Record<string, Prop & { properties?: Record<string, Prop> }> } } } };
      const all = body.latest_version?.openapi_schema?.components?.schemas ?? {};
      const out: Record<string, Field> = {};
      for (const [name, prop] of Object.entries(all.Input?.properties ?? {})) {
        const ref = prop.allOf?.[0]?.$ref?.split("/").pop();
        out[name] = { enum: prop.enum ?? (ref ? all[ref]?.enum : undefined), maximum: prop.maximum };
      }
      if (!("prompt" in out)) throw new AiError(`${model} on ${p.name} does not take a text prompt, so it cannot be used here.`);
      return out;
    })();
    schemas.set(model, known);
    known.catch(() => schemas.delete(model)); // a failed lookup is tried again next time
  }
  return known;
}

/** Values that mean "no reasoning" across the models Replicate hosts. */
const REASONING_OFF = ["none", "None", "minimal"];

function replicateInput(fields: Record<string, Field>, o: ChatRequest, prompt: string, images: string[]): Record<string, unknown> {
  const first = (...names: string[]) => names.find((n) => n in fields);
  const input: Record<string, unknown> = {};
  const system = first("system_prompt", "system_instruction");
  if (system) input[system] = o.system;
  // A model with no system field gets the instructions at the top of the prompt.
  input.prompt = system ? prompt : `${o.system}\n\n${prompt}`;
  const image = first("image_input", "images", "image");
  if (image && images.length) input[image] = images;
  const max = first("max_completion_tokens", "max_output_tokens", "max_tokens");
  if (max) input[max] = Math.min(o.maxTokens, fields[max].maximum ?? Infinity);
  // Reasoning adds seconds and output tokens. It is off unless the caller asks, and then at the lowest level that fits.
  for (const name of ["reasoning_effort", "thinking_level", "thinking"]) {
    const levels = fields[name]?.enum;
    if (!levels) continue;
    const on = levels.filter((v) => !REASONING_OFF.includes(v));
    const off = levels.find((v) => REASONING_OFF.includes(v));
    input[name] = !o.reason ? (off ?? on[0]) : on.includes(o.reason) ? o.reason : (on[0] ?? off);
  }
  if ("include_reasoning" in fields) input.include_reasoning = false;
  return input;
}

/**
 * One call through Replicate: create a prediction and wait for it to finish.
 * Checked on 2026-12-01 with openai/gpt-5-nano: Replicate gives no stream for it, shows no partial output
 * while it runs, and reports no token counts. So the answer arrives whole, and usage is recorded as an estimate.
 * ibm-granite/granite-4.2-8b returned an empty answer in its JSON mode, so JSON is asked for in the prompt alone.
 */
async function replicateChat(p: Provider, o: ChatRequest, call: CallHandle): Promise<string> {
  const parts = typeof o.user === "string" ? [{ type: "text" as const, text: o.user }] : o.user;
  const prompt = parts.flatMap((x) => (x.type === "text" ? [x.text] : [])).join("\n\n");
  const images = parts.flatMap((x) => (x.type === "image_url" ? [x.image_url.url] : []));
  const headers = { Authorization: `Bearer ${p.key}`, "Content-Type": "application/json" };
  type Prediction = { id?: string; status?: string; output?: string | string[] | null; error?: string | null; urls?: { get?: string }; detail?: string; metrics?: { token_input_count?: number; token_output_count?: number } };
  try {
    const input = replicateInput(await fieldsOf(p, o.model, headers), o, prompt, images);
    // No "Prefer: wait": it holds the request open, and Replicate drops the connection on a long job
    // ("other side closed") although the job still finishes. The prediction is created, then polled.
    const made = await fetch(`${p.base}/models/${o.model}/predictions`, {
      method: "POST",
      headers,
      signal: o.signal,
      body: JSON.stringify({ input }),
    });
    let prediction = (await made.json().catch(() => ({}))) as Prediction;
    if (!made.ok) throw refused(p, made.status, prediction.detail ?? made.statusText);
    // Replicate's own word for where the job is: "starting" means queued or still loading the model.
    const report = () => {
      const soFar = Array.isArray(prediction.output) ? prediction.output.join("").length : (prediction.output ?? "").length;
      call.set({
        state: prediction.status === "starting" ? "queued" : "running",
        detail: `Replicate: ${prediction.status ?? "no status"}${prediction.id ? `, job ${prediction.id}` : ""}`,
        ...(soFar ? { chars: soFar } : {}),
      });
    };
    report();
    const started = Date.now();
    let dropped = 0;
    while (prediction.status === "starting" || prediction.status === "processing") {
      if (!prediction.urls?.get) throw new AiError(`${p.name} gave no way to collect the answer.`);
      const waited = Date.now() - started;
      if (waited > 10 * 60_000) throw new AiError(`${p.name} took too long to answer.`);
      // Quick checks at first so short answers come back fast, then slower for long jobs.
      await new Promise((r) => setTimeout(r, waited < 10_000 ? 400 : 2000));
      let res: Response;
      try {
        res = await fetch(prediction.urls.get, { headers, signal: o.signal });
      } catch (err) {
        // One dropped check does not lose the job: it is still running on their side. Give up after three in a row.
        if (o.signal?.aborted || ++dropped >= 3) throw err;
        call.set({ detail: `Replicate: status check dropped (${dropped} in a row), job still running there` });
        continue;
      }
      dropped = 0;
      if (!res.ok) throw refused(p, res.status, res.statusText);
      prediction = (await res.json()) as Prediction;
      report();
    }
    if (prediction.status !== "succeeded") throw new AiError(`${p.name} could not run the model: ${prediction.error ?? prediction.status ?? "no answer"}`);
    const text = Array.isArray(prediction.output) ? prediction.output.join("") : (prediction.output ?? "");
    const counted = prediction.metrics?.token_input_count !== undefined;
    if (counted) {
      recordUsage(o.what, o.model, { input_tokens: prediction.metrics?.token_input_count ?? 0, output_tokens: prediction.metrics?.token_output_count ?? 0 });
      call.set({ chars: text.length, tokensIn: prediction.metrics?.token_input_count ?? 0, tokensOut: prediction.metrics?.token_output_count ?? 0 });
    } else {
      call.set({ chars: text.length, tokensIn: roughTokens(o.system + prompt) + images.length * 500, tokensOut: roughTokens(text), estimated: true });
      // Some models report no counts. Then each image is taken as a flat 500 tokens, a guess, and text is sized by length.
      recordUsage(o.what, o.model, { input_tokens: roughTokens(o.system + prompt) + images.length * 500, output_tokens: roughTokens(text) }, true);
    }
    if (text) o.onText?.(text);
    return text;
  } catch (err) {
    if (err instanceof AiError || o.signal?.aborted) throw err;
    // Keep the real cause: a bare "lost the connection" hides what actually went wrong.
    console.error(`[${p.name}] ${o.what} on ${o.model}`, err);
    const cause = err instanceof Error ? `${err.message}${err.cause instanceof Error ? `: ${err.cause.message}` : ""}` : String(err);
    throw new AiError(`The request to ${p.name} failed (${cause.slice(0, 200)}). Try again.`);
  }
}

/** One chat call, listed on the study step that made it. */
function chat(o: ChatRequest): Promise<string> {
  const p = provider();
  return tracked({ kind: "ai", what: o.what.replace(/^study: /, "") + (o.callNote ? ` (${o.callNote})` : ""), target: `${o.model || "no model set"} via ${p.name}` }, (call) => chatOnce(o, call));
}

/** One streamed chat call. Returns the whole text; `onText` sees it piece by piece. */
async function chatOnce(o: {
  what: string;
  model: string;
  system: string;
  user: OpenContent;
  json?: boolean;
  /** how much reasoning to spend; left out means as little as possible */
  reason?: "low" | "medium";
  maxTokens: number;
  tools?: Record<string, unknown>[];
  signal?: AbortSignal;
  onText?: (delta: string) => void;
}, call: CallHandle): Promise<string> {
  const p = provider();
  if (!p.key) throw new AiError(`No ${p.name} API key found. Put ${p.keyEnv}=your-key in .env.local, then restart.`);
  if (!p.base || !o.model) throw new AiError("The model provider is not fully set up. Set FINDER_BASE_URL and FINDER_MODEL in .env.local, then restart.");
  if (providerName === "replicate") return replicateChat(p, o, call);

  let res: Response;
  try {
    res = await fetch(`${p.base}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${p.key}`, "Content-Type": "application/json" },
      signal: o.signal,
      body: JSON.stringify({
        model: o.model,
        messages: [
          { role: "system", content: o.system },
          { role: "user", content: o.user },
        ],
        max_tokens: o.maxTokens,
        stream: true,
        stream_options: { include_usage: true },
        ...(o.json ? { response_format: { type: "json_object" } } : {}),
        // Reasoning is on by default and adds seconds and tokens; it is switched on only where asked for.
        ...(p.thinkingSwitch ? { thinking: { type: o.reason === "medium" ? "enabled" : "disabled" } } : {}),
        ...(o.tools ? { tools: o.tools } : {}),
      }),
    });
  } catch (err) {
    if (o.signal?.aborted) throw err;
    throw new AiError(`Lost the connection to ${p.name}. Try again.`);
  }
  if (!res.ok || !res.body) {
    const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
    throw refused(p, res.status, body.error?.message ?? res.statusText);
  }

  call.set({ state: "running", detail: "connected, waiting for the first words" });
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let text = "";
  let usage: Usage | null = null;
  let finish = "";
  let model = o.model;
  const take = (line: string) => {
    if (!line.startsWith("data:")) return;
    const payload = line.slice(5).trim();
    if (!payload || payload === "[DONE]") return;
    const chunk = JSON.parse(payload) as {
      model?: string;
      usage?: Usage | null;
      choices?: { delta?: { content?: string | null }; finish_reason?: string | null }[];
    };
    if (chunk.model) model = chunk.model;
    if (chunk.usage) usage = chunk.usage;
    const choice = chunk.choices?.[0];
    if (choice?.finish_reason) finish = choice.finish_reason;
    const delta = choice?.delta?.content;
    if (delta) {
      text += delta;
      call.set({ detail: "writing", chars: text.length });
      o.onText?.(delta);
    }
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let end: number;
    while ((end = buffer.indexOf("\n")) >= 0) {
      take(buffer.slice(0, end).trim());
      buffer = buffer.slice(end + 1);
    }
  }
  take(buffer.trim());

  if (usage) {
    const u = usage as Usage;
    const cached = u.prompt_cache_hit_tokens ?? u.prompt_tokens_details?.cached_tokens ?? 0;
    // Recorded in the same shape as the other backend: input excludes what was read from cache.
    recordUsage(o.what, model, {
      input_tokens: Math.max(0, (u.prompt_tokens ?? 0) - cached),
      output_tokens: u.completion_tokens ?? 0,
      cache_read_input_tokens: cached,
      output_tokens_details: { thinking_tokens: u.completion_tokens_details?.reasoning_tokens ?? 0 },
    });
    call.set({ tokensIn: u.prompt_tokens ?? 0, tokensOut: u.completion_tokens ?? 0 });
  }
  if (finish === "length") throw new AiError("The model's answer was cut off before it finished.");
  if (finish === "content_filter") throw new AiError("The model declined this request.");
  if (finish === "tool_calls") throw new AiError("The model asked for a tool this app does not run.");
  return text;
}

/** An answer that must match `schema`: asked for as JSON, checked here, and asked for once more if it does not fit. */
export async function askOpen<S extends z.ZodType>(opts: {
  what: string;
  schema: S;
  system: string;
  user: OpenContent;
  effort?: "low" | "medium" | "high";
}): Promise<z.infer<S>> {
  const p = provider();
  const system =
    `${opts.system}\n\n` +
    `Reply with a single json object and nothing else. It must match this JSON Schema exactly: the same keys, the same types, every required key present.\n` +
    JSON.stringify(z.toJSONSchema(opts.schema));
  let user = opts.user;
  for (let attempt = 0; attempt < 2; attempt++) {
    // Study steps are judgment calls, so they get some reasoning; the final rating gets more.
    const text = await chat({ what: opts.what, callNote: attempt ? "second try, the first answer did not fit" : undefined, model: p.model, system, user, json: true, reason: REASONING === "off" ? undefined : opts.effort === "high" ? "medium" : "low", maxTokens: 32000 });
    let problem: string;
    try {
      const parsed = opts.schema.safeParse(JSON.parse(text.replace(/^\s*```(?:json)?|```\s*$/g, "").trim()));
      if (parsed.success) return parsed.data as z.infer<S>;
      problem = parsed.error.message.slice(0, 800);
    } catch {
      problem = "it was not valid JSON";
    }
    const retry = `Your previous reply was rejected: ${problem}. Reply again with the corrected json object only.`;
    user = typeof user === "string" ? `${user}\n\n${retry}` : [...user, { type: "text", text: retry }];
  }
  throw new AiError("The model's answer did not match the expected shape.");
}

export async function streamTextOpen(opts: {
  what: string;
  system: string;
  user: OpenContent;
  maxTokens?: number;
  signal?: AbortSignal;
  onText: (delta: string) => void;
}): Promise<string> {
  return chat({ what: opts.what, model: provider().fast, system: opts.system, user: opts.user, maxTokens: opts.maxTokens ?? 4000, signal: opts.signal, onText: opts.onText });
}

/** Web research through the provider's own search tool. Sources are the links the report itself cites. */
export async function researchOpen(what: string, system: string, user: string): Promise<{ text: string; sources: { url: string; title: string }[] }> {
  const p = provider();
  if (!p.webTool) throw new AiError("Web search is not set up for this model provider, so the web check was skipped.");
  const text = await chat({
    what,
    model: p.model,
    system: `${system}\n\nGive the full URL of every page you rely on, right beside the claim it supports.`,
    user,
    maxTokens: 16000,
    tools: [p.webTool],
  });
  const sources = new Map<string, string>();
  for (const match of text.matchAll(/https?:\/\/[^\s)\]}>"'，。]+/g)) {
    const url = match[0].replace(/[.,;:]+$/, "");
    try {
      sources.set(url, new URL(url).hostname.replace(/^www\./, ""));
    } catch {
      // not a real link
    }
  }
  return { text, sources: [...sources].map(([url, title]) => ({ url, title })) };
}
