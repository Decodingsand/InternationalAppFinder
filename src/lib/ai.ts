// One place for every AI call. The provider is a setting: DeepSeek (or any OpenAI-style provider,
// see ai-open.ts) when its key is in .env.local, otherwise Claude, whose credentials resolve from
// the environment (ANTHROPIC_API_KEY, or an `ant auth login` profile).
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { z } from "zod";
import { AiError } from "./ai-error";
import { askOpen, providerName, researchOpen, streamTextOpen, studyModelName, type OpenContent } from "./ai-open";
import { tracked, type CallHandle } from "./calls";
import { recordUsage } from "./usage";

export { AiError };
const open = providerName !== "anthropic";

/** Content written as Claude blocks, reshaped for the OpenAI-style API: text stays text, an image becomes its address. */
function toOpen(content: string | readonly { type: string; text?: string; source?: unknown }[]): OpenContent {
  if (typeof content === "string") return content;
  const parts: Exclude<OpenContent, string> = [];
  for (const block of content) {
    const url = (block.source as { url?: string } | undefined)?.url;
    if (block.type === "text" && block.text) parts.push({ type: "text", text: block.text });
    else if (block.type === "image" && url) parts.push({ type: "image_url", image_url: { url } });
  }
  return parts;
}

const MODEL = process.env.FINDER_MODEL || "claude-opus-5-5";
// Translation is simple, high-volume work, so it runs on the small fast model.
const FAST_MODEL = process.env.FINDER_FAST_MODEL || "claude-haiku-5-5";
// If the model declines a request, the API re-runs it on a fallback model inside the same call.
const FALLBACK_BETA = "server-side-fallback-2026-07-01";

/** Which model writes studies, for the record kept on each study. */
export const studyModel = (): string => (open ? studyModelName() : `${MODEL} via Claude`);

let client: Anthropic | null = null;
function anthropic(): Anthropic {
  return (client ??= new Anthropic());
}

function explain(err: unknown): AiError {
  if (err instanceof AiError) return err;
  if (err instanceof Anthropic.AuthenticationError) {
    return new AiError("Claude credentials are missing or expired. Run `ant auth login`, or set ANTHROPIC_API_KEY in .env.local, then restart.");
  }
  if (err instanceof Anthropic.APIConnectionError) return new AiError("Lost the connection to Claude. Resume to try again.");
  if (err instanceof Anthropic.RateLimitError) return new AiError("Claude rate limit reached. Wait a minute and resume.");
  // Billing problems arrive as a plain 400 with no dedicated error class, so the message is the only signal.
  if (err instanceof Anthropic.BadRequestError && /credit balance/i.test(err.message)) {
    return new AiError("The Claude API account is out of credit. Add credit at console.anthropic.com (Plans & Billing), then try again.");
  }
  if (err instanceof Anthropic.APIError) return new AiError(`Claude API error ${err.status ?? ""}: ${err.message}`);
  if (err instanceof Error && /credential|api.?key|auth/i.test(err.message)) {
    return new AiError("No Claude credentials found. Run `ant auth login`, or set ANTHROPIC_API_KEY in .env.local, then restart.");
  }
  return new AiError(err instanceof Error ? err.message : "Claude request failed");
}

/** Reports a Claude stream's progress on the study page: connected, thinking, writing, and how much text so far. */
function follow(call: CallHandle) {
  let chars = 0;
  return (event: Anthropic.Beta.Messages.BetaRawMessageStreamEvent) => {
    if (event.type === "message_start") call.set({ state: "running", detail: "connected, waiting for the first words" });
    if (event.type !== "content_block_delta") return;
    if (event.delta.type === "thinking_delta") return call.set({ detail: "thinking" });
    const piece = event.delta.type === "text_delta" ? event.delta.text : event.delta.type === "input_json_delta" ? event.delta.partial_json : "";
    if (piece) call.set({ detail: "writing", chars: (chars += piece.length) });
  };
}

const tokens = (u: { input_tokens?: number | null; output_tokens?: number | null }) => ({ tokensIn: u.input_tokens ?? 0, tokensOut: u.output_tokens ?? 0 });

type Effort = "low" | "medium" | "high";
type Content = string | Anthropic.Beta.Messages.BetaContentBlockParam[];

/** Asks for an answer that must match `schema`. Throws AiError with a message fit to show the user. */
export async function ask<S extends z.ZodType>(opts: {
  /** which feature is asking, for the usage record */
  what: string;
  schema: S;
  system: string;
  user: Content;
  effort?: Effort;
}): Promise<z.infer<S>> {
  if (open) return askOpen({ ...opts, user: toOpen(opts.user) });
  return tracked({ kind: "ai", what: opts.what.replace(/^study: /, ""), target: `${MODEL} via Claude` }, async (call) => {
    try {
      // Streamed, because mining hundreds of reviews runs for minutes and an idle connection gets dropped.
      const message = await anthropic()
        .beta.messages.stream({
          model: MODEL,
          max_tokens: 32000,
          betas: [FALLBACK_BETA],
          fallbacks: "default",
          system: opts.system,
          messages: [{ role: "user", content: opts.user }],
          output_config: { effort: opts.effort ?? "medium", format: betaZodOutputFormat(opts.schema) },
        })
        .on("streamEvent", follow(call))
        .finalMessage();
      recordUsage(opts.what, message.model, message.usage);
      call.set({ target: `${message.model} via Claude`, ...tokens(message.usage) });
      if (message.stop_reason === "refusal") throw new AiError("Claude declined this request.");
      if (message.stop_reason === "max_tokens") throw new AiError("Claude's answer was cut off before it finished.");
      if (message.parsed_output === null) throw new AiError("Claude's answer did not match the expected shape.");
      return message.parsed_output as z.infer<S>;
    } catch (err) {
      throw explain(err);
    }
  });
}

/**
 * Plain text from the fast model, handed over piece by piece as it is written.
 * Used for translation, where the reader should see words arrive instead of waiting for the whole answer.
 */
export async function streamText(opts: {
  what: string;
  system: string;
  user: string | Anthropic.Messages.ContentBlockParam[];
  maxTokens?: number;
  signal?: AbortSignal;
  onText: (delta: string) => void;
}): Promise<string> {
  if (open) return streamTextOpen({ ...opts, user: toOpen(opts.user) });
  try {
    const stream = anthropic().messages.stream(
      {
        model: FAST_MODEL,
        max_tokens: opts.maxTokens ?? 4000,
        // Thinking is on by default and adds seconds before the first word; translation does not need it.
        thinking: { type: "disabled" },
        system: opts.system,
        messages: [{ role: "user", content: opts.user }],
      },
      { signal: opts.signal },
    );
    stream.on("text", (delta) => opts.onText(delta));
    const message = await stream.finalMessage();
    recordUsage(opts.what, message.model, message.usage);
    if (message.stop_reason === "refusal") throw new AiError("Claude declined this request.");
    return message.content.map((b) => (b.type === "text" ? b.text : "")).join("");
  } catch (err) {
    throw explain(err);
  }
}

export interface WebResearch {
  text: string;
  sources: { url: string; title: string }[];
}

/** Lets the model search the web and report in prose. The sources it actually retrieved come back alongside. */
export async function research(what: string, system: string, user: string, maxSearches = 6): Promise<WebResearch> {
  if (open) return researchOpen(what, system, user);
  try {
    const messages: Anthropic.Beta.Messages.BetaMessageParam[] = [{ role: "user", content: user }];
    const sources = new Map<string, string>();
    let text = "";
    // A long server-side search can pause; sending the turn back resumes it.
    for (let round = 0; round < 4; round++) {
      const message = await tracked(
        { kind: "ai", what: what.replace(/^study: /, "") + (round ? ` (continued, part ${round + 1})` : ""), target: `${MODEL} via Claude, with web search` },
        async (call) => {
          const reply = await anthropic()
            .beta.messages.stream({
              model: MODEL,
              max_tokens: 16000,
              betas: [FALLBACK_BETA],
              fallbacks: "default",
              system,
              messages,
              tools: [{ type: "web_search_20260209", name: "web_search", max_uses: maxSearches }],
              output_config: { effort: "medium" },
            })
            .on("streamEvent", follow(call))
            .finalMessage();
          call.set(tokens(reply.usage));
          return reply;
        },
      );
      recordUsage(what, message.model, message.usage);
      for (const block of message.content) {
        if (block.type === "text") text += block.text;
        // On success `content` is a list of results; on failure it is a single error object.
        if (block.type === "web_search_tool_result" && Array.isArray(block.content)) {
          for (const result of block.content) {
            if (result.type === "web_search_result") sources.set(result.url, result.title);
          }
        }
      }
      if (message.stop_reason === "refusal") throw new AiError("Claude declined the web research request.");
      if (message.stop_reason !== "pause_turn") break;
      messages.push({ role: "assistant", content: message.content as Anthropic.Beta.Messages.BetaContentBlockParam[] });
    }
    return { text, sources: [...sources].map(([url, title]) => ({ url, title })) };
  } catch (err) {
    throw explain(err);
  }
}
