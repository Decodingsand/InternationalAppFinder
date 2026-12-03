# International App Finder

A desktop web app that finds software doing well in overseas app stores and shows how to build a better version for the US.

**Status (2026-12-01):** Built and running locally. Store data is live from Apple. A full study has been run end to end three times. Nothing is committed to git yet.

**Working name:** "Overseas Finder" appears in the mock-ups. It is a placeholder. The Figma file is called "International App Finder".

## Read in this order

| File | What it holds |
|---|---|
| `docs/BRIEF.md` | The MVP brief: what, who, flow, scope, the single test case |
| `docs/PROCESS.md` | How the tool works, step by step: native-term search, results, translation, review mining, US check |
| `docs/OPPORTUNITY-RATING.md` | How an opportunity is scored, and the rules that keep the score honest |
| `docs/DESIGN.md` | Figma file, every screen with its link, fonts, what is mock data |
| `docs/COMPETITORS.md` | Tools found that do parts of this, and where our opening is |
| `docs/EVIDENCE.md` | Why we believe the idea: founder stories and their limits |
| `docs/DECISIONS-AND-OPEN-QUESTIONS.md` | What Mark has decided, what is only a suggestion, what is still unknown, risks |

## The idea in five lines

1. Look at what is winning in app stores outside the US.
2. Search each country with the words locals really use, never a direct translation (Australia says "ute", not "utility truck").
3. Show the apps with images, translation, ratings, users or earnings where available, and reviews.
4. Check the US for similar tools and rate the opportunity.
5. Hand the user a "Build Better" sheet: must keep, must fix, US changes, first version.

## Run it

```
npm install
npm run dev
```

Open http://localhost:3131 . Needs Node 22+.

- Claude credentials: either `ant auth login` (already set up on this machine) or `ANTHROPIC_API_KEY` in `.env.local`.
- The account needs API credit (console.anthropic.com, Plans & Billing).
- Optional: `FINDER_MODEL` overrides the study model (default `claude-opus-5-5`). `FINDER_FAST_MODEL` overrides the small model (default `claude-haiku-5-5`).

## What is built

| Part | What it does |
|---|---|
| Discover (`/`) | Live country charts: 20 countries; grossing / free / paid; category filter. Each app is flagged "Not in US store", "In US, no English", or its US chart rank. Apps already charting in the US and games are hidden by default. Selecting an app opens its profile beside the list. |
| English first | Feed names, one-liners and the say-able Latin spelling are translated only for rows on screen. They stream back and appear one row at a time. UK and Australia need no translation. |
| App list | One shared component (`AppList.tsx`) used by Discover and by the study's "Apps that win there" and "US check" sections. Columns: rank, name, category, price and payment, rated by and reach, In the US (Match in the US in the US list). Every column header sorts. Click again to reverse. |
| Price and payment | Local price plus dollar equivalent (rates from open.er-api.com, cached per day, attribution required). Payment type (subscription / one-off / both / none, with lowest recurring price) is read from the in-app purchase list on the app's public App Store page and classified by the small model. Shown as an estimate. This is scraping. |
| Reach | Downloads or users the developer states in the listing ("Developer says"). Accepted only if the quoted words are in the listing and name people or downloads. Worldwide, monthly and survey figures are not used for calibration. Apps with no stated total get an estimated range: ratings times the downloads per rating seen in apps that state a local total (needs 3 such apps, a category needs 6). In a test of 291 Japanese apps, 21 stated a total, 8 of them local, with ratios from 14 to 236 downloads per rating. |
| App profile | Screenshots, description (streams in), and a Proof grid where every figure is tagged Real / Estimate / No data. "Translate screens" reads each screenshot separately and places numbered pins. Clicking a screenshot opens a full-size viewer with previous/next, arrow keys and Escape. Earnings show as unknown (no source connected). Rating counts are snapshotted on every view to build our own momentum history. |
| Accessibility | Text one step larger (nothing under 12px), muted text contrast above 4.5:1, skip link, dialog focus handling, language tags on original-language text, error alerts, single-column layouts below 1100px and 760px. Not tested with a real screen reader. |
| Usage log | Every Claude call is logged to `data/usage.jsonl` (tokens, feature, model). Totals at `/api/usage`. |
| Study (`/study/<id>`) | Started from the need box in the top bar or "Study this need" on an app. Five steps, each saved, so a failed study resumes where it stopped (below). |
| Rating | Rules as in `docs/OPPORTUNITY-RATING.md`: weights 25/25/25/15/10, fixed. "Proven there" is computed from store data only. Unknown parts are left out, never zero. Total capped at 40 if "Wanted here" or "Travels well" is under 20. Confidence shown beside the score. "Makes money" and "Fits a solo builder" are kept out of the score. |

Study steps:

1. Term lab: AI seed terms, searched in the store. Kept only if at least half the top 20 results do the same job. Plus one snowball round of terms harvested from the store's own wording.
2. Apps: top 8 by rating count.
3. US check: US-term search matched on job done, plus a web search for alternatives outside the app store and demand signals.
4. Review miner: up to 100 recent reviews each for the top 6 apps. Grouped into complaints and loves, local vs carries-to-US. Quotes are the store's own text beside a translation.
5. Opportunity rating and Build Better sheet: every line links to its evidence. Copy as a build brief or print.

## Where things live

| Path | What |
|---|---|
| `src/lib/store.ts` | Apple endpoints |
| `src/lib/pipeline.ts` | The five study steps |
| `src/lib/score.ts` | Rating math |
| `src/lib/ai.ts` | All Claude calls |
| `src/lib/translate.ts` | Translation |
| `src/lib/pay.ts` | Payment type |
| `src/lib/reach.ts` | Stated totals and estimates |
| `src/lib/rates.ts` | Dollar rates |
| `src/lib/usage.ts` | Token log |
| `src/app/api/translate/route.ts` | Streams. Kinds: feed, listing, screens, pay, reach |
| `src/app/api/usage/route.ts` | Usage totals |
| `src/components/AppList.tsx` | Shared app list |
| `src/components/ScreenViewer.tsx` | Screenshot viewer |
| `src/components/` | Discover, AppProfile, StudyView, TopBar, and the two above |
| `data/` | Git-ignored: studies, rating history, term dictionary, translation cache |

## Data facts checked on 2026-11-30

- Apple's public endpoints work without a key: legacy RSS charts (`itunes.apple.com/{cc}/rss/{chart}/limit=100/json`), search (`itunes.apple.com/search`), lookup, and customer reviews RSS.
- Reviews RSS gives 50 per page, up to 10 pages. It intermittently returns an empty page, so the code retries two URL spellings.
- Not available from Apple: downloads, earnings.
- Google Play is not connected.

## Models and cost

- Translation, payment type and reach use the small model `claude-haiku-5-5` (`FINDER_FAST_MODEL`), thinking off. Study steps use `claude-opus-5-5` (`FINDER_MODEL`).
- Measured: one study used about 151,000 input and 18,000 output tokens on the large model. About $0.96 at $4/$20 per million tokens, not counting web search fees. US web research was 38% of that, judging term results 24%. Browsing costs about a cent a day on the small model.
- Open decision: move study steps to a cheaper model. Not done. Options: the small Claude model (about 2 to 3 cents a study by arithmetic, untested), DeepSeek, or models on Replicate.

## Next steps

1. Decide the study model and re-measure cost.
2. Read Apple's terms before charging anyone. Still unread. This is the one open legal risk, and it covers the App Store page scraping too.
3. Connect Google Play for install bands.
4. Test with a screen reader.
5. Commit to git (nothing is committed yet).
6. Product name ("International App Finder" is a placeholder).

## How Mark likes to work

- Short replies, result first. Pick sensible defaults and finish.
- MVP first. Prove one case works or fails before discussing pricing, accounts, exclusivity or marketing.
- Check facts before stating them. Label guesses as guesses.
- Say legal or money risks in one line with a way through.
- US buyers, digital products, simple enough to run.
- Never suggest Adobe products.
