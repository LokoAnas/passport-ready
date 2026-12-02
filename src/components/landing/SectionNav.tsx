"use client";
import { useEffect, useState } from "react";

/** Landing page: gentle snap between the four sections plus a dot rail to jump between them. */
export function SectionNav({ sections }: { sections: { id: string; label: string }[] }) {
  const [active, setActive] = useState(sections[0]?.id);

  useEffect(() => {
    const html = document.documentElement;
    const prev = html.style.scrollSnapType;
    const prevBehavior = html.style.scrollBehavior;
    html.style.scrollSnapType = "y proximity";
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) html.style.scrollBehavior = "smooth";
    const io = new IntersectionObserver(
      (entries) => {
        const hit = entries.filter((e) => e.isIntersecting).sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
        if (hit) setActive(hit.target.id);
      },
      { threshold: [0.35, 0.6] },
    );
    for (const s of sections) {
      const el = document.getElementById(s.id);
      if (el) io.observe(el);
    }
    return () => {
      html.style.scrollSnapType = prev;
      html.style.scrollBehavior = prevBehavior;
      io.disconnect();
    };
  }, [sections]);

  return (
    <nav className="fixed right-3 top-1/2 z-30 hidden -translate-y-1/2 flex-col gap-2.5 xl:flex" aria-label="Sections">
      {sections.map((s) => (
        <a key={s.id} href={`#${s.id}`} className="group flex items-center justify-end gap-2" aria-current={active === s.id ? "true" : undefined}>
          <span className="rounded bg-panel px-1.5 py-0.5 text-[11px] text-ink-2 opacity-0 shadow-sm transition group-hover:opacity-100">{s.label}</span>
          <span className={`block rounded-full transition-all ${active === s.id ? "h-6 w-2 bg-accent" : "size-2 bg-ink-3/50 group-hover:bg-ink-3"}`} />
        </a>
      ))}
    </nav>
  );
}
