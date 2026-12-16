export type RegionCode = "NP" | "US" | "GB" | "IN" | "JP" | "DE" | "AU" | "CA";
export type CurrencyCode = "NPR" | "USD" | "GBP" | "INR" | "JPY" | "EUR" | "AUD" | "CAD";
export type OfferSort = "recommended" | "lowest" | "fastest-local" | "highest-rated";
export type OfferAward = "Best Overall — Buy Here" | "Lowest Price" | "Top Rated / Fastest Service";
export type MarketLabel = "Great Deal (Below Market)" | "Fair Market Price" | "Overpriced" | "Insufficient market data";
export type FxSource = "live" | "fallback";
export type ProximityKind = "local" | "domestic" | "cross-border";
export type WarrantyAssessment =
  | "Official / Authorized Likely"
  | "Open-Box / Refurbished / Import Risk"
  | "Standard Marketplace Return";

export interface ProximityAssessment {
  kind: ProximityKind;
  label: string;
  detail: string;
  score: number;
}

export interface FxRates {
  USD: number;
  NPR: number;
  GBP: number;
  INR: number;
  JPY: number;
  EUR: number;
  AUD: number;
  CAD: number;
}

export interface BuyerInsights {
  buyerConsensus: string;
  reviewWeightedRating: number;
  reportedReviewCount: number;
  priceDispersionPercent: number;
  pros: string[];
  watchOuts: string[];
  warrantyByOffer: Record<string, WarrantyAssessment>;
}

export interface HistoricalPoint {
  recordedAt: string;
  landedPrice: number;
  currency: CurrencyCode;
  retailer: string;
}

export interface HistoryResult {
  key: string;
  region: RegionCode;
  snapshots: HistoricalPoint[];
  distinctTimestamps: number;
  hasEnoughHistory: boolean;
}

export interface Region {
  code: RegionCode;
  name: string;
  city: string;
  currency: CurrencyCode;
  locale: string;
  symbol: string;
  taxRate: number;
  importDutyRate: number;
  defaultShipping: number;
  usdRate: number;
  countryCode: string;
}

export interface Product {
  id: string;
  name: string;
  brand: string;
  model: string;
  image: string;
  description: string;
  rating: number;
  reviewCount: number;
  keyTakeaway: string;
}

export interface LiveOfferInput {
  id: string;
  retailer: string;
  domain: string;
  fulfillment: "Official / authorized" | "Marketplace" | "Unknown";
  basePrice: number;
  currency?: CurrencyCode;
  sourceCurrency?: CurrencyCode;
  shipping: number;
  shippingCurrency?: CurrencyCode;
  shippingEstimated?: boolean;
  title?: string;
  url?: string;
  delivery?: string;
  deliveryDays?: number;
  reviewCount: number;
  rating?: number;
  condition?: string;
  fulfillmentDetails?: string;
  shippingOrigin?: string;
  sourceProvider?: "Serper" | "SerpApi";
}

export interface Offer extends LiveOfferInput {
  landedPrice: number;
  tax: number;
  marketMedian: number;
  marketDeltaPercent: number;
  marketLabel: MarketLabel;
  valueScore: number;
  proximity: ProximityAssessment;
  awards: OfferAward[];
}

export interface ProductSearchResult {
  query: string;
  normalizedKey: string;
  product: Product;
  region: Region;
  offers: Offer[];
  fxSource: FxSource;
  insights: BuyerInsights;
  marketSpread: {
    lowest: number;
    median: number;
    average: number;
    highest: number;
    count: number;
  };
}
