import type { Metadata } from "next";
import Link from "next/link";
import { EB_Garamond, Geist, Geist_Mono } from "next/font/google";
import { ModeBadge } from "@/components/ModeBadge";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });
const garamond = EB_Garamond({ variable: "--font-serif", subsets: ["latin"] });

export const metadata: Metadata = {
  title: { default: "PassReady", template: "%s · PassReady" },
  description: "Supplier PDFs in, EU LMT battery passport out — every value with its source page, errors flagged, gaps chased, and a shared supplier network that pre-fills the next brand.",
};

const NAV = [
  { href: "/demo", label: "Demo" },
  { href: "/brand/brand-a", label: "Brand A" },
  { href: "/brand/brand-b", label: "Brand B" },
  { href: "/network", label: "Network" },
  { href: "/benchmarks", label: "Benchmarks" },
];

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} ${garamond.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col">
        <header className="sticky top-0 z-20 border-b border-line bg-bg/85 backdrop-blur">
          <nav className="mx-auto flex h-12 max-w-7xl items-center gap-4 px-4">
            <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight">
              <span className="grid size-6 place-items-center rounded-md bg-accent text-[11px] font-bold text-panel">PR</span>
              PassReady
            </Link>
            <div className="flex min-w-0 flex-1 gap-4 overflow-x-auto whitespace-nowrap text-sm text-ink-2">
              {NAV.map((n) => (
                <Link key={n.href} href={n.href} className="hover:text-ink">{n.label}</Link>
              ))}
            </div>
            <div className="ml-auto shrink-0"><ModeBadge /></div>
          </nav>
        </header>
        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6">{children}</main>
        <footer className="border-t border-line py-4 text-center text-[12px] text-ink-3">
          PassReady · EU Battery Regulation 2023/1542 · LMT field list v4 (field definitions marked unverified until checked against the Commission text)
        </footer>
      </body>
    </html>
  );
}
