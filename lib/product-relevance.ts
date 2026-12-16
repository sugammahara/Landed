const QUERY_STOP_WORDS = new Set([
  "a", "an", "and", "buy", "best", "deal", "for", "in", "me", "near", "new", "of", "online", "on", "price", "the", "to", "with",
]);
const GENERIC_DEVICE_WORDS = new Set(["cell", "cellular", "mobile", "phone", "smartphone"]);
const ACCESSORY_TERMS = [
  "battery replacement",
  "charging cable",
  "screen protector",
  "tempered glass",
  "phone case",
  "phone cover",
  "case",
  "cover",
  "charger",
  "cable",
  "adapter",
  "holder",
  "mount",
  "skin",
  "protector",
  "stand",
  "strap",
  "band",
  "stylus",
  "replacement battery",
  "bundle",
  "combo",
  "accessory",
  "accessories",
];
const MODEL_VARIANTS = new Set(["fe", "lite", "max", "mini", "plus", "pro", "se", "ultra"]);
const PRODUCT_FAMILIES = new Set(["flip", "fold"]);

function tokens(value: string): string[] {
  return value
    .normalize("NFKD")
    .toLowerCase()
    .replace(/([a-z])(\d)/g, "$1 $2")
    .replace(/(\d)([a-z])/g, "$1 $2")
    .match(/[a-z]+|\d+/g) ?? [];
}

function queryTokens(query: string): string[] {
  let searchable = query.trim();
  try {
    const parsed = new URL(searchable);
    searchable = decodeURIComponent(parsed.pathname.replace(/\/(dp|gp\/product|itm)\/.*$/i, " "))
      .replace(/[-_/]+/g, " ");
  } catch {
    // Product names and model numbers are not URLs.
  }

  const all = tokens(searchable).filter((token) => !QUERY_STOP_WORDS.has(token));
  const withoutGenericDeviceWords = all.filter((token) => !GENERIC_DEVICE_WORDS.has(token));
  const identity = withoutGenericDeviceWords.length > 0 ? withoutGenericDeviceWords : all;
  return identity.filter((token) => !(token === "apple" && identity.includes("iphone")));
}

function containsAccessory(value: string): boolean {
  const normalized = value.toLowerCase().replace(/[-_]+/g, " ");
  return ACCESSORY_TERMS.some((term) => new RegExp(`\\b${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(normalized));
}

function storageCapacity(value: string): string | undefined {
  const match = value.match(/\b(\d+)\s*(gb|tb)\b/i);
  return match ? `${match[1]}${match[2].toLowerCase()}` : undefined;
}

function modelCodes(value: string): string[] {
  return [...value.matchAll(/\b[A-Z]{1,6}[\s-]?\d{2,}[A-Z0-9-]*\b/gi)]
    .map(([code]) => code.replace(/[\s-]/g, "").toLowerCase());
}

export function isRelevantProduct(query: string, title: string): boolean {
  const required = queryTokens(query);
  if (required.length === 0 || !title.trim()) return false;
  const actual = new Set(tokens(title));
  if (required.some((token) => !actual.has(token))) return false;

  const requestedCodes = modelCodes(query);
  if (requestedCodes.length > 0) {
    const titleCodes = modelCodes(title);
    if (titleCodes.some((code) => !requestedCodes.some((requested) => code.startsWith(requested)))) return false;
  }

  const queryHasAccessory = containsAccessory(query);
  if (!queryHasAccessory && containsAccessory(title)) return false;

  const queryHasMouseAndKeyboard = required.includes("mouse") && required.includes("keyboard");
  if (actual.has("mouse") && actual.has("keyboard") && !queryHasMouseAndKeyboard) return false;

  const queryVariants = new Set(required.filter((token) => MODEL_VARIANTS.has(token) || PRODUCT_FAMILIES.has(token)));
  if (queryVariants.size > 0) {
    const titleVariants = new Set([...actual].filter((token) => MODEL_VARIANTS.has(token) || PRODUCT_FAMILIES.has(token)));
    if ([...titleVariants].some((variant) => !queryVariants.has(variant))) return false;
  }

  return true;
}

export function isDirectRetailerProductUrl(
  value: string,
  retailer: string,
  regionCode: string,
  title?: string,
): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }

  if (!["http:", "https:"].includes(url.protocol)) return false;
  if (!isDirectRetailerHost(url.hostname, retailer, regionCode)) return false;
  if (url.pathname === "/") return false;

  let path: string;
  try {
    path = decodeURIComponent(url.pathname).toLowerCase();
  } catch {
    path = url.pathname.toLowerCase();
  }
  const listingPath = /(?:^|\/)(?:browse|catalog(?:search|ue)?|categories?|collections?|deals|offers|search|search-results|searchresults|shop)(?:\/|\.|$)/i;
  const searchParameter = /^(?:k|keyword|query|q|searchterm|_nkw)$/i;
  if (listingPath.test(path) || [...url.searchParams.keys()].some((key) => searchParameter.test(key))) return false;
  if (title && containsAccessory(path) && !containsAccessory(title)) return false;

  const normalizedRetailer = retailer.toLowerCase();
  if (normalizedRetailer.includes("walmart") && !/^\/ip\/[^/]+\/\d+(?:\/|$)/i.test(path)) return false;
  if (normalizedRetailer.includes("newegg") && !/^\/p\/(?!pl(?:\/|$))[^/]+(?:\/|$)/i.test(path)) return false;
  if (normalizedRetailer.includes("best buy") && !/^\/product\//i.test(path)) return false;
  if (normalizedRetailer.includes("ebay") && !/^\/itm\//i.test(path)) return false;
  if (normalizedRetailer.includes("amazon") && !/^\/(?:dp\/|gp\/product\/)/i.test(path)) return false;
  if (normalizedRetailer.includes("target") && !/^\/p\//i.test(path)) return false;

  const titleStorage = title && storageCapacity(title);
  const pathStorage = storageCapacity(path);
  return !titleStorage || titleStorage === pathStorage;
}

export function isDirectRetailerHost(hostname: string, retailer: string, regionCode: string): boolean {
  const host = hostname.toLowerCase().replace(/^www\./, "");
  const retailerName = retailer.toLowerCase().split(/\s+[—–-]\s+/)[0].trim();
  const normalizedRetailer = retailerName.replace(/[^a-z0-9]/g, "");
  const normalizedHost = host.replace(/[^a-z0-9]/g, "");
  const aliases: Record<string, string[]> = {
    amazon: ["amazon.com", "amazon.co.uk", "amazon.in", "amazon.de", "amazon.co.jp", "amazon.com.au", "amazon.ca"],
    "b&h": ["bhphotovideo.com"],
    "bh photo video": ["bhphotovideo.com"],
    "best buy": ["bestbuy.com"],
    croma: ["croma.com"],
    daraz: regionCode === "NP" ? ["daraz.com.np"] : ["daraz.com"],
    ebay: ["ebay.com", "ebay.co.uk", "ebay.de", "ebay.ca", "ebay.com.au", "ebay.in"],
    flipkart: ["flipkart.com"],
    "google store": ["store.google.com"],
    newegg: ["newegg.com"],
    walmart: ["walmart.com"],
    target: ["target.com"],
  };
  const alias = Object.entries(aliases).find(([name]) => retailerName.includes(name));
  if (alias) {
    return alias[1].some((domain) => host === domain || host.endsWith(`.${domain}`));
  }

  return normalizedRetailer.length >= 4 && normalizedHost.includes(normalizedRetailer);
}
