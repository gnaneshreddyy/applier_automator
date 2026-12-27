import type { Metadata, Viewport } from "next";
import { Instrument_Sans } from "next/font/google";
import type { ReactNode } from "react";
import "./globals.css";

const font = Instrument_Sans({ subsets: ["latin", "latin-ext"], variable: "--font-app" });

export const metadata: Metadata = {
  title: { default: "Applier", template: "%s · Applier" },
  description: "One company at a time, done properly.",
  robots: { index: false },
};
export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f3f4f6" },
    { media: "(prefers-color-scheme: dark)", color: "#101218" },
  ],
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={font.variable}>
      <body>{children}</body>
    </html>
  );
}
