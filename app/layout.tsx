import type { Metadata } from "next";
import { Analytics } from "@vercel/analytics/next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Landed — Find the best place to buy near you",
  description: "Compare live retailer listings, transparent landed prices, delivery signals, and store trust for your city.",
  openGraph: {
    type: "website",
    siteName: "Landed",
    title: "Landed — Find the best place to buy near you",
    description: "Compare live retailer listings, landed prices, and local delivery signals for your city.",
  },
  twitter: {
    card: "summary",
    title: "Landed — Find the best place to buy near you",
    description: "Compare live retailer listings, landed prices, and local delivery signals for your city.",
  },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>
        {children}
        <Analytics />
      </body>
    </html>
  );
}
