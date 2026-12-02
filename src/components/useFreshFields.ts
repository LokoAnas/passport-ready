"use client";
import { useEffect, useRef, useState } from "react";
import type { ModelView } from "@/lib/views";

/** Field ids that became filled since the previous poll (drives the "fill-in" flash). */
export function useFreshFields(view: ModelView | null) {
  const prev = useRef<Map<string, string> | null>(null);
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (!view) return;
    const now = new Map(view.fields.map((f) => [f.id, `${f.status}:${f.display}`]));
    if (prev.current) {
      const changed = view.fields.filter((f) => (f.status === "filled" || f.status === "flagged") && prev.current!.get(f.id) !== now.get(f.id)).map((f) => f.id);
      if (changed.length) setFresh(new Set(changed));
    }
    prev.current = now;
  }, [view]);
  return fresh;
}
