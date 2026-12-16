"use client";

import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowDown, ArrowRight, BadgeCheck, Bell, Check, ChevronDown, Clock3, Command,
  ExternalLink, Globe2, Info, MapPin, Search, Share2, ShieldCheck, Sparkles, Star, Truck, X, Zap,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { REGIONS, getRegion } from "@/lib/regions";
import { getSearchSuggestions, getTrendingKeywords, type SearchSuggestion } from "@/lib/searchSuggestions";
import type { Offer, OfferSort, ProductSearchResult, RegionCode, HistoryResult } from "@/lib/types";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

const CHART_COLORS = ["#8b85ff", "#42d5b3", "#f7b955", "#4cc9ed", "#f17f9b", "#9aa7ba"];
const LOCATION_STORAGE_KEY = "landed.search-location";
const RECENT_SEARCHES_STORAGE_KEY = "landed.recent-searches";
const MAX_RECENT_SEARCHES = 8;

function isRegionCode(value: unknown): value is RegionCode {
  return typeof value === "string" && REGIONS.some((item) => item.code === value);
}

function validCity(value: string | null | undefined): value is string {
  return typeof value === "string"
    && value.trim().length > 0
    && value.trim().length <= 80
    && !/[\u0000-\u001f\u007f]/.test(value);
}

function loadSavedLocation(): { regionCode: RegionCode; city: string } | undefined {
  try {
    const stored = window.localStorage.getItem(LOCATION_STORAGE_KEY);
    if (!stored) return undefined;
    const parsed: unknown = JSON.parse(stored);
    return isSavedLocation(parsed) ? parsed : undefined;
  } catch (storageError) {
    console.warn("Could not restore the saved search location:", storageError);
    return undefined;
  }
}

function getRecentSearchesStorageKey(regionCode: RegionCode): string {
  return `${RECENT_SEARCHES_STORAGE_KEY}.${regionCode}`;
}

function loadRecentSearches(regionCode: RegionCode): string[] {
  try {
    const stored = window.localStorage.getItem(getRecentSearchesStorageKey(regionCode));
    if (!stored) return [];
    const parsed: unknown = JSON.parse(stored);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((value): value is string => typeof value === "string")
      .map((value) => value.trim())
      .filter(Boolean)
      .slice(0, MAX_RECENT_SEARCHES);
  } catch (storageError) {
    console.warn("Could not restore recent searches:", storageError);
    return [];
  }
}

function saveRecentSearch(query: string, regionCode: RegionCode): string[] {
  const recent = loadRecentSearches(regionCode);
  const next = [
    query.trim(),
    ...recent.filter((item) => item.toLowerCase() !== query.trim().toLowerCase()),
  ].slice(0, MAX_RECENT_SEARCHES);
  try {
    window.localStorage.setItem(getRecentSearchesStorageKey(regionCode), JSON.stringify(next));
  } catch (storageError) {
    console.warn("Could not save recent searches:", storageError);
  }
  return next;
}

function clearSavedRecentSearches(regionCode: RegionCode) {
  try {
    window.localStorage.removeItem(getRecentSearchesStorageKey(regionCode));
  } catch (storageError) {
    console.warn("Could not clear recent searches:", storageError);
  }
}

function syncSearchUrl(query: string, regionCode: RegionCode, city: string) {
  const url = new URL(window.location.href);
  url.searchParams.set("q", query);
  url.searchParams.set("region", regionCode);
  url.searchParams.set("city", city);
  window.history.replaceState(window.history.state, "", url);
}

function money(amount: number, currency: string, locale: string) {
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
      maximumFractionDigits: ["JPY", "NPR", "INR"].includes(currency) ? 0 : 2,
    }).format(amount);
  } catch {
    return `${currency} ${amount.toLocaleString()}`;
  }
}

function offerSourceLabel(offer: Offer): string {
  if (!offer.url) return "Live retailer listing";
  try {
    return new URL(offer.url).hostname.replace(/^www\./i, "");
  } catch {
    return "Live retailer listing";
  }
}

function AppMark() {
  return <div className="brand-mark" aria-hidden="true"><span /><span /><span /><span /></div>;
}

interface OfferKeywordFilter {
  id: string;
  label: string;
  count: number;
  matches: (offer: Offer) => boolean;
}

function getOfferKeywordFilters(offers: Offer[], city: string): OfferKeywordFilter[] {
  const baseFilters: Omit<OfferKeywordFilter, "count">[] = [
    {
      id: "brand-new",
      label: "Brand New",
      matches: (offer) => /\b(?:brand\s+new|new)\b/i.test(`${offer.condition ?? ""} ${offer.title ?? ""}`),
    },
    {
      id: "authorized",
      label: "Official / Authorized",
      matches: (offer) => offer.fulfillment === "Official / authorized",
    },
    {
      id: "free-shipping",
      label: "Free Shipping",
      matches: (offer) => offer.shipping === 0 && !offer.shippingEstimated,
    },
    {
      id: "near-city",
      label: `Near ${city}`,
      matches: (offer) => offer.proximity.kind === "local",
    },
  ];

  const filters = baseFilters.flatMap((filter) => {
    const count = offers.filter(filter.matches).length;
    return count > 0 ? [{ ...filter, count }] : [];
  });
  const variantCounts = new Map<string, number>();

  for (const offer of offers) {
    const title = offer.title ?? "";
    const variants = title.match(/\b(?:\d+\s?GB|\d+\s?TB|RTX\s?\d{3,4}|M[1-5]|Pro|Plus|Ultra|Max|ANC|OLED)\b/gi) ?? [];
    for (const match of new Set(variants.map(normalizeVariantLabel))) {
      variantCounts.set(match, (variantCounts.get(match) ?? 0) + 1);
    }
  }

  const variantFilters = [...variantCounts.entries()]
    .sort(([labelA, countA], [labelB, countB]) => countB - countA || labelA.localeCompare(labelB))
    .map(([label, count]) => ({
      id: `variant-${label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
      label,
      count,
      matches: (offer: Offer) => {
        const pattern = escapeRegExp(label)
          .replace(/^(\d+)(GB|TB)$/i, "$1\\s?$2")
          .replace(/\s+/g, "\\s+");
        return new RegExp(`\\b${pattern}\\b`, "i").test(offer.title ?? "");
      },
    }));

  return [...filters, ...variantFilters].slice(0, 8);
}

function normalizeVariantLabel(value: string): string {
  const normalized = value.trim().replace(/\s+/g, " ").toUpperCase().replace(/^(\d+)\s+(GB|TB)$/, "$1$2");
  if (["PRO", "PLUS", "ULTRA", "MAX"].includes(normalized)) {
    return normalized[0] + normalized.slice(1).toLowerCase();
  }
  return normalized;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function BuyerInsightsPanel({ result }: { result: ProductSearchResult }) {
  const insights = result.insights;
  const sentimentWidth = Math.min(100, insights.reviewWeightedRating * 20);
  const dispersionWidth = Math.min(100, insights.priceDispersionPercent * 2);
  const warranty = (offer: Offer) => insights.warrantyByOffer[offer.id];
  return (
    <section className="panel buyer-insights-panel">
      <div className="section-heading">
        <div>
          <div className="eyebrow"><ShieldCheck size={12} /> BUYER INTELLIGENCE & REVIEW RADAR</div>
          <h2>What the live listings tell us</h2>
        </div>
        <span className="insights-zero-cost">No AI API · $0 analysis cost</span>
      </div>
      <p className="buyer-consensus">{insights.buyerConsensus}</p>
      <div className="insight-radar">
        <article className="radar-card sentiment-card">
          <div><small>REVIEW-WEIGHTED RATING</small><strong>{insights.reviewWeightedRating > 0 ? `${insights.reviewWeightedRating.toFixed(1)} / 5` : "Not provided"}</strong></div>
          <div className="radar-meter"><i style={{ width: `${sentimentWidth}%` }} /></div>
          <p>{insights.reportedReviewCount.toLocaleString()} provider-reported reviews across live listings</p>
        </article>
        <article className="radar-card dispersion-card">
          <div><small>LIVE PRICE DISPERSION</small><strong>{insights.priceDispersionPercent.toFixed(1)}%</strong></div>
          <div className="radar-meter"><i style={{ width: `${dispersionWidth}%` }} /></div>
          <p>{insights.priceDispersionPercent < 15 ? "Tight market" : "Wide price gap"} · relative to the market median</p>
        </article>
      </div>
      <div className="insights-grid">
        <div className="insights-list advantage-card">
          <h3>Verified advantages</h3>
          {insights.pros.map((item) => <p key={item}><BadgeCheck size={14} />{item}</p>)}
        </div>
        <div className="insights-list watchouts risk-card">
          <h3>Risk alerts</h3>
          {insights.watchOuts.map((item) => <p key={item}><Info size={14} />{item}</p>)}
        </div>
      </div>
      <div className="warranty-grid">
        {result.offers.map((offer) => {
          const assessment = warranty(offer);
          return (
            <div className="warranty-item" key={offer.id}>
              <div className="trust-matrix-store"><b>{offer.retailer}</b><ProximityPill offer={offer} /></div>
              <WarrantyPill assessment={assessment} />
              <small>Listing signal only · confirm warranty and returns with the seller.</small>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function ProximityPill({ offer }: { offer: Offer }) {
  const icon = offer.proximity.kind === "local"
    ? <MapPin size={11} />
    : offer.proximity.kind === "domestic"
      ? <Truck size={11} />
      : <Globe2 size={11} />;
  return <span className={`proximity-pill proximity-${offer.proximity.kind}`} title={offer.proximity.detail}>{icon}{offer.proximity.label}</span>;
}

function WarrantyPill({ assessment }: { assessment: ProductSearchResult["insights"]["warrantyByOffer"][string] }) {
  const style = assessment.includes("Risk") ? "risk" : assessment.includes("Official") ? "likely" : "standard";
  return <span className={`warranty-badge ${style}`}><ShieldCheck size={11} />{assessment}</span>;
}

function HistoricalTrend({ history, result }: { history: HistoryResult | null; result: ProductSearchResult }) {
  if (!history?.hasEnoughHistory) {
    return (
      <section className="panel history-panel">
        <div className="section-heading">
          <div>
            <div className="eyebrow">PRICE HISTORY</div>
            <h2>Recording real snapshots</h2>
            <p>Live offers use {result.region.city}; saved history is grouped by country market and needs two distinct timestamps.</p>
          </div>
          <span className="live-pill"><i /> Recording live searches</span>
        </div>
      </section>
    );
  }

  const timestampMap = new Map<string, Record<string, string | number>>();
  for (const point of history.snapshots) {
    const label = new Date(point.recordedAt).toLocaleDateString(result.region.locale, { month: "short", day: "numeric" });
    const row = timestampMap.get(label) ?? { label };
    row[point.retailer] = point.landedPrice;
    timestampMap.set(label, row);
  }
  const data = [...timestampMap.values()];
  const retailerNames = [...new Set(history.snapshots.map((point) => point.retailer))].slice(0, 6);
  return (
    <section className="panel history-panel" id="history">
      <div className="section-heading">
        <div>
          <div className="eyebrow">REAL POSTGRESQL HISTORY</div>
          <h2>Historical landed-price trend</h2>
          <p>{history.distinctTimestamps} distinct timestamps · country-market history; live offers for {result.region.city}.</p>
        </div>
        <span className="live-pill"><i /> Persistent snapshots</span>
      </div>
      <div className="history-chart">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 12, right: 10, left: 0, bottom: 4 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="rgba(128,132,155,.15)" />
            <XAxis dataKey="label" tick={{ fontSize: 10 }} />
            <YAxis tick={{ fontSize: 10 }} tickFormatter={(value: number) => money(Number(value), result.region.currency, result.region.locale)} />
            <Tooltip formatter={(value: number | string) => money(Number(value), result.region.currency, result.region.locale)} />
            {retailerNames.map((name, index) => (
              <Line key={name} type="monotone" dataKey={name} stroke={CHART_COLORS[index % CHART_COLORS.length]} strokeWidth={2} dot={{ r: 3 }} connectNulls />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
}

function LivePriceSpread({ result }: { result: ProductSearchResult }) {
  const { lowest, median, average, highest } = result.marketSpread;
  const span = Math.max(highest - lowest, highest * 0.02, 0.01);
  const position = (value: number) => `${Math.max(0, Math.min(100, ((value - lowest) / span) * 100))}%`;
  const sortedOffers = [...result.offers].sort((a, b) => a.landedPrice - b.landedPrice);

  return (
    <section className="panel spread-panel" id="spread">
      <div className="section-heading">
        <div>
          <div className="eyebrow"><span className="live-dot" /> LIVE MARKET SNAPSHOT</div>
          <h2>Price spread across {result.offers.length} {result.offers.length === 1 ? "store" : "stores"}</h2>
          <p>Current landed prices from the listings returned for {result.region.city}.</p>
        </div>
        <span className="live-pill"><i /> Live results</span>
      </div>
      <div className="spread-summary">
        <div><small>LOWEST</small><b>{money(lowest, result.region.currency, result.region.locale)}</b></div>
        <div><small>MEDIAN</small><b>{money(median, result.region.currency, result.region.locale)}</b></div>
        <div><small>AVERAGE</small><b>{money(average, result.region.currency, result.region.locale)}</b></div>
        <div><small>HIGHEST</small><b>{money(highest, result.region.currency, result.region.locale)}</b></div>
      </div>
      <div className="spread-chart">
        <div className="spread-axis"><span>{money(lowest, result.region.currency, result.region.locale)}</span><span>{money(highest, result.region.currency, result.region.locale)}</span></div>
        {sortedOffers.map((offer, index) => (
          <div className="spread-row" key={offer.id}>
            <span className="spread-store" title={offer.retailer}>{offer.retailer}</span>
            <div className="spread-track">
              <i className="spread-average-marker" style={{ left: position(average) }} title={`Live market average ${money(average, result.region.currency, result.region.locale)}`} />
              <i className="spread-median-marker" style={{ left: position(median) }} title={`Live market median ${money(median, result.region.currency, result.region.locale)}`} />
              <span className="spread-price-marker" style={{ left: position(offer.landedPrice), "--marker-color": CHART_COLORS[index % CHART_COLORS.length] } as CSSProperties} title={`${offer.retailer}: ${money(offer.landedPrice, result.region.currency, result.region.locale)}`} />
            </div>
            <b className="spread-price">{money(offer.landedPrice, result.region.currency, result.region.locale)}</b>
          </div>
        ))}
      </div>
      <div className="spread-legend"><span><i className="legend-average" />Market average</span><span><i className="legend-median" />Market median</span><span><i className="legend-store" />Store landed price</span></div>
    </section>
  );
}

function AlertDialog({ result, onClose }: { result: ProductSearchResult; onClose: () => void }) {
  const [channel, setChannel] = useState<"email" | "telegram" | "whatsapp">("email");
  const [contact, setContact] = useState("");
  const [targetPrice, setTargetPrice] = useState(Math.floor(Math.min(...result.offers.map((offer) => offer.landedPrice)) * 0.9));
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState("");
  const [saved, setSaved] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage("");
    setSubmitting(true);
    try {
      const response = await fetch("/api/alerts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          productId: result.product.id,
          query: result.query,
          regionCode: result.region.code,
          contact,
          channel,
          targetPrice,
          currency: result.region.currency,
        }),
      });
      const payload = await response.json() as { error?: string; message?: string };
      if (!response.ok) throw new Error(payload.error ?? "Could not save your alert.");
      setSaved(true);
      setMessage(payload.message ?? "Your price alert is saved.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not save your alert.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <motion.section className="alert-dialog" role="dialog" aria-modal="true" aria-labelledby="alert-title" initial={{ opacity: 0, y: 20, scale: .98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 20, scale: .98 }}>
        <button className="dialog-close" onClick={onClose} aria-label="Close dialog"><X size={18} /></button>
        <div className="dialog-icon"><Bell size={20} /></div>
        <p className="eyebrow">TRACK A LIVE LISTING</p>
        <h2 id="alert-title">Set a price alert</h2>
        <p className="dialog-description">Save a target for {result.product.name} in {result.region.city}. Persistent tracking and message delivery need server-side integrations.</p>
        {!saved ? <form onSubmit={submit}>
          <label className="field-label" htmlFor="target-price">Notify me below</label>
          <div className="target-input"><span>{result.region.symbol}</span><input id="target-price" type="number" min="1" step="any" value={targetPrice} onChange={(event) => setTargetPrice(Number(event.target.value))} required /></div>
          <label className="field-label">Send notification by</label>
          <div className="channel-tabs" role="group" aria-label="Notification channel">
            {(["email", "telegram", "whatsapp"] as const).map((option) => <button type="button" className={channel === option ? "active" : ""} key={option} onClick={() => setChannel(option)}>{option[0].toUpperCase() + option.slice(1)}</button>)}
          </div>
          <label className="field-label" htmlFor="contact">{channel === "email" ? "Email address" : channel === "telegram" ? "Telegram username" : "WhatsApp phone number"}</label>
          <input className="contact-input" id="contact" type={channel === "email" ? "email" : "text"} placeholder={channel === "email" ? "you@example.com" : channel === "telegram" ? "@yourhandle" : "+1 555 000 0000"} value={contact} onChange={(event) => setContact(event.target.value)} required maxLength={254} />
          {message && <p className="form-message error">{message}</p>}
          <button type="submit" className="primary-button submit-alert" disabled={submitting}>{submitting ? <span className="spinner" /> : <Bell size={16} />}{submitting ? "Saving alert..." : "Create price alert"}</button>
          <div className="privacy-note"><ShieldCheck size={14} /> No account needed. Your contact is only used for this alert.</div>
        </form> : <div className="alert-success"><span><Check size={17} /></span><p>{message}</p><button className="primary-button submit-alert" onClick={onClose}>Done</button></div>}
      </motion.section>
    </div>
  );
}

export default function Home() {
  const [result, setResult] = useState<ProductSearchResult | null>(null);
  const [regionCode, setRegionCode] = useState<RegionCode>("NP");
  const [regionCity, setRegionCity] = useState(getRegion("NP").city);
  const [regionCityDraft, setRegionCityDraft] = useState(getRegion("NP").city);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [recentSearches, setRecentSearches] = useState<string[]>([]);
  const [searchSuggestionsOpen, setSearchSuggestionsOpen] = useState(false);
  const [activeSuggestionIndex, setActiveSuggestionIndex] = useState(-1);
  const [activeKeywordFilterId, setActiveKeywordFilterId] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState<OfferSort>("recommended");
  const [authorizedOnly, setAuthorizedOnly] = useState(false);
  const [freeShippingOnly, setFreeShippingOnly] = useState(false);
  const [ratedOnly, setRatedOnly] = useState(false);
  const [alertOpen, setAlertOpen] = useState(false);
  const [lightMode, setLightMode] = useState(false);
  const [regionOpen, setRegionOpen] = useState(false);
  const [locationReady, setLocationReady] = useState(false);
  const [locationSaved, setLocationSaved] = useState(false);
  const [locationPromptOpen, setLocationPromptOpen] = useState(false);
  const [pendingQuery, setPendingQuery] = useState("");
  const [promptCity, setPromptCity] = useState("");
  const [locating, setLocating] = useState(false);
  const [locationMessage, setLocationMessage] = useState("");
  const [shareMessage, setShareMessage] = useState("");
  const [history, setHistory] = useState<HistoryResult | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const initialUrlHandled = useRef(false);
  const region = { ...getRegion(regionCode), city: regionCity };

  useEffect(() => {
    setRecentSearches(loadRecentSearches(regionCode));
    setActiveSuggestionIndex(-1);
  }, [regionCode]);

  const runSearch = useCallback(async (nextQuery = query, nextRegion = regionCode, nextCity = regionCity) => {
    const clean = nextQuery.trim();
    if (!clean) {
      setError("Enter a product name, model number, or product URL.");
      return;
    }
    setLoading(true);
    setError("");
    setResult(null);
    setQuery(clean);
    setSearchSuggestionsOpen(false);
    setActiveSuggestionIndex(-1);
    setActiveKeywordFilterId(null);
    setRegionCode(nextRegion);
    setRegionCity(nextCity);
    setRegionCityDraft(nextCity);
    setLocationSaved(true);
    setLocationPromptOpen(false);
    setPendingQuery("");
    saveLocation(nextRegion, nextCity);
    try {
      const params = new URLSearchParams({ q: clean, region: nextRegion, city: nextCity });
      const response = await fetch(`/api/search?${params}`, { cache: "no-store" });
      const payload = await response.json() as ProductSearchResult | { error: string };
      if (!response.ok || "error" in payload) throw new Error("error" in payload ? payload.error : "Live store search failed.");
      if (payload.offers.length === 0) throw new Error(`No live store listings found for this query in ${getRegion(nextRegion).name}. Try a broader model name or switch region.`);
      setResult(payload);
      setRecentSearches(saveRecentSearch(clean, nextRegion));
      syncSearchUrl(clean, nextRegion, nextCity);
      setHistory(null);
      void fetch(`/api/history?key=${encodeURIComponent(payload.normalizedKey)}&region=${nextRegion}`, { cache: "no-store" })
        .then(async (historyResponse) => historyResponse.ok ? historyResponse.json() as Promise<HistoryResult> : null)
        .then((historyPayload) => setHistory(historyPayload))
        .catch(() => setHistory(null));
    } catch (searchError) {
      setError(searchError instanceof Error ? searchError.message : "Live store search failed. Please try again.");
    } finally {
      setLoading(false);
    }
  }, [query, regionCode, regionCity]);

  const submitSearch = useCallback((nextQuery = query, nextRegion = regionCode, nextCity = regionCity) => {
    const clean = nextQuery.trim();
    if (!clean) {
      setError("Enter a product name, model number, or product URL.");
      return;
    }
    setQuery(clean);
    setSearchSuggestionsOpen(false);
    setActiveSuggestionIndex(-1);
    if (!locationReady || !locationSaved) {
      setPendingQuery(clean);
      setPromptCity("");
      setLocationPromptOpen(true);
      setError("");
      return;
    }
    void runSearch(clean, nextRegion, nextCity);
  }, [locationReady, locationSaved, query, regionCode, regionCity, runSearch]);

  const selectSuggestion = (suggestion: SearchSuggestion) => {
    setQuery(suggestion.query);
    setSearchSuggestionsOpen(false);
    setActiveSuggestionIndex(-1);
    submitSearch(suggestion.query);
  };

  const useMyLocation = useCallback(() => {
    if (!navigator.geolocation) {
      setLocationMessage("Location detection is not available in this browser. Choose a market below.");
      return;
    }

    setLocating(true);
    setLocationMessage("");
    navigator.geolocation.getCurrentPosition(async ({ coords }) => {
      try {
        const response = await fetch("/api/location", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ latitude: coords.latitude, longitude: coords.longitude }),
          cache: "no-store",
        });
        const payload = await response.json() as { regionCode?: RegionCode; city?: string; error?: string };
        if (!response.ok || !payload.regionCode || !payload.city) {
          throw new Error(payload.error ?? "Your location could not be matched to a supported market.");
        }

        setRegionOpen(false);
        setLocationPromptOpen(false);
        setRegionCityDraft(payload.city);
        saveLocation(payload.regionCode, payload.city);
        setLocationSaved(true);
        setLocationMessage(`Using ${payload.city}, ${getRegion(payload.regionCode).name}.`);
        const searchQuery = pendingQuery.trim() || query.trim();
        if (searchQuery) {
          void runSearch(searchQuery, payload.regionCode, payload.city);
        } else {
          setRegionCode(payload.regionCode);
          setRegionCity(payload.city);
        }
      } catch (locationError) {
        setLocationMessage(locationError instanceof Error ? locationError.message : "Location detection failed. Choose a market below.");
      } finally {
        setLocating(false);
      }
    }, (geolocationError) => {
      const message = geolocationError.code === geolocationError.PERMISSION_DENIED
        ? "Location permission was denied. Choose a market below or allow access in your browser."
        : geolocationError.code === geolocationError.TIMEOUT
          ? "Location detection timed out. Try again or choose a market below."
          : "Your location could not be determined. Choose a market below.";
      setLocationMessage(message);
      setLocating(false);
    }, { enableHighAccuracy: false, maximumAge: 300000, timeout: 12000 });
  }, [pendingQuery, query, runSearch]);

  const choosePromptLocation = useCallback((code: RegionCode, city: string) => {
    const cleanCity = city.trim();
    if (!validCity(cleanCity)) {
      setLocationMessage("Enter a city name with 80 characters or fewer.");
      return;
    }
    const searchQuery = pendingQuery.trim();
    setRegionCode(code);
    setRegionCity(cleanCity);
    setRegionCityDraft(cleanCity);
    setLocationSaved(true);
    setLocationPromptOpen(false);
    setLocationMessage("");
    saveLocation(code, cleanCity);
    if (searchQuery) void runSearch(searchQuery, code, cleanCity);
  }, [pendingQuery, runSearch]);

  const shareDeal = useCallback(async () => {
    if (!result) return;
    const shareWinner = result.offers.find((offer) => offer.awards.includes("Best Overall — Buy Here"));
    if (!shareWinner) return;
    const shareUrl = new URL(window.location.href);
    shareUrl.searchParams.set("q", result.query);
    shareUrl.searchParams.set("region", result.region.code);
    shareUrl.searchParams.set("city", result.region.city);
    const savings = result.marketSpread.median - shareWinner.landedPrice;
    const savingsMessage = savings > 0
      ? `${money(savings, result.region.currency, result.region.locale)} below the live market median`
      : `market median ${money(result.marketSpread.median, result.region.currency, result.region.locale)}`;
    const summary = `Best place to buy ${result.product.name} near ${result.region.city}: ${shareWinner.retailer} at ${money(shareWinner.landedPrice, result.region.currency, result.region.locale)} (${savingsMessage}).`;
    const shareData = {
      title: `Best place to buy ${result.product.name} near ${result.region.city}`,
      text: summary,
      url: shareUrl.toString(),
    };

    try {
      if (navigator.share && window.matchMedia("(max-width: 720px)").matches) {
        await navigator.share(shareData);
        setShareMessage("Shared");
      } else {
        await navigator.clipboard.writeText(`${summary}\n${shareUrl}`);
        setShareMessage("Copied!");
      }
    } catch (shareError) {
      if (shareError instanceof DOMException && shareError.name === "AbortError") return;
      try {
        await navigator.clipboard.writeText(`${summary}\n${shareUrl}`);
        setShareMessage("Copied!");
      } catch (clipboardError) {
        console.error("Could not share or copy the deal:", clipboardError);
        setShareMessage("Could not copy the deal link.");
      }
    }
    window.setTimeout(() => setShareMessage(""), 2500);
  }, [result]);

  useEffect(() => {
    if (initialUrlHandled.current) return;
    initialUrlHandled.current = true;

    const params = new URLSearchParams(window.location.search);
    const initialQuery = params.get("q")?.trim() ?? "";
    const requestedRegion = REGIONS.find((item) => item.code === params.get("region")?.toUpperCase());
    const urlCity = params.get("city");
    const previous = loadSavedLocation();
    const saved = requestedRegion
      ? {
          regionCode: requestedRegion.code,
          city: validCity(urlCity)
            ? urlCity.trim()
            : previous?.regionCode === requestedRegion.code ? previous.city : requestedRegion.city,
        }
      : previous;
    setLocationReady(true);

    if (saved) {
      setRegionCode(saved.regionCode);
      setRegionCity(saved.city);
      setRegionCityDraft(saved.city);
      setLocationSaved(true);
      saveLocation(saved.regionCode, saved.city);
      if (initialQuery) {
        setQuery(initialQuery);
        void runSearch(initialQuery, saved.regionCode, saved.city);
      }
    } else if (initialQuery) {
      setQuery(initialQuery);
      setPendingQuery(initialQuery);
      setLocationPromptOpen(true);
    }
  }, [runSearch]);

  const applyRegionCity = useCallback((city = regionCityDraft) => {
    const cleanCity = city.trim();
    if (!validCity(cleanCity)) {
      setLocationMessage("Enter a city name with 80 characters or fewer.");
      return;
    }
    setRegionOpen(false);
    setRegionCity(cleanCity);
    setRegionCityDraft(cleanCity);
    setLocationSaved(true);
    setLocationMessage("");
    saveLocation(regionCode, cleanCity);
    if (query.trim()) void runSearch(query, regionCode, cleanCity);
  }, [query, regionCode, regionCityDraft, runSearch]);

  useEffect(() => {
    function handleShortcut(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        searchRef.current?.focus();
        setSearchSuggestionsOpen(true);
      }
      if (event.key === "Escape") {
        setRegionOpen(false);
        setSearchSuggestionsOpen(false);
        setActiveSuggestionIndex(-1);
      }
    }
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, []);

  const trendingKeywords = useMemo(() => getTrendingKeywords(regionCode), [regionCode]);
  const suggestions = useMemo(
    () => getSearchSuggestions(query, regionCode, recentSearches),
    [query, regionCode, recentSearches],
  );
  const recentSuggestions = suggestions.filter((suggestion) => suggestion.isRecent);
  const catalogSuggestions = suggestions.filter((suggestion) => !suggestion.isRecent);
  const offerKeywordFilters = useMemo(
    () => result ? getOfferKeywordFilters(result.offers, result.region.city) : [],
    [result],
  );

  const visibleOffers = useMemo(() => {
    if (!result) return [];
    const activeKeywordFilter = offerKeywordFilters.find((filter) => filter.id === activeKeywordFilterId);
    return result.offers.filter((offer) => {
      if (freeShippingOnly && (offer.shipping !== 0 || offer.shippingEstimated)) return false;
      if (ratedOnly && (offer.rating ?? 0) < 4) return false;
      if (authorizedOnly && offer.fulfillment !== "Official / authorized") return false;
      if (activeKeywordFilter && !activeKeywordFilter.matches(offer)) return false;
      return true;
    }).sort((a, b) => sortOffers(a, b, sortBy));
  }, [result, authorizedOnly, freeShippingOnly, ratedOnly, sortBy, offerKeywordFilters, activeKeywordFilterId]);

  const winner = result?.offers.find((offer) => offer.awards.includes("Best Overall — Buy Here"));
  const lowestPrice = result?.offers.find((offer) => offer.awards.includes("Lowest Price"));
  const topRated = result?.offers.find((offer) => offer.awards.includes("Top Rated / Fastest Service"));
  const clearRecentSearches = () => {
    clearSavedRecentSearches(regionCode);
    setRecentSearches([]);
    setActiveSuggestionIndex(-1);
  };
  const renderSuggestion = (suggestion: SearchSuggestion, index: number) => (
    <button
      className={index === activeSuggestionIndex ? "suggestion active" : "suggestion"}
      id={`search-suggestion-${index}`}
      key={`${suggestion.isRecent ? "recent" : "catalog"}-${suggestion.query}`}
      type="button"
      role="option"
      aria-selected={index === activeSuggestionIndex}
      onMouseEnter={() => setActiveSuggestionIndex(index)}
      onClick={() => selectSuggestion(suggestion)}
    >
      <span className="suggestion-main">
        {suggestion.isRecent && <Clock3 size={14} aria-hidden="true" />}
        <span className="suggestion-name">{suggestion.query}</span>
      </span>
      <span className={suggestion.isRecent ? "suggestion-category recent" : "suggestion-category"}>{suggestion.category}</span>
      <span className="suggestion-hint">Compare prices <ExternalLink size={11} aria-hidden="true" /></span>
    </button>
  );

  return (
    <main className={lightMode ? "app-shell live-app light-mode" : "app-shell live-app"}>
      <header className="topbar">
        <a className="brand" href="#" aria-label="Landed home"><AppMark /><span>landed<span className="brand-period">.</span></span></a>
        <nav className="main-nav" aria-label="Main navigation"><a className="nav-active" href="#search">Compare</a><a href="#compare">Where to buy</a><a href="#spread">Live price spread</a></nav>
        <div className="top-actions">
          <div className="region-wrap">
            <button className="location-pill" onClick={() => setRegionOpen((open) => !open)} aria-expanded={regionOpen} title="Change your city or market"><MapPin size={14} /><span>{region.city}, {region.code}</span><span className="pill-currency">{region.currency}</span><ChevronDown size={13} /></button>
            <AnimatePresence>{regionOpen && <motion.div className="region-menu" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }}>
              <div className="region-menu-title"><Globe2 size={14} /> Search location</div>
              <button className="detect-location-button" onClick={useMyLocation} disabled={locating}><MapPin size={14} />{locating ? "Detecting location..." : "Use my location"}</button>
              <p className="location-privacy-note">Browser permission is required. Coordinates are sent to a free geocoder and are not saved by this app; only your selected city and market are stored in this browser.</p>
              {locationMessage && <p className="location-status" role="status">{locationMessage}</p>}
              <label className="region-city-switch"><span>Search city in {region.name}</span><input value={regionCityDraft} onChange={(event) => setRegionCityDraft(event.target.value)} maxLength={80} aria-label={`Search city in ${region.name}`} /><button onClick={() => applyRegionCity()}>Use city</button></label>
              {regionCode === "NP" && <div className="region-city-shortcuts">{["Kathmandu", "Pokhara", "Kirtipur"].map((city) => <button key={city} onClick={() => applyRegionCity(city)}>{city}</button>)}</div>}
              <div className="region-list">{REGIONS.map((item) => <button key={item.code} className={regionCode === item.code ? "region-option current" : "region-option"} onClick={() => { setRegionOpen(false); setRegionCode(item.code); setRegionCity(item.city); setRegionCityDraft(item.city); setLocationSaved(true); saveLocation(item.code, item.city); setLocationMessage(""); if (query.trim()) void runSearch(query, item.code, item.city); }}><span><b>{item.city}</b><small>{item.name}</small></span><strong>{item.code}</strong>{regionCode === item.code && <Check size={14} />}</button>)}</div>
            </motion.div>}</AnimatePresence>
          </div>
          <button className="theme-toggle" onClick={() => setLightMode((mode) => !mode)} aria-label={lightMode ? "Switch to dark mode" : "Switch to light mode"} aria-pressed={lightMode} title={lightMode ? "Switch to dark mode" : "Switch to light mode"}><span className={lightMode ? "toggle-knob light" : "toggle-knob"} /></button>
        </div>
      </header>
      <nav className="mobile-nav" aria-label="Quick navigation">
        <a href="#search"><Search size={14} />Search</a>
        <a href="#compare"><ExternalLink size={14} />Offers</a>
        <a href="#spread"><ArrowDown size={14} />Price spread</a>
      </nav>

      <div className="page-content">
        <section className="hero live-hero" id="search">
          <div className="hero-kicker"><span className="hero-kicker-icon"><Zap size={13} /></span> LIVE STORE PRICE INTELLIGENCE</div>
          <h1>Find the <span>real deal.</span></h1>
          <p className="hero-copy">Live listings. Transparent landed prices. Independent store rankings.</p>
          <div className="live-status"><i /> Live multi-store search <span>·</span> Direct retailer pages are verified before showing Buy links</div>
          <div
            className="searchbox-wrap"
            onBlur={(event) => {
              const nextFocus = event.relatedTarget;
              if (nextFocus instanceof Node && event.currentTarget.contains(nextFocus)) return;
              setSearchSuggestionsOpen(false);
              setActiveSuggestionIndex(-1);
            }}
          >
            <form className="search-box" onSubmit={(event) => { event.preventDefault(); setSearchSuggestionsOpen(false); setActiveSuggestionIndex(-1); submitSearch(); }}>
              <Search size={19} className="search-icon" />
              <input
                ref={searchRef}
                value={query}
                onChange={(event) => { setQuery(event.target.value); setSearchSuggestionsOpen(true); setActiveSuggestionIndex(-1); }}
                onFocus={() => setSearchSuggestionsOpen(true)}
                onKeyDown={(event) => {
                  if (event.key === "ArrowDown" && suggestions.length > 0) {
                    event.preventDefault();
                    setSearchSuggestionsOpen(true);
                    setActiveSuggestionIndex((index) => (index + 1) % suggestions.length);
                  } else if (event.key === "ArrowUp" && suggestions.length > 0) {
                    event.preventDefault();
                    setSearchSuggestionsOpen(true);
                    setActiveSuggestionIndex((index) => index <= 0 ? suggestions.length - 1 : index - 1);
                  } else if (event.key === "Enter" && searchSuggestionsOpen && activeSuggestionIndex >= 0) {
                    event.preventDefault();
                    const selected = suggestions[activeSuggestionIndex];
                    if (selected) selectSuggestion(selected);
                  } else if (event.key === "Escape") {
                    setSearchSuggestionsOpen(false);
                    setActiveSuggestionIndex(-1);
                  }
                }}
                placeholder="Search any product or paste a store URL..."
                aria-label="Search live store listings"
                role="combobox"
                aria-autocomplete="list"
                aria-expanded={searchSuggestionsOpen}
                aria-controls="search-suggestions"
                aria-activedescendant={searchSuggestionsOpen && activeSuggestionIndex >= 0 ? `search-suggestion-${activeSuggestionIndex}` : undefined}
                autoComplete="off"
              />
              <span className="shortcut-hint"><Command size={11} /> K</span>
              <button className="search-submit" type="submit" disabled={loading} aria-label="Search live stores"><Search size={16} /></button>
            </form>
            {searchSuggestionsOpen && <div className="search-suggestions" id="search-suggestions" role="listbox" aria-label="Product search suggestions">
              {recentSuggestions.length > 0 && <>
                <div className="suggestion-section-heading"><span>Recent searches · {region.name}</span><button type="button" onClick={clearRecentSearches}>Clear</button></div>
                {recentSuggestions.map((suggestion, index) => renderSuggestion(suggestion, index))}
              </>}
              {catalogSuggestions.length > 0 && <>
                <div className="suggestion-section-heading">{query.trim() ? "Suggested products" : `Trending in ${region.name}`}</div>
                {catalogSuggestions.map((suggestion, index) => renderSuggestion(suggestion, recentSuggestions.length + index))}
              </>}
              {suggestions.length === 0 && <p className="suggestion-empty">No local matches. Press Enter to search exactly what you typed.</p>}
              <div className="search-foot"><span>Navigate with ↑ ↓, select with Enter</span><kbd>Esc</kbd></div>
            </div>}
          </div>
          <div className="quick-searches" aria-label="Trending comparisons"><span>Trending Comparisons · {region.name}</span>{trendingKeywords.map((item) => <button key={item} onClick={() => submitSearch(item)} disabled={loading}>{item}</button>)}</div>
          <div className="hero-note"><span className="note-shield"><ShieldCheck size={14} /></span><span>Only current retailer results. No catalog fallback or sponsored rankings.</span></div>
        </section>

        <AnimatePresence>
          {locationPromptOpen && <motion.section className="location-prompt" aria-labelledby="location-prompt-title" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }}>
            <div className="location-prompt-heading">
              <span className="prompt-location-icon"><MapPin size={18} /></span>
              <div><span className="eyebrow">PERSONALIZE YOUR LIVE RESULTS</span><h2 id="location-prompt-title">Where are you shopping from?</h2><p>Choose your city so the queued search prioritizes local stores and delivery options.</p></div>
              <button className="dialog-close prompt-close" onClick={() => { setLocationPromptOpen(false); setPendingQuery(""); }} aria-label="Close location prompt"><X size={16} /></button>
            </div>
            <button className="prompt-geolocation-button" onClick={useMyLocation} disabled={locating}><MapPin size={16} />{locating ? "Finding your location..." : "Use My Current Location"}<ArrowRight size={15} /></button>
            <div className="prompt-divider"><span>OR CHOOSE A MARKET</span></div>
            <label className="prompt-city-field"><span>City or metro area</span><input value={promptCity} onChange={(event) => setPromptCity(event.target.value)} maxLength={80} placeholder="Optional, e.g. Pokhara or Kirtipur" /></label>
            <div className="prompt-market-pills">{REGIONS.map((item) => <button key={item.code} onClick={() => choosePromptLocation(item.code, promptCity.trim() || item.city)}>{item.name}<small>{item.code}</small></button>)}</div>
            <div className="prompt-city-picks" aria-label="Popular Nepal cities">
              <span>Popular Nepal cities</span>
              {["Kathmandu", "Pokhara", "Kirtipur"].map((city) => <button key={city} onClick={() => choosePromptLocation("NP", city)}>{city}</button>)}
            </div>
            {locationMessage && <p className="location-prompt-message" role="status"><Info size={14} />{locationMessage}</p>}
            <p className="location-prompt-privacy">Location is only used to localize this search. Browser permission is required for automatic detection.</p>
          </motion.section>}
        </AnimatePresence>

        {error && <div className="search-error live-error" role="alert"><Info size={16} /><span>{error}</span></div>}

        {loading && <div className="loading-state"><div className="skeleton skeleton-title" /><div className="skeleton skeleton-card" /><div className="skeleton skeleton-table" /></div>}

        {!loading && !result && !error && <section className="search-empty">
          <span className="empty-search-icon"><Search size={20} /></span>
          <h2>Search current prices across stores</h2>
          <p>Choose your location, then search any product to see live listings and landed-cost estimates.</p>
          <div className="empty-location"><MapPin size={14} /> Searching near <b>{region.city}, {region.name}</b> <span>·</span> {region.currency}</div>
        </section>}

        {!loading && result && winner && <>
          <section className="product-intro live-product-intro">
            <div className="breadcrumbs"><span>Live search</span><span>/</span><b>{result.query}</b></div>
            <div className="product-heading">
              <div className="product-emoji"><Search size={24} /></div>
              <div className="product-meta">
                <div className="product-overline">LIVE QUERY <span>·</span> {result.region.name}<span className="source-badge source-live"><i />{result.offers.length} LIVE STORES</span><span className="fx-source-badge">{result.fxSource === "live" ? "LIVE FX" : "FX FALLBACK"}</span></div>
                <h2>{result.product.name}</h2>
                <p>Prices and merchant signals returned for {result.region.city}. Verify final terms with each store.</p>
              </div>
              <div className="rating-block">{result.product.rating > 0 ? <><div><Star size={15} fill="currentColor" /> <b>{result.product.rating.toFixed(1)}</b><span>/ 5</span></div><small>across {result.product.reviewCount.toLocaleString()} listing reviews</small></> : <small>No listing ratings returned</small>}</div>
            </div>
          </section>

          <motion.section className="spotlight-card" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} key={`${result.query}-${regionCode}-${result.region.city}`}>
            <div className="spotlight-head">
              <div><div className="eyebrow"><MapPin size={12} /> BEST PLACE TO BUY NEAR {result.region.city.toUpperCase()}</div><h2>{winner.retailer}</h2><p>{result.offers.length === 1 ? "Only one verified direct retailer listing was found; compare again later for more offers." : `Highest combined live score for price, retailer signals, delivery, and proximity to ${result.region.city}.`}</p></div>
              <span className="best-near-badge"><Sparkles size={13} />Best Pick Near {result.region.city}</span>
            </div>
            <div className="spotlight-main">
              <div className="spotlight-total"><small>LANDED TOTAL · {result.region.currency}</small><strong>{money(winner.landedPrice, result.region.currency, result.region.locale)}</strong><span>{money(result.marketSpread.median - winner.landedPrice, result.region.currency, result.region.locale)} {result.marketSpread.median >= winner.landedPrice ? "below" : "above"} live median</span></div>
              <div className="spotlight-receipt" aria-label="Estimated landed cost breakdown">
                <div><span>Base</span><b>{money(winner.basePrice, result.region.currency, result.region.locale)}</b></div>
                <div><span>Shipping{winner.shippingEstimated ? " · est." : ""}</span><b>{money(winner.shipping, result.region.currency, result.region.locale)}</b></div>
                <div><span>Est. tax</span><b>{money(winner.tax, result.region.currency, result.region.locale)}</b></div>
              </div>
              <div className="spotlight-signals">
                <ProximityPill offer={winner} />
                <WarrantyPill assessment={result.insights.warrantyByOffer[winner.id]} />
                <div className="spotlight-rating">
                  <span><Star size={13} fill="currentColor" />{winner.rating !== undefined ? `${winner.rating.toFixed(1)} / 5` : "Rating not provided"}</span>
                  {winner.rating !== undefined && <div className="rating-meter"><i style={{ width: `${Math.min(100, winner.rating * 20)}%` }} /></div>}
                  <small>{winner.reviewCount.toLocaleString()} provider-reported reviews</small>
                </div>
                <span className="spotlight-delivery"><Truck size={13} />{winner.delivery ?? (winner.deliveryDays ? `${winner.deliveryDays}-day estimate` : "Delivery time not provided")}</span>
              </div>
            </div>
            <div className="spotlight-foot">
              <span className="spotlight-score"><BadgeCheck size={14} />Where-to-buy score {winner.valueScore}/100 · {winner.proximity.detail}</span>
              <div className="spotlight-actions">
                <button className="share-deal-button" onClick={shareDeal}>{shareMessage === "Copied!" ? <Check size={14} /> : <Share2 size={14} />}{shareMessage ? <span className="share-toast" aria-live="polite">{shareMessage}</span> : "Share Deal"}</button>
                {winner.url
                  ? <a className="primary-button spotlight-buy-button" href={winner.url} target="_blank" rel="noopener noreferrer">Buy Direct at {winner.retailer} <ExternalLink size={14} /></a>
                  : <span className="unverified-buy-link">Direct store product link unavailable</span>}
              </div>
            </div>
          </motion.section>

          <section className="comparison-section" id="compare">
            <div className="section-top">
              <div><div className="eyebrow">LIVE RETAILER RESULTS · {result.region.city.toUpperCase()}</div><h2>Where to buy <span className="offer-count">{result.offers.length}</span></h2></div>
              <button className="alert-outline" onClick={() => setAlertOpen(true)}><Bell size={15} /> Track this price</button>
            </div>
            {result.offers.length > 1 && <div className="live-award-strip">
              {[
                { label: "Best Overall — Buy Here", offer: winner, icon: <Sparkles size={13} /> },
                { label: "Lowest Price", offer: lowestPrice, icon: <ArrowDown size={13} /> },
                { label: "Top Rated / Fastest", offer: topRated, icon: <Star size={13} /> },
              ].map(({ label, offer, icon }) => offer && <span className="award-chip" key={label}>{icon}<b>{label}</b><span>{offer.retailer}</span></span>)}
            </div>}
            <div className="live-table-controls">
              <div className="sort-pills" role="group" aria-label="Sort stores by value and proximity">
                {([
                  ["recommended", "Best Near You"],
                  ["lowest", "Lowest Landed Price"],
                  ["fastest-local", "Fastest / Local Delivery"],
                  ["highest-rated", "Highest Rated"],
                ] as const).map(([sort, label]) => <button key={sort} className={sortBy === sort ? "sort-pill active" : "sort-pill"} onClick={() => setSortBy(sort)}>{label}</button>)}
              </div>
              <div className="live-filter-tabs">
                <label className={freeShippingOnly ? "filter-toggle active" : "filter-toggle"}><input type="checkbox" checked={freeShippingOnly} onChange={(event) => setFreeShippingOnly(event.target.checked)} />Free shipping only</label>
                <label className={ratedOnly ? "filter-toggle active" : "filter-toggle"}><input type="checkbox" checked={ratedOnly} onChange={(event) => setRatedOnly(event.target.checked)} />Rated 4.0+</label>
                <label className={authorizedOnly ? "filter-toggle active" : "filter-toggle"}><input type="checkbox" checked={authorizedOnly} onChange={(event) => setAuthorizedOnly(event.target.checked)} />Authorized signals only</label>
                <span className="filter-count">{visibleOffers.length} of {result.offers.length} stores</span>
              </div>
            </div>
            {offerKeywordFilters.length > 0 && <div className="offer-keyword-filters" role="group" aria-label="Filter offers by listing details">
              <span>Quick filters</span>
              {offerKeywordFilters.map((filter) => <button
                key={filter.id}
                type="button"
                className={activeKeywordFilterId === filter.id ? "keyword-filter active" : "keyword-filter"}
                aria-pressed={activeKeywordFilterId === filter.id}
                onClick={() => setActiveKeywordFilterId((current) => current === filter.id ? null : filter.id)}
              >{filter.label}<small>{filter.count}</small></button>)}
              {activeKeywordFilterId && <button className="keyword-filter-clear" type="button" onClick={() => setActiveKeywordFilterId(null)}>Clear</button>}
            </div>}
            <div className="table-scroller live-table-scroller">
              {visibleOffers.length ? <>
                <table className="offers-table live-offers-table">
                  <thead><tr><th>STORE & TRUST</th><th>LIVE PRODUCT LISTING</th><th>BASE PRICE</th><th>SHIPPING</th><th>TOTAL LANDED</th><th>RATING & REVIEWS</th><th>DELIVERY ETA</th><th>MARKET PRICE</th><th /></tr></thead>
                  <tbody>{visibleOffers.map((offer) => {
                    const isBest = result.offers.length > 1 && offer.id === winner.id;
                    return <tr key={offer.id} className={isBest ? "recommended-row" : ""}>
                      <td><div className="store-cell"><span className="store-logo">{offer.retailer.slice(0, 1)}</span><span className="store-trust-stack"><b>{offer.retailer}{isBest && <span className="best-tag">BEST NEAR YOU</span>}</b><small>{offerSourceLabel(offer)}</small><ProximityPill offer={offer} /><WarrantyPill assessment={result.insights.warrantyByOffer[offer.id]} />{offer.fulfillment === "Official / authorized" && <span className="official-signal">Official-store wording detected · unverified</span>}<span className="live-trust-score"><i /><b>{result.offers.length > 1 ? `${offer.valueScore}/100` : "Unranked"}</b> {result.offers.length > 1 ? "value & proximity" : "single verified listing"}</span></span></div></td>
                      <td><div className="live-listing-title" title={offer.title}>{offer.title}</div><small className="condition-label">{offer.condition}</small></td>
                      <td><div className="price-cell"><strong>{money(offer.basePrice, result.region.currency, result.region.locale)}</strong></div></td>
                      <td><div className="delivery-cell"><b>{offer.shipping === 0 && !offer.shippingEstimated ? "Free" : money(offer.shipping, result.region.currency, result.region.locale)}</b><small>{offer.shippingEstimated ? "regional estimate" : "listed shipping"}</small></div></td>
                      <td><div className="price-cell landed-price-cell"><strong>{money(offer.landedPrice, result.region.currency, result.region.locale)}</strong><small>incl. {money(offer.tax, result.region.currency, result.region.locale)} est. tax</small><div className="landed-price-meter"><i style={{ width: `${result.marketSpread.highest > 0 ? Math.max(4, offer.landedPrice / result.marketSpread.highest * 100) : 0}%` }} /></div></div></td>
                      <td>{offer.rating !== undefined ? <div className="rating-cell"><b><Star size={12} fill="currentColor" />{offer.rating.toFixed(1)}</b><small>{offer.reviewCount.toLocaleString()} reported reviews</small><div className="rating-meter"><i style={{ width: `${Math.min(100, offer.rating * 20)}%` }} /></div></div> : <span className="no-live-signal">Not provided</span>}</td>
                      <td><div className="delivery-cell"><b>{offer.delivery ?? (offer.deliveryDays ? `${offer.deliveryDays} days` : "Not provided")}</b><small>{offer.deliveryDays ? `to ${result.region.city}` : "check store"}</small></div></td>
                      <td><MarketBadge offer={offer} /></td>
                      <td>{offer.url
                        ? <a className={isBest ? "buy-button" : "visit-button"} href={offer.url} target="_blank" rel="noopener noreferrer">Buy at store <ExternalLink size={12} /></a>
                        : <span className="unverified-buy-link">Link unavailable</span>}</td>
                    </tr>;
                  })}</tbody>
                </table>
                <div className="mobile-offer-list">
                  {visibleOffers.map((offer) => {
                    const isBest = result.offers.length > 1 && offer.id === winner.id;
                    return (
                      <article className={isBest ? "mobile-offer-card recommended" : "mobile-offer-card"} key={offer.id}>
                        <div className="mobile-offer-heading">
                          <div className="mobile-store-identity">
                            <span className="store-logo">{offer.retailer.slice(0, 1)}</span>
                            <span><b>{offer.retailer}</b><small>{offerSourceLabel(offer)}</small></span>
                          </div>
                          {isBest && <span className="best-tag">BEST OVERALL</span>}
                        </div>
                        <h3>{offer.title}</h3>
                        <div className="mobile-offer-signals">
                          <MarketBadge offer={offer} />
                          <span className="condition-label">{offer.condition}</span>
                          <ProximityPill offer={offer} />
                          <WarrantyPill assessment={result.insights.warrantyByOffer[offer.id]} />
                        </div>
                        <div className="mobile-price-breakdown">
                          <div><small>Base price</small><b>{money(offer.basePrice, result.region.currency, result.region.locale)}</b></div>
                          <div><small>Shipping</small><b>{offer.shipping === 0 && !offer.shippingEstimated ? "Free" : money(offer.shipping, result.region.currency, result.region.locale)}</b><span>{offer.shippingEstimated ? "estimate" : "listed"}</span></div>
                          <div><small>Est. tax</small><b>{money(offer.tax, result.region.currency, result.region.locale)}</b></div>
                        </div>
                        <div className="mobile-landed-total"><span>Total landed</span><strong>{money(offer.landedPrice, result.region.currency, result.region.locale)}</strong></div>
                        <div className="landed-price-meter mobile-price-meter"><i style={{ width: `${result.marketSpread.highest > 0 ? Math.max(4, offer.landedPrice / result.marketSpread.highest * 100) : 0}%` }} /></div>
                        <div className="mobile-offer-details">
                          <span>{offer.rating !== undefined
                            ? <><Star size={13} fill="currentColor" /> {offer.rating.toFixed(1)} · {offer.reviewCount.toLocaleString()} reviews</>
                            : "Rating not provided"}</span>
                          <span><Clock3 size={13} />{offer.delivery ?? (offer.deliveryDays ? `${offer.deliveryDays} days` : "ETA not provided")}</span>
                        </div>
                        <div className="mobile-offer-actions">
                          <span className="live-trust-score"><i /><b>{result.offers.length > 1 ? `${offer.valueScore}/100` : "Unranked"}</b> value & trust</span>
                          {offer.url
                            ? <a className={isBest ? "buy-button" : "visit-button"} href={offer.url} target="_blank" rel="noopener noreferrer">Buy at store <ExternalLink size={13} /></a>
                            : <span className="unverified-buy-link">Direct link unavailable</span>}
                        </div>
                      </article>
                    );
                  })}
                </div>
              </> : <div className="empty-offers">No live stores match these filters. Adjust the filters to see all {result.offers.length} returned listings.</div>}
            </div>
            <div className="table-footnote"><ShieldCheck size={13} /><span>Live listing prices from shopping providers. Shipping may be estimated when omitted; local tax is an estimate. Verify final checkout price and seller terms.</span><span className="verified-note"><i /> Live search</span></div>
          </section>

          <LivePriceSpread result={result} />
          <HistoricalTrend history={history} result={result} />
          <BuyerInsightsPanel result={result} />

          <section className="bottom-strip">
            <div className="bottom-icon"><Zap size={16} /></div><div><b>Live listings, not sponsored placements.</b><span>Market comparisons use only prices and merchant details returned for this search.</span></div><button onClick={() => void runSearch(result.query, regionCode)}>Refresh listings <ArrowRight size={14} /></button>
          </section>
          <footer className="footer"><div className="footer-brand"><AppMark /> landed.</div><span>Live prices. Clear choices.</span><div className="footer-right"><span><i /> Search providers ready</span><span>Results for {region.city}</span></div></footer>
        </>}
      </div>
      <AnimatePresence>{alertOpen && result && <AlertDialog result={result} onClose={() => setAlertOpen(false)} />}</AnimatePresence>
    </main>
  );
}

function isSavedLocation(value: unknown): value is { regionCode: RegionCode; city: string } {
  return typeof value === "object"
    && value !== null
    && "regionCode" in value
    && isRegionCode(value.regionCode)
    && "city" in value
    && typeof value.city === "string"
    && value.city.length > 0
    && value.city.length <= 80
    && !/[\u0000-\u001f\u007f]/.test(value.city);
}

function saveLocation(regionCode: RegionCode, city: string) {
  try {
    window.localStorage.setItem(LOCATION_STORAGE_KEY, JSON.stringify({ regionCode, city }));
  } catch (storageError) {
    console.warn("Could not save the selected search location:", storageError);
  }
}

function MarketBadge({ offer }: { offer: Offer }) {
  if (offer.marketLabel === "Insufficient market data") {
    return <span className="deal-badge deal-neutral">Insufficient data</span>;
  }
  if (offer.marketLabel === "Great Deal (Below Market)") {
    return <span className="deal-badge deal-good"><ArrowDown size={13} />{Math.abs(offer.marketDeltaPercent).toFixed(1)}% below median</span>;
  }
  if (offer.marketLabel === "Overpriced") {
    return <span className="deal-badge deal-danger">{offer.marketDeltaPercent.toFixed(1)}% above median</span>;
  }
  return <span className="deal-badge deal-neutral">Fair market</span>;
}

function sortOffers(a: Offer, b: Offer, sort: OfferSort) {
  if (sort === "lowest") return a.landedPrice - b.landedPrice;
  if (sort === "fastest-local") {
    return b.proximity.score - a.proximity.score
      || (a.deliveryDays ?? Number.POSITIVE_INFINITY) - (b.deliveryDays ?? Number.POSITIVE_INFINITY)
      || b.valueScore - a.valueScore;
  }
  if (sort === "highest-rated") return (b.rating ?? -1) - (a.rating ?? -1) || b.valueScore - a.valueScore;
  return b.valueScore - a.valueScore;
}
