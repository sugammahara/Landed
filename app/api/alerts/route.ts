import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { REGIONS } from "@/lib/regions";
import { normalizeSearchKey } from "@/lib/normalized";

export const runtime = "nodejs";

const alertSchema = z.object({
  query: z.string().trim().min(1).max(200).optional(),
  productId: z.string().min(1).optional(),
  regionCode: z.string().refine((value) => REGIONS.some((region) => region.code === value), "Choose a supported region."),
  contact: z.string().trim().min(3).max(254),
  channel: z.enum(["email", "telegram", "whatsapp", "EMAIL", "TELEGRAM", "WHATSAPP"]),
  targetPrice: z.number().finite().positive(),
  currency: z.string().length(3),
}).superRefine((alert, context) => {
  const channel = alert.channel.toLowerCase();
  if (channel === "email" && !z.email().safeParse(alert.contact).success) {
    context.addIssue({ code: "custom", path: ["contact"], message: "Enter a valid email address." });
  }
  if (channel === "telegram" && !/^@?[A-Za-z0-9_]{5,32}$/.test(alert.contact)) {
    context.addIssue({ code: "custom", path: ["contact"], message: "Enter a valid Telegram username." });
  }
  if (channel === "whatsapp" && !/^\+?[\d\s().-]{7,24}$/.test(alert.contact)) {
    context.addIssue({ code: "custom", path: ["contact"], message: "Enter a valid WhatsApp phone number." });
  }
});

type AlertChannelValue = z.infer<typeof alertSchema>["channel"];
type DatabaseAlertChannel = "EMAIL" | "TELEGRAM" | "WHATSAPP";
const databaseChannels: Record<AlertChannelValue, DatabaseAlertChannel> = {
  email: "EMAIL",
  telegram: "TELEGRAM",
  whatsapp: "WHATSAPP",
  EMAIL: "EMAIL",
  TELEGRAM: "TELEGRAM",
  WHATSAPP: "WHATSAPP",
};

export async function POST(request: NextRequest) {
  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }
  const parsed = alertSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid alert details." }, { status: 400 });
  }

  if (!process.env.DATABASE_URL) {
    return NextResponse.json({
      error: "Price alerts are unavailable until DATABASE_URL is configured.",
    }, { status: 503 });
  }

  try {
    const { PrismaClient } = await import("@prisma/client");
    const prisma = new PrismaClient();
    try {
      const query = parsed.data.query ?? parsed.data.productId ?? "";
      const alert = await prisma.priceAlert.create({
        data: {
          query,
          normalizedKey: normalizeSearchKey(query),
          region: parsed.data.regionCode,
          targetPrice: parsed.data.targetPrice,
          currency: parsed.data.currency,
          channel: databaseChannels[parsed.data.channel],
          recipient: parsed.data.contact,
        },
        select: { id: true },
      });
      return NextResponse.json({
        id: alert.id,
        persisted: true,
        message: "Your alert is saved. Notification delivery requires a configured messaging provider.",
      }, { status: 201 });
    } finally {
      await prisma.$disconnect();
    }
  } catch (error) {
    console.error("Could not save price alert:", error);
    return NextResponse.json({ error: "Price alerts could not be saved. Check the database connection and schema." }, { status: 503 });
  }
}
