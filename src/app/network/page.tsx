import type { Metadata } from "next";
import { NetworkClient } from "@/components/NetworkClient";

export const metadata: Metadata = { title: "Supplier network" };

export default function NetworkPage() {
  return <NetworkClient />;
}
