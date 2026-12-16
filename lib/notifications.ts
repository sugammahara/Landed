export type NotificationChannel = "EMAIL" | "TELEGRAM" | "WHATSAPP";

export interface NotificationResult {
  sent: boolean;
  status: "sent" | "skipped" | "failed";
  detail: string;
}

export async function dispatchNotification(
  channel: NotificationChannel,
  recipient: string,
  subject: string,
  message: string,
): Promise<NotificationResult> {
  if (channel === "EMAIL") {
    const apiKey = process.env.RESEND_API_KEY;
    const from = process.env.ALERT_FROM_EMAIL;
    if (!apiKey || !from) {
      console.log("Email notification skipped: RESEND_API_KEY or ALERT_FROM_EMAIL is not configured.");
      return { sent: false, status: "skipped", detail: "Resend email provider is not configured." };
    }
    try {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ from, to: [recipient], subject, text: message }),
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) {
        const detail = await response.text();
        console.warn(`Resend notification failed with HTTP ${response.status}: ${detail.slice(0, 300)}`);
        return { sent: false, status: "failed", detail: `Resend returned HTTP ${response.status}` };
      }
      return { sent: true, status: "sent", detail: "Email sent via Resend." };
    } catch (error) {
      console.warn("Resend notification failed:", error);
      return { sent: false, status: "failed", detail: "Resend request failed." };
    }
  }

  if (channel === "TELEGRAM") {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    if (!token) {
      console.log("Telegram notification skipped: TELEGRAM_BOT_TOKEN is not configured.");
      return { sent: false, status: "skipped", detail: "Telegram provider is not configured." };
    }
    try {
      const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: recipient,
          text: message,
          parse_mode: "Markdown",
          disable_web_page_preview: true,
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) {
        const detail = await response.text();
        console.warn(`Telegram notification failed with HTTP ${response.status}: ${detail.slice(0, 300)}`);
        return { sent: false, status: "failed", detail: `Telegram returned HTTP ${response.status}` };
      }
      return { sent: true, status: "sent", detail: "Telegram message sent." };
    } catch (error) {
      console.warn("Telegram notification failed:", error);
      return { sent: false, status: "failed", detail: "Telegram request failed." };
    }
  }

  console.log("WhatsApp notification skipped: no WhatsApp provider is configured.");
  return { sent: false, status: "skipped", detail: "WhatsApp notification provider is not configured." };
}
