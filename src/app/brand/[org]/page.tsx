import { Suspense } from "react";
import { BrandClient } from "@/components/BrandClient";

export default function BrandPage({ params }: PageProps<"/brand/[org]">) {
  return (
    <Suspense fallback={<div className="h-40 animate-pulse rounded-xl bg-panel-2" />}>
      <BrandClient params={params} />
    </Suspense>
  );
}
