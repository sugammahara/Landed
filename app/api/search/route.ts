import { after, NextRequest, NextResponse } from "next/server";
import { fetchMultiStoreOffers } from "@/lib/adapters/multiStoreShopping";
import { REGIONS, getRegion } from "@/lib/regions";
import { createLiveSearchResult } from "@/lib/search";
import { getLiveFxRates } from "@/lib/fx";
import { recordLiveSnapshots } from "@/lib/snapshots";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams.get("q")?.trim() ?? "";
  const regionCode = request.nextUrl.searchParams.get("region");
  const city = request.nextUrl.searchParams.get("city")?.trim();

  if (!query) {
    return errorResponse("Enter a product name, model number, or product URL.", 400);
  }
  if (query.length > 200) {
    return errorResponse("Search queries must be 200 characters or fewer.", 400);
  }
  if (!regionCode || !REGIONS.some((region) => region.code === regionCode)) {
    return errorResponse("Choose a supported shopping region.", 400);
  }
  if (city && (city.length > 80 || /[\u0000-\u001f\u007f]/.test(city))) {
    return errorResponse("Enter a valid city name.", 400);
  }
  if (!process.env.SERPER_API_KEY && !process.env.SERPAPI_KEY) {
    return errorResponse("Live store search is not configured. Add SERPER_API_KEY or SERPAPI_KEY on the server and restart the app.", 503);
  }

  const region = { ...getRegion(regionCode), city: city || getRegion(regionCode).city };
  try {
    const offers = await fetchMultiStoreOffers(query, region);
    if (offers.length === 0) {
      return errorResponse(
        `No relevant live store offers with a verified direct retailer product page were found in ${region.name}. Try a more exact model name or switch region.`,
        404,
      );
    }

    const fx = await getLiveFxRates();
    const result = createLiveSearchResult(query, region, offers, fx.rates, fx.source);
    after(() => recordLiveSnapshots(query, region, result.offers));

    return NextResponse.json(result, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error("Live multi-store search failed:", error);
    return errorResponse(`Live store search is temporarily unavailable in ${region.name}. Please try again shortly.`, 502);
  }
}

function errorResponse(message: string, status: number) {
  return NextResponse.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });
}
