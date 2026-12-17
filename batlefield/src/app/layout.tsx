import type { Metadata } from "next";
import { Black_Ops_One, Rajdhani } from "next/font/google";
import "./globals.css";

const display = Black_Ops_One({
  weight: "400",
  subsets: ["latin"],
  variable: "--font-display",
});

const body = Rajdhani({
  weight: ["400", "500", "600", "700"],
  subsets: ["latin"],
  variable: "--font-body",
});

export const metadata: Metadata = {
  title: "WARZONE COLLISION — Battle Royale FPS",
  description:
    "Drop into a living island warzone. 60 combatants. One survivor. A full battle royale FPS in your browser.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${display.variable} ${body.variable}`}>
      <body>{children}</body>
    </html>
  );
}
