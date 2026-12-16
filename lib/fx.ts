import type { CurrencyCode, FxRates, FxSource } from "./types";

export const FALLBACK_FX_RATES: FxRates = {
  USD: 1,
  NPR: 133.6,
  GBP: 0.79,
  INR: 83.5,
  JPY: 150,
  EUR: 0.92,
  AUD: 1.53,
  CAD: 1.39,
};

let cachedRates: FxRates | null = null;
let cachedSource: FxSource = "fallback";
let cacheExpiresAt = 0;

export async function getLiveFxRates(): Promise<{ rates: FxRates; source: FxSource }> {
  if (cachedRates && cacheExpiresAt > Date.now()) {
    return { rates: { ...cachedRates }, source: cachedSource };
  }

  try {
    const response = await fetch(
      "https://api.frankfurter.dev/v2/rates?base=USD&quotes=GBP,INR,JPY,EUR,AUD,CAD",
      { signal: AbortSignal.timeout(5000), cache: "no-store" },
    );
    if (!response.ok) throw new Error(`Frankfurter returned HTTP ${response.status}`);
    const payload = await response.json() as
      | Array<{ quote?: string; rate?: number }>
      | { rates?: Record<string, number>; data?: Record<string, number>; quotes?: Record<string, number> };
    let values: Record<string, number> = {};
    if (Array.isArray(payload)) {
      for (const row of payload) {
        if (row.quote && typeof row.rate === "number") values[row.quote] = row.rate;
      }
    } else {
      values = payload.rates ?? payload.quotes ?? payload.data ?? {};
    }
    if (Object.keys(values).length === 0) throw new Error("Frankfurter response did not contain rates.");

    const readRate = (code: CurrencyCode): number | null => {
      const value = values[code] ?? values[`USD${code}`];
      return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
    };
    const gbp = readRate("GBP");
    const inr = readRate("INR");
    const jpy = readRate("JPY");
    const eur = readRate("EUR");
    const aud = readRate("AUD");
    const cad = readRate("CAD");
    if (!gbp || !inr || !jpy || !eur || !aud || !cad) {
      throw new Error("Frankfurter response omitted required currency rates.");
    }

    cachedRates = {
      USD: 1,
      NPR: inr * 1.6,
      GBP: gbp,
      INR: inr,
      JPY: jpy,
      EUR: eur,
      AUD: aud,
      CAD: cad,
    };
    cachedSource = "live";
  } catch (error) {
    console.warn("Live FX lookup failed; using baked-in reference rates.", error);
    cachedRates = { ...FALLBACK_FX_RATES };
    cachedSource = "fallback";
  }

  cacheExpiresAt = Date.now() + 12 * 60 * 60 * 1000;
  return { rates: { ...cachedRates }, source: cachedSource };
}
