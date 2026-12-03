# Decisions and open questions

As of 2026-11-30.

## Decided by Mark

| Topic | Decision |
|---|---|
| Go or no go | Go. It gets its own clean repo |
| Form | Desktop web app. Could be sold as a SaaS |
| First user | Solo app makers who build with AI (Claude Code or similar): they can ship but lack a proven idea |
| Starting point | Feed of overseas hits first, with a search box |
| Search | In the words locals really use, never the direct English translation |
| Results | Load the data and images, offer translation, show earnings, ratings or user numbers, and show reviews |
| Purpose of reviews | Build a better product from the ground up, based on the other product's failings |
| Home-market check | Check the local (US) stores for similar tools to work out an opportunity rating |
| What the user gets | A Build Better sheet |
| Scope | Scan phone apps. The US version can be any kind of software |
| MVP goal | Prove a single case: it works or it fails |
| Out of the MVP | Payments, pricing, accounts, exclusivity, marketing. Mark was clear these are next year's questions |

## Suggested by Claude, not confirmed

- Combine Figma screens 2, 1 and 5 for the main flow; treat 6, 7 and 9 as the core tools.
- iOS data first, Google Play second, local Android stores later.
- First countries: Japan, Korea, Germany, France, Brazil.
- Score weights of 25, 25, 25, 15 and 10, fixed for all users at first.
- A weekly email as the mobile companion.
- Later, guessed prices of about $39 a month for solo makers and $199 for studios. Untested.
- Later, the same engine for Shopify, Chrome, WordPress and Clover listings.

## Open questions

1. **Which screens go into the MVP?** Asked twice, not yet answered.
2. **Which need and which country for the single test case?**
3. **Can we get the data?** Charts, search results, reviews, screenshots, per country. Nothing has been fetched or tested. A first test of Apple's feeds was stopped before it ran.
4. **May we use the data?** Apple and Google terms on showing and charging for store content have not been read.
5. **Where do earnings and user estimates come from, and what do they cost?**
6. **Do foreign hits really leave US gaps worth building?** See `EVIDENCE.md`: this direction has no proof yet.
7. **Product name.** "Overseas Finder" and "International App Finder" are both placeholders.
8. **Tech stack.** Not discussed.

## Risks, each with a way through

- **Data access.** Google Play has no public charts API, and scraping risks breaking its terms. Way through: start with Apple's published feeds, license Play data later.
- **Showing other people's content.** Screenshots and reviews belong to others, and translating them does not change that. Way through: link back, show short quotes, and license the data before charging.
- **Copying.** Way through: port the idea only. Own name, design, code and text. Check patents and trademarks on each pick.
- **Commodity core.** Chart-gap detection is already sold for $20 per 1,000 results. Way through: the edge is native-term search and the Build Better sheet.
- **Empty gaps.** A missing US equivalent may be a cultural mismatch. Way through: the "Wanted here" and "Travels well" caps in the rating.
- **Everyone sees the same idea.** Parked by Mark until after the MVP.

## What "works" means for the test case

- Native terms find relevant apps.
- The data can be obtained and shown.
- The Build Better sheet gives Mark a product worth building.

If any one of those does not hold, the case fails.
