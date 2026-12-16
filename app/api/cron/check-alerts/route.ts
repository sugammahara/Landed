import { NextRequest, NextResponse } from "next/server";
import { fetchMultiStoreOffers } from "@/lib/adapters/multiStoreShopping";
import { getLiveFxRates } from "@/lib/fx";
import { getRegion, REGIONS } from "@/lib/regions";
import { scoreLiveOffers } from "@/lib/scoring";
import { recordLiveSnapshots } from "@/lib/snapshots";
import { dispatchNotification } from "@/lib/notifications";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const authorization = request.headers.get("authorization");
  if (!secret || authorization !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  if (!process.env.DATABASE_URL) {
    return NextResponse.json({
      checkedQueries: 0,
      alertsEvaluated: 0,
      notificationsSent: 0,
      errors: ["DATABASE_URL is not configured."],
    });
  }

  const errors: string[] = [];
  let alertsEvaluated = 0;
  let notificationsSent = 0;
  let checkedQueries = 0;

  try {
    const { PrismaClient } = await import("@prisma/client");
    const prisma = new PrismaClient();
    try {
      const alerts = await prisma.priceAlert.findMany({
        where: { active: true, triggeredAt: null },
        orderBy: { createdAt: "asc" },
      });
      alertsEvaluated = alerts.length;

      const groups = new Map<string, typeof alerts>();
      for (const alert of alerts) {
        const key = `${alert.normalizedKey}:${alert.region}`;
        const existing = groups.get(key) ?? [];
        existing.push(alert);
        groups.set(key, existing);
      }
      checkedQueries = groups.size;

      for (const [key, groupedAlerts] of groups) {
        const separator = key.lastIndexOf(":");
        const normalizedKey = key.slice(0, separator);
        const regionCode = key.slice(separator + 1);
        const region = getRegion(regionCode);
        if (!REGIONS.some((item) => item.code === regionCode)) continue;

        try {
          const representative = groupedAlerts[0];
          const offers = await fetchMultiStoreOffers(representative.query, region);
          if (offers.length === 0) continue;
          const fx = await getLiveFxRates();
          const scored = scoreLiveOffers(offers, region, fx.rates);
          recordLiveSnapshots(representative.query, region, scored);
          const lowest = scored.reduce((best, offer) =>
            offer.landedPrice < best.landedPrice ? offer : best,
          );

          for (const alert of groupedAlerts) {
            const target = Number(alert.targetPrice);
            if (!Number.isFinite(target) || lowest.landedPrice > target) continue;

            const subject = `Price drop: ${alert.query}`;
            const message = [
              `Price target reached for ${alert.query}.`,
              `Lowest live landed price: ${lowest.landedPrice.toFixed(2)} ${alert.currency}.`,
              `Target: ${target.toFixed(2)} ${alert.currency}.`,
              `Retailer: ${lowest.retailer}.`,
              lowest.url ? `Offer: ${lowest.url}` : "",
            ].filter(Boolean).join("\n");

            const result = await dispatchNotification(
              alert.channel,
              alert.recipient,
              subject,
              message,
            );
            if (result.sent) {
              await prisma.priceAlert.update({
                where: { id: alert.id },
                data: { active: false, triggeredAt: new Date(), lastCheckedAt: new Date() },
              });
              notificationsSent += 1;
            } else {
              await prisma.priceAlert.update({
                where: { id: alert.id },
                data: { lastCheckedAt: new Date() },
              });
            }
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : "Unknown live-search error.";
          errors.push(`${normalizedKey}/${regionCode}: ${message}`);
        }
      }
    } finally {
      await prisma.$disconnect();
    }
  } catch (error) {
    errors.push(error instanceof Error ? error.message : "Could not access PostgreSQL.");
  }

  return NextResponse.json({
    checkedQueries,
    alertsEvaluated,
    notificationsSent,
    errors,
  });
}
