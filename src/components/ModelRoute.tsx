"use client";
import { use } from "react";
import { ModelWorkspace } from "./ModelWorkspace";

export function ModelRoute({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <ModelWorkspace id={id} />;
}
