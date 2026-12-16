import { scoreLiveOffers } from "./scoring";
import { analyzeBuyerInsights } from "./insights";
import type { FxRates, FxSource, LiveOfferInput, Product, ProductSearchResult, Region } from "./types";
import { normalizeSearchKey } from "./normalized";

export function createLiveProduct(query: string, offers: LiveOfferInput[]): Product {
  const name = cleanProductName(query, offers);
  const ratedOffers = offers.filter((offer) => offer.rating !== undefined);
  const ratingWeight = ratedOffers.reduce((total, offer) => total + Math.max(offer.reviewCount, 1), 0);
  const rating = ratingWeight
    ? ratedOffers.reduce((total, offer) => total + (offer.rating ?? 0) * Math.max(offer.reviewCount, 1), 0) / ratingWeight
    : 0;
  const reviewCount = ratedOffers.reduce((total, offer) => total + offer.reviewCount, 0);

  return {
    id: `live-${slug(query).slice(0, 48) || "search"}`,
    name,
    brand: name.split(/\s+/)[0] || "Product",
    model: query.slice(0, 48),
    image: "🛍️",
    description: "Current retailer listings returned for this search.",
    rating: Math.round(rating * 10) / 10,
    reviewCount,
    keyTakeaway: reviewCount > 0
      ? "Ratings shown are retailer-provided listing signals; review text was not supplied by the shopping providers."
      : "Retailers did not provide rating or review data for this search.",
  };
}

export function createLiveSearchResult(
  query: string,
  region: Region,
  inputs: LiveOfferInput[],
  fxRates?: FxRates,
  fxSource: FxSource = "fallback",
): ProductSearchResult {
  const offers = scoreLiveOffers(inputs, region, fxRates);
  const landedPrices = offers.map((offer) => offer.landedPrice).sort((a, b) => a - b);
  const middle = Math.floor(landedPrices.length / 2);
  const median = landedPrices.length % 2 === 0
    ? (landedPrices[middle - 1] + landedPrices[middle]) / 2
    : landedPrices[middle];
  const average = landedPrices.reduce((sum, price) => sum + price, 0) / landedPrices.length;

  return {
    query,
    normalizedKey: normalizeSearchKey(query),
    product: createLiveProduct(query, inputs),
    region,
    offers,
    fxSource,
    insights: analyzeBuyerInsights(offers),
    marketSpread: {
      lowest: landedPrices[0],
      median,
      average,
      highest: landedPrices[landedPrices.length - 1],
      count: offers.length,
    },
  };
}

function cleanProductName(query: string, offers: LiveOfferInput[]): string {
  const title = offers.find((offer) => offer.title)?.title;
  return (title ?? query).trim().replace(/\s+/g, " ").slice(0, 140);
}

function slug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}
