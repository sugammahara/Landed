import { FALLBACK_FX_RATES } from "./fx";
import { REGIONS } from "./regions";
import type { CurrencyCode, FxRates, LiveOfferInput, MarketLabel, Offer, OfferAward, ProximityAssessment, Region } from "./types";

export function landedCost(offer: LiveOfferInput, region: Region, fxRates: FxRates = FALLBACK_FX_RATES) {
  const basePrice = convertCurrency(offer.basePrice, offer.currency ?? region.currency, region.currency, fxRates);
  const shipping = convertCurrency(offer.shipping, offer.shippingCurrency ?? offer.currency ?? region.currency, region.currency, fxRates);
  const taxable = basePrice + shipping;
  const tax = taxable * region.taxRate;
  return {
    basePrice: roundMoney(basePrice, region.currency),
    shipping: roundMoney(shipping, region.currency),
    tax: roundMoney(tax, region.currency),
    total: roundMoney(taxable + tax, region.currency),
  };
}

export function scoreLiveOffers(inputs: LiveOfferInput[], region: Region, fxRates: FxRates = FALLBACK_FX_RATES): Offer[] {
  if (inputs.length === 0) return [];

  const prepared = inputs.map((input) => {
    const cost = landedCost(input, region, fxRates);
    return {
      ...input,
      currency: region.currency,
      sourceCurrency: region.currency,
      shippingCurrency: region.currency,
      basePrice: cost.basePrice,
      shipping: cost.shipping,
      landedPrice: cost.total,
      tax: cost.tax,
    };
  });
  const sortedPrices = prepared.map((offer) => offer.landedPrice).sort((a, b) => a - b);
  const middle = Math.floor(sortedPrices.length / 2);
  const median = roundMoney(
    sortedPrices.length % 2 === 0
      ? (sortedPrices[middle - 1] + sortedPrices[middle]) / 2
      : sortedPrices[middle],
    region.currency,
  );
  const lowest = sortedPrices[0];

  const offers: Offer[] = prepared.map((offer) => {
    const marketDeltaPercent = median > 0 ? ((offer.landedPrice - median) / median) * 100 : 0;
    const proximity = assessProximity(offer, region);
    const marketLabel: MarketLabel = prepared.length < 2
      ? "Insufficient market data"
      : marketDeltaPercent < -10
        ? "Great Deal (Below Market)"
        : marketDeltaPercent > 10 ? "Overpriced" : "Fair Market Price";
    const priceScore = lowest > 0 ? Math.min(100, (lowest / offer.landedPrice) * 100) : 0;
    const ratingScore = getRatingScore(offer.rating, offer.reviewCount);
    const deliveryScore = getDeliveryScore(offer);
    const officialScore = offer.fulfillment === "Official / authorized" ? 100 : 40;
    const valueScore = Math.round(
      priceScore * 0.4 +
      ratingScore * 0.25 +
      deliveryScore * 0.15 +
      officialScore * 0.1 +
      proximity.score * 0.1,
    );

    return {
      ...offer,
      proximity,
      marketMedian: median,
      marketDeltaPercent: roundMoney(marketDeltaPercent, "USD"),
      marketLabel,
      valueScore,
      awards: [],
    };
  });

  const bestOverall = offers.reduce((best, current) => current.valueScore > best.valueScore ? current : best);
  const lowestPrice = offers.reduce((best, current) => current.landedPrice < best.landedPrice ? current : best);
  const ratedOffers = offers.filter((offer) => offer.rating !== undefined);
  const highestRatedFastest = ratedOffers.length > 0 ? [...ratedOffers].sort((a, b) => {
    const ratingDifference = (b.rating ?? -1) - (a.rating ?? -1);
    if (ratingDifference !== 0) return ratingDifference;
    return getDeliveryDays(a) - getDeliveryDays(b);
  })[0] : undefined;

  return offers.map((offer) => {
    const awards: OfferAward[] = [];
    if (offer.id === bestOverall.id) awards.push("Best Overall — Buy Here");
    if (offer.id === lowestPrice.id) awards.push("Lowest Price");
    if (offer.id === highestRatedFastest?.id) awards.push("Top Rated / Fastest Service");
    return { ...offer, awards };
  }).sort((a, b) => b.valueScore - a.valueScore);
}

export function assessProximity(offer: LiveOfferInput, region: Region): ProximityAssessment {
  const signals = normalizeLocationText([
    offer.retailer,
    offer.domain,
    offer.delivery,
    offer.fulfillmentDetails,
    offer.shippingOrigin,
  ].filter(Boolean).join(" "));
  const city = normalizeLocationText(region.city);
  const deliveryText = `${offer.delivery ?? ""} ${offer.fulfillmentDetails ?? ""}`;
  const localMatch = Boolean(city && ` ${signals} `.includes(` ${city} `));
  const localDelivery = /\b(same[- ]day|local delivery|nearby|in[- ]stock near|store pickup|pick up in store|pickup today|click and collect)\b/i.test(deliveryText);
  if (localMatch || localDelivery) {
    return {
      kind: "local",
      label: `Local / Near ${region.city}`,
      detail: localMatch ? `Listing or fulfillment details mention ${region.city}.` : "Local delivery or pickup is stated in the listing.",
      score: 100,
    };
  }

  const originText = normalizeLocationText(offer.shippingOrigin ?? "");
  const domesticOrigin = originText.includes(normalizeLocationText(region.name))
    || originText.split(" ").includes(region.countryCode.toLowerCase());
  const originMarket = getDomainRegion(offer.domain);
  const domesticDomain = originMarket === region.code;
  const deliveryDays = offer.deliveryDays ?? Number.POSITIVE_INFINITY;
  const fastDelivery = deliveryDays <= 3 || /\b(express|next[- ]day|same[- ]day|1[- ]?3 days?)\b/i.test(deliveryText);
  const international = /\b(cross[- ]border|international|imported|overseas)\b/i.test(
    `${offer.fulfillmentDetails ?? ""} ${offer.shippingOrigin ?? ""} ${offer.delivery ?? ""}`,
  );

  if ((domesticOrigin || domesticDomain) && fastDelivery && !international) {
    return {
      kind: "domestic",
      label: `Fast Domestic (${region.name})`,
      detail: domesticOrigin ? "Domestic shipping origin and a fast delivery signal were reported." : "Domestic retailer domain and a fast delivery signal were detected.",
      score: 78,
    };
  }

  if (international || (originMarket !== undefined && originMarket !== region.code)) {
    return {
      kind: "cross-border",
      label: "Cross-Border / Longer Transit",
      detail: "International shipping or a foreign retailer market is indicated.",
      score: 20,
    };
  }

  return {
    kind: "cross-border",
    label: "Cross-Border / Longer Transit",
    detail: domesticDomain || domesticOrigin
      ? "Domestic retailer signal found, but delivery speed or local availability was not provided."
      : "Shipping origin and local fulfillment were not verified by the provider.",
    score: domesticDomain || domesticOrigin ? 45 : 35,
  };
}

function getDomainRegion(domain: string): Region["code"] | undefined {
  const hostname = domain.toLowerCase().replace(/^www\./, "");
  const suffixes: Record<Region["code"], string[]> = {
    NP: [".com.np", ".np"],
    US: [".us"],
    GB: [".co.uk", ".uk"],
    IN: [".co.in", ".in"],
    JP: [".co.jp", ".jp"],
    DE: [".de"],
    AU: [".com.au", ".au"],
    CA: [".ca"],
  };
  return REGIONS.find((region) => suffixes[region.code].some((suffix) => hostname.endsWith(suffix)))?.code;
}

function normalizeLocationText(value: string): string {
  return value.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
}

function getRatingScore(rating: number | undefined, reviewCount: number): number {
  if (rating === undefined) return 50;
  const normalizedRating = Math.max(0, Math.min(100, (rating / 5) * 100));
  const reviewVolume = Math.min(100, Math.log10(Math.max(1, reviewCount) + 1) * 25);
  return normalizedRating * 0.8 + reviewVolume * 0.2;
}

function getDeliveryScore(offer: LiveOfferInput): number {
  const hasFreeShipping = offer.shipping === 0 && !offer.shippingEstimated;
  const deliveryDays = getDeliveryDays(offer);
  const deliverySpeed = deliveryDays === Number.POSITIVE_INFINITY
    ? 50
    : Math.max(0, 100 - deliveryDays * 7);
  const shippingScore = offer.shippingEstimated ? 50 : hasFreeShipping ? 100 : 35;
  return shippingScore * 0.4 + deliverySpeed * 0.6;
}

function getDeliveryDays(offer: LiveOfferInput): number {
  return offer.deliveryDays ?? Number.POSITIVE_INFINITY;
}

function convertCurrency(amount: number, from: CurrencyCode, to: CurrencyCode, fxRates: FxRates): number {
  if (from === to) return amount;
  return amount / fxRates[from] * fxRates[to];
}

export function roundMoney(value: number, currency: CurrencyCode): number {
  return currency === "JPY" || currency === "INR" || currency === "NPR"
    ? Math.round(value)
    : Math.round(value * 100) / 100;
}
