import type { Metadata } from "next";
import { BenchmarksClient } from "@/components/BenchmarksClient";

export const metadata: Metadata = { title: "Benchmarks" };

export default function BenchmarksPage() {
  return <BenchmarksClient />;
}
