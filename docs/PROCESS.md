# Process: how the tool works

The flow has six tools. The mock-ups use these names in the tool bar:
Discover → Term lab → App profile → Review miner → US check → Build better.

Store details in this file come from general knowledge and have not been checked against the live stores.

## 1. Discover: two ways in

- **Feed first.** Start from each country's charts, see what is winning, and work backward to its vocabulary. This finds things nobody would think to search for, including categories America has no word for.
- **Search box.** The user describes a need. The tool finds the native terms for it in each country.

Agreed approach: the page opens on the feed, with a search box.

## 2. Term lab: search in the words locals use

Rule: never translate the search word. Start from the need, then harvest the words locals use. Even the same language needs its own vocabulary per country ("ute" in Australia).

1. **Describe the need, not the word.** "Track jobs, mileage and gear for a work vehicle", not "pickup truck app".
2. **Seed words.** Ask AI what people in that country would type: slang, brands, abbreviations, spellings. Treat these as guesses.
3. **Let the store correct us.** Search the seeds in that country's store. Collect words from the top apps' titles, subtitles and reviews, plus autocomplete where permitted. Reviews hold the real slang.
4. **Snowball.** Search the new words, find new apps, collect more words. Stop when nothing new appears.
5. **Prove each word.** Keep a term only if its results in that store do the same job. This removes lookalikes. The mock-up shows this as a "same job" share of the top 20 results, with terms under 50% thrown out. That threshold is a placeholder.
6. **Translate last, by meaning.** Bring the term back to English with a note on what is culturally different.
7. **Do the same for the US.** Harvest American terms before declaring a gap. Otherwise "nobody has this" may only mean we searched the wrong word.

**Example.** Japan, household budgeting. The direct translation is 予算アプリ ("budget app"). What people call it is 家計簿 (*kakeibo*, "household account book"), a tradition with its own habits.

**The asset this builds:** a dictionary of needs, each linked to its real local terms by country. Chart data can be bought. This grows with every search and is ours.

## 3. Results and App profile

One card per app:

- Icon, screenshots, original name, price, country.
- A toggle between the original and English. This includes text inside screenshots, shown beside or over the original, with the original kept.
- One plain line: what it does, who uses it, why they care there.

Proof, labelled by how solid it is:

| Signal | iOS | Google Play |
|---|---|---|
| Rating and rating count | Real, per country | Real; how local it is needs checking |
| Users | Not public | Public bracket such as "1M+", worldwide |
| Earnings | Estimate only | Estimate only |
| Rank, prices | Real | Real |

- Earnings are always shown as a range, with the source.
- Missing data is shown as "unknown", never as zero.
- Growth in rating count over time is our own momentum signal. It needs history, so saving it should start early.

## 4. Review miner: turn their failings into our spec

- Read reviews in the original language. Group them by meaning: missing feature, bugs, price, ads, hard to use, support.
- For each group show how often, how recent, whether it is still unfixed, and real quotes with translation.
- Read the 3-star reviews hardest. Those people want the product and can say what is missing.
- Keep a "do not break" list of what people love. Fixing complaints while losing what people love kills the product.
- Split local complaints (a bank link in Osaka) from universal ones that carry to the US.
- Combine rivals. One app's bad reviews are its own problem. The same complaint across many apps in several countries is an unmet need.

## 5. US check

See `OPPORTUNITY-RATING.md`. In short: find similar tools at home using American terms, match on the job done, look beyond the app store, then score.

## 6. Build Better sheet

The thing the user walks away with:

- Must keep
- Must fix
- Nobody has it yet
- Changes for the US
- First version

Every line links back to the reviews or checks behind it. The new product is built from the ground up with its own name, design, code and text.

## Platforms and data sources

- **The product:** desktop web app. This is research work that needs a big screen. A weekly email that reads well on a phone was suggested as a companion, not decided.
- **Scan input:** phone app stores. The US version the user builds can be any kind of software.
- **iOS first.** Apple publishes chart feeds. Coverage and commercial-use terms still need checking.
- **Google Play second.** Strong in Brazil, India, Turkey and Indonesia. It has no public charts API, and scraping is a terms risk, so licensed data is the likely route.
- **Local Android stores later.** Huawei and Xiaomi stores in China, ONE Store in Korea.
- **Countries suggested first:** Japan, Korea, Germany, France, Brazil. China was suggested as an idea source, though many of its hits rely on WeChat or Alipay.

Apple endpoints that were going to be tested but never were (the test was stopped, so treat these as unverified guesses):

- `https://itunes.apple.com/{country}/rss/topgrossingapplications/limit=100/json`
- `https://rss.marketingtools.apple.com/api/v2/{country}/apps/top-free/50/apps.json`
- `https://itunes.apple.com/lookup?id={appId}&country={country}`

## Later, not in the MVP

The same engine could scan Shopify, Chrome, WordPress and Clover listings that sell abroad: "what is working overseas that America does not have yet".
