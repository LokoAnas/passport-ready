import { Suspense } from "react";
import { PublicPassport } from "@/components/PublicPassport";

export default function PublicPassportPage({ params }: PageProps<"/p/[uid]">) {
  return (
    <Suspense fallback={<div className="mx-auto h-96 max-w-xl animate-pulse rounded-xl bg-panel-2" />}>
      <PublicPassport params={params} />
    </Suspense>
  );
}
