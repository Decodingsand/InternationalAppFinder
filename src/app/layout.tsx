import type { Metadata } from "next";
import { Figtree, Source_Serif_4 } from "next/font/google";
import "./globals.css";

const ui = Figtree({ subsets: ["latin"], variable: "--font-ui" });
const read = Source_Serif_4({ subsets: ["latin"], variable: "--font-read" });

export const metadata: Metadata = {
  title: "International App Finder",
  description: "Find software doing well in overseas app stores and see how to build a better version for the US.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${ui.variable} ${read.variable}`}>
      <body>{children}</body>
    </html>
  );
}
