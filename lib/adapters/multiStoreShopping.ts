import type { CurrencyCode, LiveOfferInput, Region } from "../types";
import { isDirectRetailerProductUrl, isRelevantProduct } from "../product-relevance";

const CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_CACHE_ENTRIES = 256;
const MAX_RESULTS_PER_PROVIDER = 20;
const MAX_DIRECT_LINK_LOOKUPS = 8;

interface CacheEntry {
  expiresAt: number;
  offers: LiveOfferInput[];
}

interface ProviderItem {
  [key: string]: unknown;
  title?: string;
  source?: string;
  store?: string;
  merchant?: string;
  link?: string;
  url?: string;
  price?: string | number;
  extracted_price?: number;
  shipping?: string | number;
  delivery?: string;
  rating?: string | number;
  reviews?: string | number;
  ratingCount?: string | number;
  currency?: string;
  condition?: string;
  location?: string;
  store_location?: string;
  availability?: string;
  fulfillment?: string;
  shipping_origin?: string;
  ships_from?: string;
  origin?: string;
  pickup?: string;
  inventory?: string;
  productId?: string | number;
  product_id?: string | number;
  extensions?: string[];
}

interface ProviderSearchResult {
  offers: LiveOfferInput[];
  productId?: string;
}

const responseCache = new Map<string, CacheEntry>();
const inFlightRequests = new Map<string, Promise<LiveOfferInput[]>>();

export async function fetchMultiStoreOffers(query: string, region: Region): Promise<LiveOfferInput[]> {
  const normalizedQuery = query.trim().replace(/\s+/g, " ").toLowerCase();
  if (!normalizedQuery) return [];

  const cacheKey = `${region.code}:${region.city.toLowerCase()}:${normalizedQuery}`;
  const cached = responseCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cloneOffers(cached.offers);
  responseCache.delete(cacheKey);

  const pending = inFlightRequests.get(cacheKey);
  if (pending) return cloneOffers(await pending);

  const request = fetchFromProviders(query.trim(), region);
  inFlightRequests.set(cacheKey, request);
  try {
    const offers = await request;
    responseCache.set(cacheKey, { offers: cloneOffers(offers), expiresAt: Date.now() + CACHE_TTL_MS });
    trimCache();
    return cloneOffers(offers);
  } finally {
    inFlightRequests.delete(cacheKey);
  }
}

async function fetchFromProviders(query: string, region: Region): Promise<LiveOfferInput[]> {
  const serperKey = process.env.SERPER_API_KEY;
  const serpApiKey = process.env.SERPAPI_KEY;
  let providerFailed = false;
  const primaryResult = await Promise.allSettled([
    serperKey ? fetchSerper(query, region, serperKey) : Promise.resolve({ offers: [] }),
  ]);
  const primarySearch = fulfilledSearch(primaryResult[0], "Serper.dev");
  const primaryOffers = primarySearch.offers;
  providerFailed ||= primaryResult[0].status === "rejected";
  let combinedOffers: LiveOfferInput[];
  if (primaryOffers.length >= 2) {
    if (serpApiKey && primarySearch.productId) {
      const storeOffers = await fetchSerpApiProductOffers(primarySearch.productId, query, region, serpApiKey);
      combinedOffers = storeOffers.length > 0
        ? deduplicateByStore([...storeOffers, ...primaryOffers])
        : deduplicateByStore(primaryOffers);
    } else {
      combinedOffers = deduplicateByStore(primaryOffers);
    }
  } else if (!serpApiKey) {
    if (providerFailed && primaryOffers.length === 0) throw new Error("Serper.dev shopping lookup failed.");
    combinedOffers = deduplicateByStore(primaryOffers);
  } else {
    const fallbackResult = await Promise.allSettled([
      fetchSerpApi(query, region, serpApiKey),
    ]);
    const fallbackSearch = fulfilledSearch(fallbackResult[0], "SerpApi");
    const fallbackOffers = fallbackSearch.offers;
    providerFailed ||= fallbackResult[0].status === "rejected";
    if (providerFailed && primaryOffers.length === 0 && fallbackOffers.length === 0) {
      throw new Error("All configured shopping providers failed.");
    }
    const productId = primarySearch.productId ?? fallbackSearch.productId;
    const storeOffers = productId
      ? await fetchSerpApiProductOffers(productId, query, region, serpApiKey)
      : [];
    combinedOffers = deduplicateByStore([...storeOffers, ...primaryOffers, ...fallbackOffers]);
  }

  const resolvedOffers = await resolveDirectRetailerLinks(combinedOffers, query, region, serperKey);
  return deduplicateByProductPage(resolvedOffers.filter((offer) =>
    offer.url && isDirectRetailerProductUrl(offer.url, offer.retailer, region.code, offer.title),
  ));
}

function deduplicateByProductPage(offers: LiveOfferInput[]): LiveOfferInput[] {
  const seen = new Set<string>();
  return offers.filter((offer) => {
    if (!offer.url) return false;
    const url = new URL(offer.url);
    url.hash = "";
    for (const key of [...url.searchParams.keys()]) {
      if (/^(?:fbclid|gclid|srsltid|utm_.+|ref_?)$/i.test(key)) url.searchParams.delete(key);
    }
    url.searchParams.sort();
    const key = `${url.hostname.replace(/^www\./i, "")}${url.pathname}${url.search}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

async function fetchSerper(query: string, region: Region, apiKey: string): Promise<ProviderSearchResult> {
  const response = await fetch("https://google.serper.dev/shopping", {
    method: "POST",
    headers: {
      "X-API-KEY": apiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      q: query,
      gl: region.countryCode,
      hl: "en",
      num: MAX_RESULTS_PER_PROVIDER,
      location: `${region.city}, ${region.name}`,
    }),
    signal: AbortSignal.timeout(8000),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`Serper.dev returned HTTP ${response.status}`);
  const payload: unknown = await response.json();
  return {
    offers: normalizeShoppingItems(payload, region, "Serper", query),
    productId: getShoppingProductId(payload, "Serper"),
  };
}

async function fetchSerpApi(query: string, region: Region, apiKey: string): Promise<ProviderSearchResult> {
  const params = new URLSearchParams({
    engine: "google_shopping",
    q: query,
    gl: region.countryCode,
    hl: "en",
    currency: region.currency,
    location: `${region.city}, ${region.name}`,
    api_key: apiKey,
  });
  const response = await fetch(`https://serpapi.com/search.json?${params}`, {
    signal: AbortSignal.timeout(8000),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`SerpApi returned HTTP ${response.status}`);
  const payload: unknown = await response.json();
  return {
    offers: normalizeShoppingItems(payload, region, "SerpApi", query),
    productId: getShoppingProductId(payload, "SerpApi"),
  };
}

async function fetchSerpApiProductOffers(
  productId: string,
  query: string,
  region: Region,
  apiKey: string,
): Promise<LiveOfferInput[]> {
  try {
    const params = new URLSearchParams({
      engine: "google_product",
      product_id: productId,
      gl: region.countryCode,
      hl: "en",
      offer_view: "true",
      no_cache: "true",
      location: `${region.city}, ${region.name}`,
      api_key: apiKey,
    });
    const response = await fetch(`https://serpapi.com/search.json?${params}`, {
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });
    if (!response.ok) throw new Error(`SerpApi product lookup returned HTTP ${response.status}`);
    return normalizeProductStoreOffers(await response.json(), query, region);
  } catch (error) {
    console.warn("SerpApi direct store offer lookup failed; keeping the live shopping results.", error);
    return [];
  }
}

export function normalizeShoppingItems(
  payload: unknown,
  region: Region,
  provider: "Serper" | "SerpApi",
  query?: string,
): LiveOfferInput[] {
  const root = asRecord(payload);
  if (!root || typeof root.error === "string") return [];
  const candidates = provider === "Serper"
    ? asArray(root.shopping)
    : asArray(root.shopping_results);

  return candidates
    .slice(0, MAX_RESULTS_PER_PROVIDER)
    .flatMap((candidate, index) => {
      const item = asRecord(candidate) as ProviderItem | null;
      if (!item) return [];

      const title = readText(item.title);
      const retailer = readText(item.source ?? item.store ?? item.merchant);
      const providerUrl = safeRetailerUrl(item.link ?? item.url);
      const url = providerUrl && !isGoogleHost(new URL(providerUrl).hostname.toLowerCase())
        ? providerUrl
        : undefined;
      const rawPrice = item.extracted_price ?? item.price;
      const price = parseShoppingPrice(rawPrice);
      if (!title || !retailer || price === null) return [];
      if (query && !isRelevantProduct(query, title)) return [];

      const domain = url
        ? new URL(url).hostname.replace(/^www\./i, "").toLowerCase()
        : retailer.toLowerCase();
      const rating = parseRating(item.rating);
      const reviewCount = parseCount(item.ratingCount ?? item.reviews);
      const deliveryText = readText(item.delivery) ?? readExtensions(item.extensions);
      const fulfillmentDetails = readFulfillmentDetails(item);
      const shippingOrigin = readText(item.shipping_origin ?? item.ships_from ?? item.origin);
      const reportedShipping = parseShipping(item.shipping, deliveryText);
      const shipping = reportedShipping ?? region.defaultShipping;
      const condition = inferCondition(title) ?? readText(item.condition) ?? "Condition not provided";
      const currency = parseCurrency(item.currency, rawPrice, region.currency);
      const officialSignal = /\b(official|authorized|authorised|brand store)\b/i.test(`${retailer} ${title}`);
      const storeKey = getStoreKey(retailer, url);

      return [{
        id: `live-${slug(storeKey)}-${slug(title).slice(0, 24) || index}`,
        retailer,
        domain,
        fulfillment: officialSignal ? "Official / authorized" as const : "Marketplace" as const,
        title,
        url,
        currency,
        sourceCurrency: currency,
        basePrice: price,
        shipping,
        shippingCurrency: reportedShipping === null ? region.currency : currency,
        shippingEstimated: reportedShipping === null,
        delivery: deliveryText,
        deliveryDays: parseDeliveryDays(deliveryText),
        fulfillmentDetails,
        shippingOrigin,
        reviewCount,
        rating,
        condition,
        sourceProvider: provider,
      }];
    });
}

function getShoppingProductId(payload: unknown, provider: "Serper" | "SerpApi"): string | undefined {
  const root = asRecord(payload);
  if (!root) return undefined;
  const candidates = provider === "Serper"
    ? asArray(root.shopping)
    : asArray(root.shopping_results);
  for (const candidate of candidates) {
    const item = asRecord(candidate) as ProviderItem | null;
    const value = item?.product_id ?? item?.productId;
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
  }
  return undefined;
}

function normalizeProductStoreOffers(payload: unknown, query: string, region: Region): LiveOfferInput[] {
  const root = asRecord(payload);
  if (!root || typeof root.error === "string") return [];
  const product = asRecord(root.product_results);
  const productTitle = readText(product?.title) ?? query;
  const priceInsights = asRecord(root.price_insights);
  const currencyHint = priceInsights?.currency ?? product?.currency;

  return asArray(root.stores)
    .slice(0, MAX_RESULTS_PER_PROVIDER)
    .flatMap((candidate, index) => {
      const store = asRecord(candidate);
      if (!store) return [];
      const retailer = readText(store.name);
      const url = safeRetailerUrl(store.link);
      if (!retailer || !url || isGoogleHost(new URL(url).hostname.toLowerCase())) return [];

      const rawPrice = store.extracted_price ?? store.price;
      const price = parseShoppingPrice(rawPrice);
      if (price === null) return [];
      const title = readText(store.title) ?? productTitle;
      if (!isRelevantProduct(query, title)) return [];
      const domain = new URL(url).hostname.replace(/^www\./i, "").toLowerCase();
      const currency = parseCurrency(currencyHint, rawPrice, region.currency);
      const deliveryText = readText(store.delivery) ?? readExtensions(store.details_and_offers);
      const fulfillmentDetails = readFulfillmentDetails(store);
      const shippingOrigin = readText(store.shipping_origin ?? store.ships_from ?? store.origin);
      const reportedShipping = parseShipping(store.shipping, deliveryText);
      const shipping = reportedShipping ?? region.defaultShipping;
      const storeKey = getStoreKey(retailer, url);
      const officialSignal = /\b(official|authorized|authorised|brand store)\b/i.test(`${retailer} ${title}`);

      return [{
        id: `live-${slug(storeKey)}-${slug(title).slice(0, 24) || index}`,
        retailer,
        domain,
        fulfillment: officialSignal ? "Official / authorized" as const : "Marketplace" as const,
        title,
        url,
        currency,
        sourceCurrency: currency,
        basePrice: price,
        shipping,
        shippingCurrency: reportedShipping === null ? region.currency : currency,
        shippingEstimated: reportedShipping === null,
        delivery: deliveryText,
        deliveryDays: parseDeliveryDays(deliveryText),
        fulfillmentDetails,
        shippingOrigin,
        reviewCount: parseCount(store.ratingCount ?? store.reviews),
        rating: parseRating(store.rating),
        condition: inferCondition(title) ?? readText(store.condition) ?? "Condition not provided",
        sourceProvider: "SerpApi" as const,
      }];
    });
}

export function parseShoppingPrice(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) && value > 0 ? value : null;
  if (typeof value !== "string") return null;

  const compact = value.trim().replace(/[^\d,.-]/g, "");
  if (!compact || !/\d/.test(compact)) return null;

  const comma = compact.lastIndexOf(",");
  const dot = compact.lastIndexOf(".");
  let normalized = compact;
  if (comma >= 0 && dot >= 0) {
    const decimalSeparator = comma > dot ? "," : ".";
    const groupingSeparator = decimalSeparator === "," ? "." : ",";
    normalized = compact.split(groupingSeparator).join("");
    if (decimalSeparator === ",") normalized = normalized.replace(",", ".");
  } else if (comma >= 0) {
    const decimalDigits = compact.length - comma - 1;
    normalized = decimalDigits === 1 || decimalDigits === 2
      ? compact.replace(",", ".")
      : compact.replace(/,/g, "");
  } else if (dot >= 0) {
    const decimalDigits = compact.length - dot - 1;
    if (decimalDigits > 2) normalized = compact.replace(/\./g, "");
  }

  const parsed = Number.parseFloat(normalized);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function fulfilledSearch(result: PromiseSettledResult<ProviderSearchResult>, provider: string): ProviderSearchResult {
  if (result.status === "fulfilled") return result.value;
  console.warn(`${provider} shopping lookup failed; trying the configured fallback provider.`);
  return { offers: [] };
}

function deduplicateByStore(offers: LiveOfferInput[]): LiveOfferInput[] {
  const seen = new Set<string>();
  return offers.filter((offer) => {
    const key = getStoreKey(offer.retailer, offer.url);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, MAX_RESULTS_PER_PROVIDER);
}

function getStoreKey(retailer: string, url: string | undefined): string {
  const name = retailer
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  return name || getUrlHost(url) || "";
}

function getUrlHost(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    return new URL(value).hostname.replace(/^www\./i, "").toLowerCase();
  } catch {
    return undefined;
  }
}

function isGoogleHost(host: string): boolean {
  return host === "google.com" || host.endsWith(".google.com");
}

async function resolveDirectRetailerLinks(
  offers: LiveOfferInput[],
  query: string,
  region: Region,
  serperKey: string | undefined,
): Promise<LiveOfferInput[]> {
  const unresolved = offers.filter((offer) =>
    !offer.url || !isDirectRetailerProductUrl(offer.url, offer.retailer, region.code, offer.title),
  ).slice(0, MAX_DIRECT_LINK_LOOKUPS);
  if (!serperKey) {
    return offers.filter((offer) =>
      offer.url && isDirectRetailerProductUrl(offer.url, offer.retailer, region.code, offer.title),
    );
  }
  const results = await Promise.allSettled(
    unresolved.map((offer) => findDirectRetailerLink(offer, query, region, serperKey)),
  );
  const resolvedById = new Map<string, string>();
  results.forEach((result, index) => {
    if (result.status === "fulfilled" && result.value) {
      resolvedById.set(unresolved[index].id, result.value);
    }
  });

  return offers.flatMap((offer) => {
    const url = resolvedById.get(offer.id) ?? offer.url;
    if (!url || !isDirectRetailerProductUrl(url, offer.retailer, region.code, offer.title)) return [];
    return [{
      ...offer,
      url,
      domain: new URL(url).hostname.replace(/^www\./i, "").toLowerCase(),
    }];
  });
}

async function findDirectRetailerLink(
  offer: LiveOfferInput,
  query: string,
  region: Region,
  apiKey: string,
): Promise<string | undefined> {
  const knownDomain = getRetailerDomain(offer.retailer, region);
  const searchQuery = knownDomain
    ? `site:${knownDomain} "${query}"`
    : `"${query}" "${offer.retailer}"`;
  const response = await fetch("https://google.serper.dev/search", {
    method: "POST",
    headers: {
      "X-API-KEY": apiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ q: searchQuery, gl: region.countryCode, hl: "en", num: 10 }),
    signal: AbortSignal.timeout(8000),
    cache: "no-store",
  });
  if (!response.ok) {
    console.warn(`Direct retailer link search failed for ${offer.retailer}: HTTP ${response.status}`);
    return undefined;
  }
  const root = asRecord(await response.json());
  const organic = asArray(root?.organic);
  for (const candidate of organic) {
    const item = asRecord(candidate);
    const title = readText(item?.title);
    const url = safeRetailerUrl(item?.link);
    if (!title || !url || !isRelevantProduct(query, title)) continue;
    const host = new URL(url).hostname;
    if (
      !isGoogleHost(host.toLowerCase())
      && isDirectRetailerProductUrl(url, offer.retailer, region.code, offer.title)
    ) {
      return url;
    }
  }
  return undefined;
}

function getRetailerDomain(retailer: string, region: Region): string | undefined {
  const name = retailer.toLowerCase().split(/\s+[—–-]\s+/)[0].replace(/[^a-z0-9]+/g, " ").trim();
  if (name.includes("amazon")) {
    return ({
      NP: "amazon.com",
      US: "amazon.com",
      GB: "amazon.co.uk",
      IN: "amazon.in",
      JP: "amazon.co.jp",
      DE: "amazon.de",
      AU: "amazon.com.au",
      CA: "amazon.ca",
    })[region.code];
  }
  const knownDomains: Array<[string, string]> = [
    ["apple", "apple.com"],
    ["b h", "bhphotovideo.com"],
    ["best buy", "bestbuy.com"],
    ["croma", "croma.com"],
    ["daraz", region.code === "NP" ? "daraz.com.np" : "daraz.com"],
    ["ebay", "ebay.com"],
    ["flipkart", "flipkart.com"],
    ["google store", "store.google.com"],
    ["newegg", "newegg.com"],
    ["samsung", "samsung.com"],
    ["sony", "sony.com"],
    ["target", "target.com"],
    ["walmart", "walmart.com"],
  ];
  return knownDomains.find(([match]) => name.includes(match))?.[1];
}

function safeRetailerUrl(value: unknown): string | null {
  const text = readText(value);
  if (!text) return null;
  try {
    const parsed = new URL(text);
    if (!["http:", "https:"].includes(parsed.protocol)) return null;
    parsed.protocol = "https:";
    return parsed.toString();
  } catch {
    return null;
  }
}

function parseShipping(value: unknown, deliveryText: string | undefined): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) return value;
  if (typeof value === "string") {
    if (/free/i.test(value)) return 0;
    const parsed = parseShoppingPrice(value);
    if (parsed !== null) return parsed;
  }
  if (deliveryText && /free/i.test(deliveryText)) return 0;
  const match = deliveryText?.match(/(?:shipping|delivery)\s*(?:from|fee|:)?\s*([^\s]+)/i)
    ?? deliveryText?.match(/([^\s]+)\s*(?:shipping|delivery)/i);
  return parseShoppingPrice(match?.[1]) ?? null;
}

function parseDeliveryDays(value: string | undefined): number | undefined {
  if (!value) return undefined;
  if (/\btoday\b/i.test(value)) return 1;
  if (/\btomorrow\b/i.test(value)) return 1;
  const range = value.match(/(\d{1,2})\s*(?:-|to)\s*(\d{1,2})\s*(?:business\s+)?days?/i);
  const single = value.match(/(\d{1,2})\s*(?:business\s+)?days?/i);
  const parsed = Number(range?.[1] ?? single?.[1]);
  return Number.isFinite(parsed) && parsed >= 1 && parsed <= 90 ? parsed : undefined;
}

function inferCondition(title: string): string | undefined {
  if (/\b(?:refurbished|recertified|reconditioned)\b/i.test(title)) return "Refurbished";
  if (/\brenewed\b/i.test(title)) return "Renewed";
  if (/\bopen[\s-]?box\b/i.test(title)) return "Open-box";
  if (/\b(?:pre[\s-]?owned|used|grade\s+[a-d])\b/i.test(title)) return "Used";
  return undefined;
}

function parseCurrency(explicit: unknown, price: unknown, fallback: CurrencyCode): CurrencyCode {
  const codes: CurrencyCode[] = ["NPR", "USD", "GBP", "INR", "JPY", "EUR", "AUD", "CAD"];
  if (typeof explicit === "string" && codes.includes(explicit.toUpperCase() as CurrencyCode)) {
    return explicit.toUpperCase() as CurrencyCode;
  }
  const value = typeof price === "string" ? price : "";
  if (/NPR|Rs\.?\s/i.test(value)) return "NPR";
  if (/GBP|£/i.test(value)) return "GBP";
  if (/INR|₹/i.test(value)) return "INR";
  if (/EUR|€/i.test(value)) return "EUR";
  if (/JPY|¥/i.test(value)) return "JPY";
  if (/AUD|A\$/i.test(value)) return "AUD";
  if (/CAD|C\$/i.test(value)) return "CAD";
  if (/USD/i.test(value)) return "USD";
  return fallback;
}

function parseRating(value: unknown): number | undefined {
  const parsed = parseLeadingNumber(value);
  return parsed !== null && parsed > 0 && parsed <= 5 ? parsed : undefined;
}

function parseCount(value: unknown): number {
  if (typeof value === "number") return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
  if (typeof value !== "string") return 0;
  const match = value.replace(/,/g, "").match(/([\d.]+)\s*([kmb])?/i);
  if (!match) return 0;
  const multiplier = match[2]?.toLowerCase() === "k" ? 1_000 : match[2]?.toLowerCase() === "m" ? 1_000_000 : match[2]?.toLowerCase() === "b" ? 1_000_000_000 : 1;
  const parsed = Number.parseFloat(match[1]) * multiplier;
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
}

function parseLeadingNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  const parsed = Number.parseFloat(value.replace(",", ".").match(/\d+(?:\.\d+)?/)?.[0] ?? "");
  return Number.isFinite(parsed) ? parsed : null;
}

function readExtensions(value: unknown): string | undefined {
  if (!Array.isArray(value)) return undefined;
  const text = value.map(readText).find(Boolean);
  return text;
}

function readFulfillmentDetails(value: Record<string, unknown>): string | undefined {
  const keys = ["location", "store_location", "availability", "fulfillment", "pickup", "inventory"];
  const details = keys.map((key) => readText(value[key])).filter(Boolean);
  return details.length > 0 ? details.join(" · ").slice(0, 300) : undefined;
}

function readText(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = value.trim();
  return normalized ? normalized.slice(0, 300) : undefined;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function slug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function trimCache() {
  const now = Date.now();
  for (const [key, entry] of responseCache) {
    if (entry.expiresAt <= now) responseCache.delete(key);
  }
  while (responseCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = responseCache.keys().next().value;
    if (oldestKey === undefined) break;
    responseCache.delete(oldestKey);
  }
}

function cloneOffers(offers: LiveOfferInput[]): LiveOfferInput[] {
  return offers.map((offer) => ({ ...offer }));
}
