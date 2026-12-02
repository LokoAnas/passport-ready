import type { ButtonHTMLAttributes, ReactNode } from "react";

export const cn = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

export function Card({ title, actions, children, className }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn("min-w-0 rounded-xl border border-line bg-panel", className)}>
      {(title || actions) && (
        <header className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
          <h2 className="text-sm font-semibold">{title}</h2>
          <div className="flex items-center gap-2">{actions}</div>
        </header>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

type Tone = "ok" | "warn" | "bad" | "net" | "accent" | "muted";
const TONE: Record<Tone, string> = {
  ok: "bg-ok-soft text-ok",
  warn: "bg-warn-soft text-warn",
  bad: "bg-bad-soft text-bad",
  net: "bg-net-soft text-net",
  accent: "bg-accent-soft text-accent",
  muted: "bg-muted-soft text-ink-2",
};

export function Badge({ tone = "muted", children, title, className }: { tone?: Tone; children: ReactNode; title?: string; className?: string }) {
  return (
    <span title={title} className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-medium", TONE[tone], className)}>
      {children}
    </span>
  );
}

export function Button({ variant = "primary", busy, className, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "ghost" | "danger"; busy?: boolean }) {
  const v = {
    primary: "bg-ink text-panel hover:opacity-90",
    ghost: "border border-line bg-panel text-ink hover:bg-panel-2",
    danger: "bg-bad text-white hover:opacity-90",
  }[variant];
  return (
    <button {...rest} disabled={rest.disabled || busy} className={cn("inline-flex items-center justify-center gap-2 rounded-lg px-3 py-1.5 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-50", v, className)}>
      {busy && <Spinner />}
      {children}
    </button>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <span aria-hidden className={cn("inline-block size-3.5 animate-spin rounded-full border-2 border-current border-t-transparent", className)} />;
}

export function Stat({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: ReactNode; tone?: Tone }) {
  return (
    <div className="rounded-lg border border-line bg-panel px-3 py-2">
      <div className="text-[11px] uppercase tracking-wide text-ink-3">{label}</div>
      <div className={cn("text-xl font-semibold tabular-nums", tone && TONE[tone].split(" ")[1])}>{value}</div>
      {hint && <div className="text-[11px] text-ink-3">{hint}</div>}
    </div>
  );
}

export function Input(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cn("w-full rounded-lg border border-line bg-panel px-3 py-1.5 text-sm outline-none placeholder:text-ink-3 focus:border-accent", props.className)} />;
}

export function Textarea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={cn("w-full rounded-lg border border-line bg-panel px-3 py-2 text-sm outline-none placeholder:text-ink-3 focus:border-accent", props.className)} />;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="py-6 text-center text-sm text-ink-3">{children}</p>;
}

export const STATUS_TONE: Record<string, Tone> = {
  filled: "ok",
  flagged: "warn",
  gap: "bad",
  deferred: "muted",
  na: "muted",
  awaiting_bms: "net",
  per_battery: "accent",
};
export const STATUS_LABEL: Record<string, string> = {
  filled: "filled",
  flagged: "flagged",
  gap: "gap",
  deferred: "deferred",
  na: "n/a",
  awaiting_bms: "awaiting BMS",
  per_battery: "per battery",
};
export const SEVERITY_TONE: Record<string, Tone> = { critical: "bad", error: "bad", warn: "warn", info: "muted" };
