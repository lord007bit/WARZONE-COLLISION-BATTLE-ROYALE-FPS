import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "WARZONE COLLISION — Battle Royale FPS",
  description:
    "Drop into a living island warzone. 60 combatants. One survivor. A full battle royale FPS in your browser.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <head>
        {/* Self-hosted fonts (see public/fonts). Preloading the two faces used
            above the fold avoids a flash of fallback text on the lobby. */}
        <link
          rel="preload"
          href="/fonts/rajdhani-latin-600.woff2"
          as="font"
          type="font/woff2"
          crossOrigin="anonymous"
        />
        <link
          rel="preload"
          href="/fonts/black-ops-one-latin-400.woff2"
          as="font"
          type="font/woff2"
          crossOrigin="anonymous"
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
