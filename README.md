# Landed

Landed searches current multi-store shopping listings with Serper.dev and an optional SerpApi fallback. Every comparison row is normalized from a live provider response; there is no product catalog, sample offer fallback, or generated price history.

## Run locally

```bash
npm install
npm run db:push
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) and search a product name, model number, or retailer URL. On the first search, choose **Use My Current Location** or a country/city quick pick; the queued search starts immediately after a choice. Browser location access is optional. Coordinates are rounded and sent to the free BigDataCloud reverse-geocoding endpoint; only the selected city and market are saved in browser storage. The location pill remains available for changing the city or market.

The Prisma CLI scripts load `.env.local` with Node's native `--env-file` option. Use `npm run db:push` to apply the schema to Neon, `npm run db:studio` to inspect records, and `npm run db:generate` to regenerate the client. The `postinstall` script also generates Prisma Client during deployment.
Node.js 20.6 or newer is required for the native `--env-file` option.

## Live shopping providers

Copy `.env.example` to `.env.local` and add a provider key:

```env
SERPER_API_KEY=your_serper_key
SERPAPI_KEY=your_optional_serpapi_key
```

Serper.dev is queried first with the selected region's country code, city, English language, and up to 20 results. If it returns fewer than two usable stores or fails, SerpApi is queried when configured, using the same city and country. Location-aware pricing is currently configured for Nepal, the United States, the United Kingdom, India, Japan, Germany, Australia, and Canada; unsupported countries are reported instead of silently showing another market. Missing keys return a configuration error; provider failures and searches with no listings never switch to sample data.

The recommendation score combines landed price, listing rating/review volume, delivery signals, official-store wording, and location proximity. Local-city mentions, local delivery/pickup wording, country-code domains, shipping origin, and delivery estimates are signals only; the app cannot independently verify a retailer's warehouse inventory or delivery promise. Search links use `?q=...&region=...&city=...` and reopen the same localized comparison.

Shopping results are filtered against the requested product, model variants, and accessory/bundle terms. Google Shopping links, retailer homepages, category/collection pages, and retailer search-result pages are never presented as product Buy links. The adapter only keeps a direct retailer product page when its product title and merchant domain match; when a provider's offer URL is missing or is a search page, a bounded retailer-scoped web lookup attempts to resolve one. Unresolved offers are omitted, and explicit refurbished/renewed/open-box/used conditions in a live title are labeled. This may use up to eight additional Serper searches per uncached query.

Normalized search results are cached in server memory for five minutes (up to 256 query/region entries), and each provider request has an eight-second timeout. Currency conversion, shipping and tax estimates are labeled; seller ratings, delivery, and official-store signals are only shown when returned or explicitly identified as estimates/signals. Verify final checkout terms with the retailer.

The live price-spread chart compares current landed prices from the stores in that search. Once PostgreSQL has snapshots at two or more distinct timestamps, the dashboard also displays the real persisted price history.

Keep actual keys only in the gitignored `.env.local`; never put real credentials in `.env.example`, source files, or client-side variables such as `NEXT_PUBLIC_*`.

Price alerts are only accepted when `DATABASE_URL` is configured and the Prisma schema is available. Without a database, the API reports that alerts are unavailable instead of storing temporary in-memory records. Notification delivery still requires a messaging provider.

## Production data services

No API key is required for live FX rates. The app retrieves Frankfurter rates and caches them for 12 hours; if unavailable, it transparently exposes `fxSource: "fallback"` and uses reference rates.

With `DATABASE_URL`, live searches asynchronously record real retailer price snapshots once every six hours per normalized query, region, and retailer. The history endpoint is `/api/history?key=...&region=US`. Historical snapshots are currently grouped by country market rather than city; the dashboard labels this separately from city-scoped live offers. A chart appears only after at least two distinct PostgreSQL timestamps are available.

Configure:

```env
SERPER_API_KEY=""
SERPAPI_KEY=""
DATABASE_URL=""
CRON_SECRET=""
RESEND_API_KEY=""
ALERT_FROM_EMAIL="Landed Alerts <alerts@example.com>"
TELEGRAM_BOT_TOKEN=""
```

The alert cron runs once daily through `vercel.json` (`0 5 * * *`) for Vercel Hobby compatibility. Protect it with `Authorization: Bearer $CRON_SECRET`. Email uses Resend, Telegram uses the Telegram Bot API, and WhatsApp alerts remain explicitly unsupported until a provider is integrated.

### Vercel deployment checklist

Add these server-side environment variables in **Vercel Project Settings → Environment Variables** for each deployment environment you use:

- `SERPER_API_KEY` — required for primary live shopping search.
- `SERPAPI_KEY` — optional shopping fallback and direct retailer-offer lookup.
- `DATABASE_URL` — Neon PostgreSQL connection string used by Prisma, snapshots, history, and alerts.
- `CRON_SECRET` — secret bearer token used to protect the scheduled alert worker.
- `RESEND_API_KEY` — optional transactional email delivery.
- `ALERT_FROM_EMAIL` — verified sender address for Resend.
- `TELEGRAM_BOT_TOKEN` — optional Telegram bot delivery.

Keep the Neon URL and all provider credentials out of source control and client-side variables. The Vercel project uses the Next.js framework and `npm run build`; its once-daily cron schedule is declared in `vercel.json`.

## Verify

```bash
npm run lint
npx tsc --noEmit
npm run build
```

For multi-region checks, search the same product in locations such as Kathmandu (NP), New York (US), London (GB), Mumbai (IN), Berlin (DE), Sydney (AU), and Toronto (CA), then compare the live stores and selected-currency totals.

## Project map

- `app/page.tsx`: live search-first interface, comparison table, ranking, and price spread.
- `app/api/location/route.ts`: resolves explicitly shared, approximate browser coordinates to a supported city/market.
- `app/api/search/route.ts`: validates region/city/query and returns live offers only.
- `lib/adapters/multiStoreShopping.ts`: Serper.dev primary, SerpApi fallback, normalization, timeouts, and bounded cache.
- `lib/scoring.ts`: currency conversion, landed cost, live-market median comparisons, and winner awards.
- `lib/regions.ts`: location, currency, shipping, and tax assumptions.
- `prisma/schema.prisma`: optional alert and price-observation storage schema.
# Landed
