import type { Region } from "./types";

export const REGIONS: Region[] = [
  { code: "NP", countryCode: "np", name: "Nepal", city: "Kathmandu", currency: "NPR", locale: "en-NP", symbol: "Rs", taxRate: 0.13, importDutyRate: 0.18, defaultShipping: 180, usdRate: 134 },
  { code: "US", countryCode: "us", name: "United States", city: "New York", currency: "USD", locale: "en-US", symbol: "$", taxRate: 0.08875, importDutyRate: 0.08, defaultShipping: 6.99, usdRate: 1 },
  { code: "GB", countryCode: "gb", name: "United Kingdom", city: "London", currency: "GBP", locale: "en-GB", symbol: "£", taxRate: 0.2, importDutyRate: 0.04, defaultShipping: 4.99, usdRate: 0.79 },
  { code: "IN", countryCode: "in", name: "India", city: "Mumbai", currency: "INR", locale: "en-IN", symbol: "₹", taxRate: 0.18, importDutyRate: 0.2, defaultShipping: 99, usdRate: 83.5 },
  { code: "JP", countryCode: "jp", name: "Japan", city: "Tokyo", currency: "JPY", locale: "ja-JP", symbol: "¥", taxRate: 0.1, importDutyRate: 0.08, defaultShipping: 550, usdRate: 150 },
  { code: "DE", countryCode: "de", name: "Germany", city: "Berlin", currency: "EUR", locale: "de-DE", symbol: "€", taxRate: 0.19, importDutyRate: 0.04, defaultShipping: 4.5, usdRate: 0.92 },
  { code: "AU", countryCode: "au", name: "Australia", city: "Sydney", currency: "AUD", locale: "en-AU", symbol: "A$", taxRate: 0.1, importDutyRate: 0.05, defaultShipping: 9.95, usdRate: 1.53 },
  { code: "CA", countryCode: "ca", name: "Canada", city: "Toronto", currency: "CAD", locale: "en-CA", symbol: "C$", taxRate: 0.13, importDutyRate: 0.06, defaultShipping: 8.99, usdRate: 1.39 },
];

export function getRegion(code: string | null | undefined): Region {
  return REGIONS.find((region) => region.code === code) ?? REGIONS[0];
}
