# Handover: International App Finder

Written 2026-12-01 at the end of a long session. Read this first, then `README.md` for the feature list.

## How Mark wants this session run

These cost real friction today. They are also saved in the project memory.

- Replies are TLDR. Result first, short.
- A question gets an answer, not a build. Offer the build in one line and wait for a go.
- He has chosen non-Anthropic models for cost. Give facts once, then build on his choice. Do not recommend a Claude model.
- No spend caps, allowances or rate limits as cost control. He rejected them.
- Answer exactly what was asked. He asked for DeepSeek prices and got every provider.
- Do not call something ready after a smoke test. Say what was and was not tested.

## State right now

- The app runs at `http://localhost:3131` with `npm run dev`. The dev server was started inside the old session, so start it again.
- Nothing is committed. Only `git init` has been run.
- `.env.local` (git-ignored) holds:
  - `REPLICATE_API_TOKEN`: copied from `110 Getting Tiiny Pocket Working/009 Image Model Setup/.env` at Mark's direction.
  - `FINDER_MODEL=ibm-granite/granite-4.2-8b`: the study model he asked to try. It is failing, see below.
- Browsing features (translation, payment type, downloads, screenshots) run on `openai/gpt-5-nano` through Replicate and work.

## Broken: fix this first

**Studies fail on Replicate when a step runs long.**

- Symptom: `Term lab: The request to Replicate failed (fetch failed: other side closed)`.
- Cause: `replicateChat` in `src/lib/ai-open.ts` sends `Prefer: wait`, which holds the connection open. Replicate closes it on long jobs. The job still finishes on their side.
- Fix: create the prediction without `Prefer: wait`, then poll `urls.get` (the polling loop is already there).
- Fix applied later on 2026-12-01 (type-checked). Not yet proven on a long Replicate job.
- Failed study to resume after the fix: `mx55wp0np0fb` (input "software for tradesman", Japan). Not resumed yet.

**Call status on the study page (added 2026-12-01, late).**

- Each step lists every outside call it makes (model, App Store, exchange rates) with status and time since it was sent. Code: `src/lib/calls.ts`, `StepCalls` in `src/components/StudyView.tsx`.
- Tested: tracking of App Store calls (free requests), and a render check with sample data.
- Not tested: a real study run end to end, so the model-call statuses (Replicate queued and running, Claude thinking and writing) have not been seen live.
- A study started before this change shows no calls. Start or resume one to see them.

**Granite is very slow and wordy for study steps.**

- Replicate's record: the seed-terms step took 122.8 seconds and wrote 9,674 tokens for an answer of about 500. A retry was still running after 4 minutes.
- Its JSON mode returns an empty answer on Replicate, so the code asks for JSON in the prompt only.
- Mark has not yet chosen between: cap its output and keep trying, or go back to `openai/gpt-5-mini` for studies (delete the `FINDER_MODEL` line).

**Direction checks (added 2026-12-02).**

- Why: the study "hobby tracking" (Japan, `mx57myat6shu`) drifted into reading apps. Later steps only saw the model's restated need, a book tracker counted as doing the whole job, and apps were ranked by rating count alone.
- Now, in `src/lib/pipeline.ts`: every prompt carries the user's own words; the judge labels each app as serving the whole need or one slice; only whole-need apps count toward keeping a term; slice apps fill the app list in turn, at most 2 per slice; review groups fed by one slice are marked; a checker call looks at the need, the app list and the sheet, and a drifted need or sheet is redone once with the correction.
- Tested once: "hobby tracking" rerun on Gemini 3.5 Flash (`mx6amrq8kgds`) gave general hobby and time trackers, no book apps, in 78 s (about 10 s of that is the three checks).
- Correction path tested 2026-12-02 with forced drift, one run each on Gemini 3.5 Flash, outside the dev server:
  - Need pushed to "log of books read": checker said narrowed, the redo came back as general hobby tracking.
  - Sheet pushed to a book tracker: checker said narrowed, the redo came back as a general hobby database.
  - App list shown to the checker with one unrelated app and one book app marked whole-need: the first was dropped, the second relabelled "reading" and rationed.
  - The app-list check now also relabels (`sliceIds`); before, a "narrowed" verdict on the list changed nothing.
- Not tested: drift the model produces unprompted (the forced cases were blatant), and whether a redo is itself on course (it is not checked a second time). The checker is the same model and may be lenient: it passed two fandom apps as whole-need.
- Seen in that run and not fixed: no term cleared the 50% bar, so apps came from the weaker-terms fallback; one review group (53 reviews, one app) is about fake profiles and looks off the need.
- `FINDER_MODEL` is now `google/gemini-3.5-flash`.

## The AI layer

All AI calls go through `src/lib/ai.ts`, which routes by provider.

| Provider | Chosen when | Code | Tested |
|---|---|---|---|
| Replicate | `REPLICATE_API_TOKEN` is set | `src/lib/ai-open.ts` (`replicateChat`) | Yes, see results below |
| DeepSeek | `DEEPSEEK_API_KEY` is set | `src/lib/ai-open.ts` (`chat`) | No. No key yet |
| Any OpenAI-style endpoint | `FINDER_BASE_URL` and `FINDER_API_KEY` set | same | No |
| Claude | none of the above | `src/lib/ai.ts` | Yes |

- `FINDER_PROVIDER` (`anthropic`, `replicate`, `deepseek`, `custom`) forces a choice. Replicate wins by default when its token is present.
- `FINDER_MODEL` sets the study model, `FINDER_FAST_MODEL` the high-volume one.
- On Replicate: no streaming (answers arrive whole), no web search (the study's web check is skipped and says so), and the OpenAI models report no token counts (the usage log marks those entries `estimated`).
- Replicate input fields differ per model. `openai/*` models and Granite are mapped. Any other model needs its own mapping in `replicateChat`.

## Measured results

One study is about 151,000 tokens in and 18,000 out on the original setup. Without the web check it is nearer 75,000 in.

| Setup | Cost per study | Time | Result |
|---|---|---|---|
| `claude-opus-5-5` | $0.96 | 2 min 51 s | Kept 9 of 13 terms, score 64 |
| Replicate `openai/gpt-5-mini` | about 5.5¢ (estimated tokens) | 3 min 44 s | Kept 2 of 13 terms, score 72 |
| Replicate `openai/gpt-5-nano` | about 1.5¢ | about 1 min | Unusable: scored the main Japanese term at 0% |
| Replicate `ibm-granite/granite-4.2-8b` | not known | fails | See "Broken" |

**Speed test, 2026-12-01 late.** Same study on each model through Replicate ("track household spending and stay on a monthly budget", Japan), one run each, run outside the dev server with a fresh data folder. "Main term" is the share of top results for 家計簿 judged to do the same job; it should be high. Cost was not measured.

| Model | Time | Terms kept | Main term | Notes |
|---|---|---|---|---|
| `google/gemini-3.5-flash` | 71 s | 7 of 12 | 100% | No second tries. About 136,000 tokens in, 10,000 out |
| `google/gemini-3-flash` (reasoning off) | 77 s | 4 of 12 | 100% | |
| `openai/gpt-oss-120b` | 84 s | 5 of 12 | 84% | Scored Money Forward at 7% |
| `openai/gpt-4.1-mini` | 115 s | 7 of 11 | 53% | |
| `openai/gpt-5.6-luna` | 123 s | 7 of 13 | 100% | One second try |
| `openai/gpt-5-mini` | 201 s | 2 of 13 | 37% | Harsh judge |
| `qwen/qwen3-7-plus` | 321 s | 6 of 13 | 100% | |
| `deepseek-ai/deepseek-v3.1` | fails | | | Replicate has withdrawn it |

- `FINDER_REASONING=off` did not help: Gemini 3.5 Flash took 74 s and the sheet failed its shape check twice; `gpt-5.6-luna` took 135 s.
- `replicateChat` now reads each model's input fields from Replicate, so any text model there works without its own mapping.
- Each study records the model that ran it (`study.model`), shown in the study header.

Browsing costs about a cent a day on small models. Prices for every option discussed are in the session's last price table: Replicate small OpenAI models, DeepSeek direct (`deepseek-flash` $0.15 / $0.60 off-peak), Grok (`grok-4.3` $1.25 / $2.50).

Every call is logged to `data/usage.jsonl`. Totals are at `/api/usage`.

## The Tiiny device

Mark wants to know if the app can run on it for free.

- Tiiny z01, 80 GB memory. Reachable over Wi-Fi through the helper on this Mac.
- OpenAI-style endpoint: `http://openai.api.tiiny/v1`. Key: `TIINY_API_KEY` in the `009 Image Model Setup/.env` file. API notes: `HANDOVER.md` in that folder.
- Text models stored: `Qwen/Qwen3.6-35B-A3B` (loaded), `google/gemma-4-31B-it`, `Qwen/Qwen3.5-9B`, `openai/gpt-oss-20b`.
- Measured on Qwen 3.6: reads about 620 tokens a second, writes about 27. That puts a study at about 8 to 15 minutes and a screenful of rows at about 35 seconds.
- Problem: both test replies spent all their output on hidden reasoning and returned no text. The setting that turns thinking off has not been found.
- Not tested: a 60,000-token request (the review miner), answer quality, image reading.
- To point the app at it: `FINDER_PROVIDER=custom`, `FINDER_BASE_URL=http://openai.api.tiiny/v1`, `FINDER_API_KEY`, `FINDER_MODEL=Qwen/Qwen3.6-35B-A3B`. Untested.

## Built today that the README does not cover

- The provider layer above (`ai-open.ts`, `ai-error.ts`). The README's "Models and cost" section still describes Claude only.
- A race fix in `src/lib/pipeline.ts`: a study that finished fast could be marked "interrupted".
- Filter labels show how many apps each hides, and the list header says "of the top N".

## Known weak spots

- "Not in US store" only checks the exact listing. TikTok's Japanese listing counts as not in the US.
- Payment type is read by a small model from in-app purchase names and is sometimes wrong (one test gave a $282 a month lowest price).
- Downloads estimates are a wide range and need three local stated totals per country before they appear.
- Narrow-window layouts were only checked in an emulated frame. No screen reader test has been done.
- Reading Apple's web pages for payment type is scraping. Apple's terms are unread.

## Open decisions for Mark

1. Study model: Granite with a cap, `gpt-5-mini`, DeepSeek direct, or the Tiiny.
2. Whether to build a cheap US-gap check at list level, so Discover can sort by "big there, nothing like it here". This was my suggestion when he asked to revisit the goal. He has not answered.
3. Whether to load the top 100 of every category at once, to cover more of a store.
4. Google Play install bands as a second downloads source.
