import type { BuyerInsights, Offer, WarrantyAssessment } from "./types";

export function analyzeBuyerInsights(offers: Offer[]): BuyerInsights {
  const rated = offers.filter((offer) => offer.rating !== undefined && offer.reviewCount > 0);
  const reviewWeight = rated.reduce((sum, offer) => sum + offer.reviewCount, 0);
  const weightedRating = reviewWeight
    ? rated.reduce((sum, offer) => sum + (offer.rating ?? 0) * offer.reviewCount, 0) / reviewWeight
    : 0;
  const landedPrices = offers.map((offer) => offer.landedPrice).filter((price) => price > 0);
  const sorted = [...landedPrices].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const median = sorted.length === 0
    ? 0
    : sorted.length % 2 === 0
      ? (sorted[middle - 1] + sorted[middle]) / 2
      : sorted[middle];
  const lowest = sorted[0] ?? 0;
  const highest = sorted[sorted.length - 1] ?? 0;
  const dispersion = median > 0 ? ((highest - lowest) / median) * 100 : 0;
  const totalReviews = rated.reduce((sum, offer) => sum + offer.reviewCount, 0);

  const consensus = weightedRating > 0
    ? `Review-weighted buyer sentiment averages ${weightedRating.toFixed(1)} across ${totalReviews.toLocaleString()} reported reviews.`
    : "The returned live stores provide no sufficient rating and review volume for a buyer-rating consensus.";
  const dispersionSentence = sorted.length > 1
    ? `Live landed prices span ${dispersion.toFixed(1)}% from lowest to highest relative to the market median.`
    : "Only one live landed price is available, so there is no meaningful market dispersion to compare.";

  const pros: string[] = [];
  const trusted = offers.filter((offer) => (offer.rating ?? 0) >= 4.5 && offer.reviewCount >= 100);
  if (trusted.length > 0) {
    pros.push(`${trusted.length} store${trusted.length === 1 ? "" : "s"} show 4.5+ ratings across 100+ reviews.`);
  }
  const freeShipping = offers.filter((offer) => offer.shipping === 0 && !offer.shippingEstimated);
  if (freeShipping.length > 0) {
    pros.push(`${freeShipping.length} listing${freeShipping.length === 1 ? " includes" : "s include"} clearly reported free shipping.`);
  }
  const belowMarket = offers.filter((offer) => offer.marketDeltaPercent <= -10);
  if (belowMarket.length > 0) {
    pros.push(`${belowMarket.length} listing${belowMarket.length === 1 ? " is" : "s are"} more than 10% below the live market median.`);
  }
  if (pros.length === 0) {
    pros.push("No strong low-price, free-shipping, or high-rating advantage is verified by the live listing data.");
  }

  const watchOuts: string[] = [];
  const thinReviews = offers.filter((offer) => offer.reviewCount > 0 && offer.reviewCount < 15);
  if (thinReviews.length > 0) {
    watchOuts.push(`${thinReviews.length} listing${thinReviews.length === 1 ? " has" : "s have"} fewer than 15 reported reviews.`);
  }
  const noReviews = offers.filter((offer) => offer.reviewCount === 0);
  if (noReviews.length > 0) {
    watchOuts.push(`${noReviews.length} listing${noReviews.length === 1 ? " has" : "s have"} no review volume in the provider response.`);
  }
  const highSurcharges = offers.filter((offer) => {
    const surcharge = offer.shipping + offer.tax;
    return offer.basePrice > 0 && surcharge / offer.basePrice > 0.12;
  });
  if (highSurcharges.length > 0) {
    watchOuts.push(`${highSurcharges.length} listing${highSurcharges.length === 1 ? " has" : "s have"} shipping plus estimated tax above 12% of base price.`);
  }
  const highAnomalies = offers.filter((offer) => offer.marketDeltaPercent >= 25);
  if (highAnomalies.length > 0) {
    watchOuts.push(`${highAnomalies.length} listing${highAnomalies.length === 1 ? " is" : "s are"} more than 25% above the live market median.`);
  }
  if (watchOuts.length === 0) {
    watchOuts.push("No major review-volume, surcharge, or price-anomaly warning was detected.");
  }

  const warrantyByOffer: Record<string, WarrantyAssessment> = {};
  for (const offer of offers) {
    warrantyByOffer[offer.id] = classifyWarranty(offer);
  }

  return {
    buyerConsensus: `${consensus} ${dispersionSentence}`,
    reviewWeightedRating: Math.round(weightedRating * 100) / 100,
    reportedReviewCount: totalReviews,
    priceDispersionPercent: Math.round(dispersion * 10) / 10,
    pros,
    watchOuts,
    warrantyByOffer,
  };
}

export function classifyWarranty(offer: Offer): WarrantyAssessment {
  const productDetails = `${offer.title ?? ""} ${offer.condition ?? ""}`.toLowerCase();
  if (/\b(refurbished|recertified|reconditioned|renewed|open[\s-]?box|used|pre[- ]owned|international version|global rom|no warranty)\b/i.test(productDetails)) {
    return "Open-Box / Refurbished / Import Risk";
  }

  const retailerName = (offer.retailer ?? "").toLowerCase();
  const hasNamedSeller = /\s+[—–-]\s+/.test(retailerName);
  const explicitAuthorization = /\b(?:official|authorized|authorised)\b/i.test(retailerName);
  if (hasNamedSeller && !explicitAuthorization) return "Standard Marketplace Return";
  const retailerDetails = `${retailerName} ${offer.domain ?? ""}`;
  const authorized = [
    "apple", "samsung", "sony", "best buy", "amazon", "walmart", "target",
    "b&h", "bhphotovideo", "newegg", "flipkart", "croma", "daraz mall",
  ];
  if (
    /\bofficial\b/i.test(retailerDetails)
    || /authorized|authorised/i.test(retailerDetails)
    || authorized.some((name) => retailerDetails.includes(name))
  ) {
    const condition = (offer.condition ?? "").toLowerCase();
    if (!condition || /new/i.test(condition)) return "Official / Authorized Likely";
  }
  return "Standard Marketplace Return";
}
