"use client";
import { useEffect, useState } from "react";
import "./how.css";

/** Regulation (EU) 2023/1542, Art. 77: the battery passport applies from 18 February 2027. */
const DEADLINE = Date.parse("2027-02-18T00:00:00+01:00");

/** Stamp-style deadline with a live countdown (client-only, so no hydration mismatch). */
export function Deadline() {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const first = setTimeout(() => setNow(Date.now()), 0);
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, []);

  const left = now === null ? null : Math.max(0, DEADLINE - now);
  const parts = left === null ? null : [
    { v: Math.floor(left / 86_400_000), u: "days" },
    { v: Math.floor(left / 3_600_000) % 24, u: "hrs" },
    { v: Math.floor(left / 60_000) % 60, u: "min" },
    { v: Math.floor(left / 1000) % 60, u: "sec" },
  ];

  return (
    <div className="dl-stamp" role="note" aria-label="EU battery passport deadline: 18 February 2027">
      <div className="dl-date">
        <span className="dl-label">EU deadline</span>
        <span className="dl-day">18 Feb 2027</span>
      </div>
      <div className="dl-rule" aria-hidden />
      <div className="min-w-0">
        <p className="dl-what">Battery passports become mandatory for every e-bike and LMT battery placed on the EU market.</p>
        <div className="dl-count" aria-live="off">
          <span className="dl-live" aria-hidden />
          {(parts ?? [{ v: 0, u: "days" }, { v: 0, u: "hrs" }, { v: 0, u: "min" }, { v: 0, u: "sec" }]).map((p, i) => (
            <span key={p.u} className="dl-unit" style={parts ? undefined : { opacity: 0.35 }}>
              <b>{i === 0 ? p.v : String(p.v).padStart(2, "0")}</b>
              {p.u}
            </span>
          ))}
          <span className="dl-left">left</span>
        </div>
      </div>
    </div>
  );
}
