-- Model benchmark runs: same tasks, every LLM provider (Nemotron, Claude, GPT) plus rules-only.
-- Written by the server (service role) only; the public benchmarks page reads through the API.
create table public.benchmark_runs (
  id uuid primary key default gen_random_uuid(),
  suite text not null,                       -- quick | full
  status text not null default 'running',    -- running | done | error
  contenders text[] not null default '{}',
  progress jsonb not null default '{}'::jsonb, -- contender -> current step
  results jsonb,                             -- see src/benchmark/types.ts
  error text,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);
create index benchmark_runs_started_idx on public.benchmark_runs (started_at desc);

alter table public.benchmark_runs enable row level security;
grant all on public.benchmark_runs to service_role;
