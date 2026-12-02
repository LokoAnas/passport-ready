import type { Metadata } from "next";
import { DemoClient } from "@/components/DemoClient";

export const metadata: Metadata = { title: "Demo" };

export default function DemoPage() {
  return <DemoClient />;
}
