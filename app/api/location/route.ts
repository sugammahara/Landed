import { NextRequest, NextResponse } from "next/server";
import { getRegion } from "@/lib/regions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "Location data must be valid JSON." }, { status: 400 });
  }
  const data = isRecord(payload) ? payload : {};
  const latitude = data.latitude;
  const longitude = data.longitude;
  if (
    typeof latitude !== "number" ||
    typeof longitude !== "number" ||
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    latitude < -90 ||
    latitude > 90 ||
    longitude < -180 ||
    longitude > 180
  ) {
    return NextResponse.json({ error: "A valid location is required." }, { status: 400 });
  }

  try {
    const params = new URLSearchParams({
      latitude: latitude.toFixed(2),
      longitude: longitude.toFixed(2),
      localityLanguage: "en",
    });
    const response = await fetch(`https://api.bigdatacloud.net/data/reverse-geocode-client?${params}`, {
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });
    if (!response.ok) {
      throw new Error(`Reverse geocoding returned HTTP ${response.status}`);
    }

    const payload: unknown = await response.json();
    const data = isRecord(payload) ? payload : {};
    const countryCode = text(data.countryCode)?.toUpperCase();
    const countryName = text(data.countryName);
    const city = text(data.city) ?? text(data.locality);
    const region = getRegion(countryCode);

    if (!countryCode || region.code !== countryCode) {
      return NextResponse.json({
        error: `Live local pricing is currently configured for Nepal, the United States, the United Kingdom, India, Japan, Germany, Australia, and Canada${countryName ? `; your detected country is ${countryName}` : ""}. Choose a supported market to continue.`,
      }, { status: 422 });
    }
    if (!city || city.length > 80 || /[\u0000-\u001f\u007f]/.test(city)) {
      return NextResponse.json({
        error: `Your country was detected as ${countryName ?? region.name}, but a nearby city could not be determined. Choose a location from the market list.`,
      }, { status: 422 });
    }

    return NextResponse.json({
      regionCode: region.code,
      city,
      countryName: countryName ?? region.name,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Could not resolve the requested location:", error);
    return NextResponse.json({
      error: "Your location could not be matched to a shopping market right now. Choose a market manually and try again.",
    }, { status: 502 });
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}
