import type { Offer, Region } from "./types";
import { normalizeSearchKey } from "./normalized";

export function recordLiveSnapshots(
  query: string,
  region: Region,
  offers: Offer[],
): Promise<void> {
  if (!process.env.DATABASE_URL) return Promise.resolve();
  const normalizedKey = normalizeSearchKey(query);
  return persistSnapshots(normalizedKey, query, region, offers).catch((error) => {
    console.warn("Live price snapshot recording failed:", error);
  });
}

async function persistSnapshots(
  normalizedKey: string,
  query: string,
  region: Region,
  offers: Offer[],
) {
  const { PrismaClient } = await import("@prisma/client");
  const prisma = new PrismaClient();
  try {
    const cutoff = new Date(Date.now() - 6 * 60 * 60 * 1000);
    const recordedAt = new Date();
    for (const offer of offers) {
      const lockKey = `${normalizedKey}:${region.code}:${offer.retailer}`;
      await prisma.$transaction(async (transaction) => {
        await transaction.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey})) IS NULL AS acquired`;
        const recent = await transaction.priceSnapshot.findFirst({
          where: {
            normalizedKey,
            region: region.code,
            retailer: offer.retailer,
            recordedAt: { gte: cutoff },
          },
          select: { id: true },
        });
        if (recent) return;

        await transaction.priceSnapshot.create({
          data: {
            normalizedKey,
            query,
            region: region.code,
            retailer: offer.retailer,
            title: offer.title ?? query,
            basePrice: offer.basePrice,
            landedPrice: offer.landedPrice,
            currency: region.currency,
            recordedAt,
          },
        });
      });
    }
  } finally {
    await prisma.$disconnect();
  }
}
