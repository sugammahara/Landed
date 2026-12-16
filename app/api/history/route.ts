import { NextRequest, NextResponse } from "next/server";
import { REGIONS } from "@/lib/regions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const key = request.nextUrl.searchParams.get("key")?.trim().toLowerCase() ?? "";
  const region = request.nextUrl.searchParams.get("region")?.trim().toUpperCase() ?? "";
  if (!key || key.length > 120) {
    return NextResponse.json({ error: "A valid normalized search key is required." }, { status: 400 });
  }
  if (!REGIONS.some((item) => item.code === region)) {
    return NextResponse.json({ error: "Choose a supported region." }, { status: 400 });
  }
  if (!process.env.DATABASE_URL) {
    return NextResponse.json({
      key,
      region,
      snapshots: [],
      distinctTimestamps: 0,
      hasEnoughHistory: false,
    });
  }

  try {
    const { PrismaClient } = await import("@prisma/client");
    const prisma = new PrismaClient();
    try {
      const rows = await prisma.priceSnapshot.findMany({
        where: { normalizedKey: key, region },
        orderBy: { recordedAt: "asc" },
        take: 500,
      });
      const timestampSet = new Set(rows.map((row) => row.recordedAt.toISOString()));
      return NextResponse.json({
        key,
        region,
        snapshots: rows.map((row) => ({
          recordedAt: row.recordedAt.toISOString(),
          landedPrice: Number(row.landedPrice),
          currency: row.currency,
          retailer: row.retailer,
        })),
        distinctTimestamps: timestampSet.size,
        hasEnoughHistory: timestampSet.size >= 2,
      });
    } finally {
      await prisma.$disconnect();
    }
  } catch (error) {
    console.warn("Could not load price history:", error);
    return NextResponse.json({
      key,
      region,
      snapshots: [],
      distinctTimestamps: 0,
      hasEnoughHistory: false,
    });
  }
}
