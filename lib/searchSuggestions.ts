import type { RegionCode } from "./types";

export interface SearchSuggestion {
  query: string;
  category: string;
  isRecent: boolean;
}

interface CatalogEntry {
  query: string;
  category: string;
  keywords: string[];
  regionalBoost?: boolean;
}

const CATALOG: CatalogEntry[] = [
  { query: "iPhone 17 Pro", category: "Phones", keywords: ["apple", "iphone", "ios"] },
  { query: "iPhone 16", category: "Phones", keywords: ["apple", "iphone", "ios"], regionalBoost: true },
  { query: "Samsung Galaxy S25 Ultra", category: "Phones", keywords: ["samsung", "galaxy", "android", "s25"] },
  { query: "iPad Air", category: "Phones", keywords: ["apple", "ipad", "tablet"] },
  { query: "Kindle Paperwhite", category: "Home", keywords: ["amazon", "kindle", "ebook", "reader"] },
  { query: "MacBook Air", category: "Laptops", keywords: ["apple", "macbook", "laptop", "m3", "m4"] },
  { query: "MacBook Pro", category: "Laptops", keywords: ["apple", "macbook", "laptop", "m3", "m4"] },
  { query: "Gaming Laptop RTX", category: "Laptops", keywords: ["laptop", "gaming laptop", "nvidia", "graphics card"], regionalBoost: true },
  { query: "Gaming Monitor", category: "PC", keywords: ["monitor", "display", "gaming"] },
  { query: "4K Monitor", category: "PC", keywords: ["monitor", "display", "uhd"], regionalBoost: true },
  { query: "1TB NVMe SSD", category: "PC", keywords: ["ssd", "storage", "nvme", "solid state drive"] },
  { query: "Mechanical Keyboard", category: "PC", keywords: ["keyboard", "mechanical", "gaming"] },
  { query: "Sony WH-1000XM5", category: "Audio", keywords: ["sony", "headphones", "noise cancelling", "anc"] },
  { query: "Sony WF-1000XM5", category: "Audio", keywords: ["sony", "earbuds", "wireless", "anc"] },
  { query: "AirPods Pro", category: "Audio", keywords: ["apple", "airpods", "earbuds", "anc"] },
  { query: "Apple Watch", category: "Audio", keywords: ["apple", "watch", "wearable", "smartwatch"] },
  { query: "JBL Charge 5", category: "Audio", keywords: ["jbl", "speaker", "bluetooth"] },
  { query: "PS5 Pro", category: "Gaming", keywords: ["playstation", "console"] },
  { query: "Sony PS5 Pro", category: "Gaming", keywords: ["sony", "playstation", "console"] },
  { query: "Nintendo Switch 2", category: "Gaming", keywords: ["nintendo", "switch", "console"] },
  { query: "Xbox Series X", category: "Gaming", keywords: ["xbox", "microsoft", "console"] },
  { query: "4K Mini Projector", category: "Home", keywords: ["projector", "4k", "portable"] },
  { query: "Air Fryer", category: "Home", keywords: ["kitchen", "cooking"] },
  { query: "Portable Power Station", category: "Home", keywords: ["power station", "battery", "backup power"] },
  { query: "Inverter Battery & Power Station", category: "Regional", keywords: ["inverter", "battery", "ups", "backup power"], regionalBoost: true },
  { query: "Robot Vacuum", category: "Home", keywords: ["robot vacuum", "cleaner", "roborock", "roomba"] },
  { query: "Nespresso Coffee Machine", category: "Home", keywords: ["coffee", "espresso", "nespresso"] },
  { query: "Owala Water Bottle", category: "Home", keywords: ["owala", "water bottle", "bottle"] },
];

const TRENDING_BY_REGION: Record<RegionCode, string[]> = {
  NP: [
    "Inverter Battery & Power Station",
    "Gaming Laptop RTX",
    "iPhone 16",
    "Sony WH-1000XM5",
    "Air Fryer",
    "4K Monitor",
    "Portable Power Station",
    "MacBook Air",
  ],
  US: [
    "iPhone 17 Pro",
    "Samsung Galaxy S25 Ultra",
    "MacBook Pro",
    "PS5 Pro",
    "AirPods Pro",
    "Nintendo Switch 2",
    "Robot Vacuum",
    "Portable Power Station",
  ],
  GB: [
    "iPhone 17 Pro",
    "MacBook Air",
    "Sony WH-1000XM5",
    "Nintendo Switch 2",
    "Air Fryer",
    "Robot Vacuum",
    "Kindle Paperwhite",
    "Nespresso Coffee Machine",
  ],
  IN: [
    "Inverter Battery & Power Station",
    "Gaming Laptop RTX",
    "iPhone 16",
    "Samsung Galaxy S25 Ultra",
    "Sony WH-1000XM5",
    "Air Fryer",
    "4K Monitor",
    "Apple Watch",
  ],
  JP: [
    "Nintendo Switch 2",
    "Sony PS5 Pro",
    "Sony WH-1000XM5",
    "Sony WF-1000XM5",
    "iPhone 17 Pro",
    "MacBook Air",
    "Kindle Paperwhite",
    "4K Mini Projector",
  ],
  DE: [
    "iPhone 17 Pro",
    "Samsung Galaxy S25 Ultra",
    "MacBook Air",
    "Robot Vacuum",
    "Nespresso Coffee Machine",
    "Air Fryer",
    "Nintendo Switch 2",
    "1TB NVMe SSD",
  ],
  AU: [
    "iPhone 17 Pro",
    "MacBook Air",
    "AirPods Pro",
    "Sony WH-1000XM5",
    "Portable Power Station",
    "4K Monitor",
    "Air Fryer",
    "Kindle Paperwhite",
  ],
  CA: [
    "iPhone 17 Pro",
    "MacBook Air",
    "PS5 Pro",
    "Sony WH-1000XM5",
    "Portable Power Station",
    "Robot Vacuum",
    "Air Fryer",
    "Xbox Series X",
  ],
};

const GLOBAL_TRENDS = [
  "iPhone 17 Pro",
  "Sony WH-1000XM5",
  "MacBook Air",
  "PS5 Pro",
  "Air Fryer",
  "Portable Power Station",
  "Nintendo Switch 2",
  "Robot Vacuum",
];

const MAX_SUGGESTIONS = 8;

export function getTrendingKeywords(region: string): string[] {
  const code = region.trim().toUpperCase();
  return [...(isKnownRegion(code) ? TRENDING_BY_REGION[code] : GLOBAL_TRENDS)];
}

export function getSearchSuggestions(
  input: string,
  region: string,
  recentSearches: string[],
): SearchSuggestion[] {
  const normalizedInput = normalize(input);
  const recent = recentSearches
    .map((query, index) => ({ query: query.trim(), index }))
    .filter(({ query }) => query.length > 0)
    .map(({ query, index }) => ({
      query,
      index,
      score: normalizedInput ? matchScore(query, normalizedInput) : 1,
    }))
    .filter(({ score }) => score >= 0)
    .sort((a, b) => b.score - a.score || a.index - b.index);

  const results: SearchSuggestion[] = [];
  const seen = new Set<string>();
  const add = (query: string, category: string, isRecent: boolean) => {
    const key = normalize(query);
    if (!key || seen.has(key) || results.length >= MAX_SUGGESTIONS) return;
    seen.add(key);
    results.push({ query, category, isRecent });
  };

  if (!normalizedInput) {
    for (const item of recent.slice(0, 4)) add(item.query, "Recent", true);
    for (const query of getTrendingKeywords(region)) {
      const entry = CATALOG.find((item) => normalize(item.query) === normalize(query));
      add(query, entry?.category ?? "Popular", false);
    }
    return results;
  }

  if (/^https?:\/\//i.test(input.trim())) return [];

  for (const item of recent.slice(0, 3)) add(item.query, "Recent", true);

  const matches = CATALOG
    .map((entry, index) => ({
      entry,
      index,
      score: Math.max(...[entry.query, ...entry.keywords].map((candidate) => matchScore(candidate, normalizedInput))),
    }))
    .filter(({ score }) => score >= 0)
    .map((match) => ({
      ...match,
      score: match.score
        + (isSouthAsia(region) && match.entry.regionalBoost ? 40 : 0)
        + (isTrendingEntry(match.entry.query, region) ? 25 : 0),
    }))
    .sort((a, b) => b.score - a.score || a.index - b.index);

  for (const { entry } of matches) add(entry.query, entry.category, false);
  return results;
}

function isSouthAsia(region: string): boolean {
  const code = region.trim().toUpperCase();
  return code === "NP" || code === "IN";
}

function isKnownRegion(code: string): code is RegionCode {
  return Object.keys(TRENDING_BY_REGION).includes(code);
}

function isTrendingEntry(query: string, region: string): boolean {
  const normalizedQuery = normalize(query);
  return getTrendingKeywords(region).some((trendingQuery) => normalize(trendingQuery) === normalizedQuery);
}

function normalize(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function matchScore(candidate: string, input: string): number {
  const normalizedCandidate = normalize(candidate);
  if (!normalizedCandidate || !input) return -1;
  if (normalizedCandidate === input) return 1000;
  if (normalizedCandidate.startsWith(input)) return 800 - normalizedCandidate.length;
  const candidateWords = normalizedCandidate.split(" ");
  if (candidateWords.some((word) => word.startsWith(input))) return 650 - normalizedCandidate.length;
  if (normalizedCandidate.includes(input)) return 500 - normalizedCandidate.indexOf(input);

  const inputWords = input.split(" ");
  if (inputWords.every((word) => candidateWords.some((candidateWord) => candidateWord.startsWith(word)))) {
    return 350 - normalizedCandidate.length;
  }
  return -1;
}
