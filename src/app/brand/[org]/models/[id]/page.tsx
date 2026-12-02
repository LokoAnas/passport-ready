import { Suspense } from "react";
import { ModelRoute } from "@/components/ModelRoute";
import { WorkspaceSkeleton } from "@/components/ModelWorkspace";

export default function ModelPage({ params }: PageProps<"/brand/[org]/models/[id]">) {
  return (
    <Suspense fallback={<WorkspaceSkeleton />}>
      <ModelRoute params={params} />
    </Suspense>
  );
}
