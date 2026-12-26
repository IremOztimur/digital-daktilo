import type { Metadata, Viewport } from "next";
import { Courier_Prime, Jost, Yellowtail } from "next/font/google";
import "./globals.css";

// latin-ext carries ğ, ş, ı and İ.
const typeSlugs = Courier_Prime({
  weight: "400",
  subsets: ["latin", "latin-ext"],
  variable: "--font-type",
});

const legends = Jost({
  subsets: ["latin", "latin-ext"],
  variable: "--font-legend",
});

const badge = Yellowtail({
  weight: "400",
  subsets: ["latin"],
  variable: "--font-badge",
});

export const metadata: Metadata = {
  title: "Digital Daktilo",
  description: "A quiet typewriter to write your writings on.",
  icons: {
    icon: "/Typewriter_clip_art.svg",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  interactiveWidget: "resizes-content",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${typeSlugs.variable} ${legends.variable} ${badge.variable}`}>
      <body>{children}</body>
    </html>
  );
}
