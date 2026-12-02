-- PassReady core schema.
-- Three data tiers: network (public documents, shared), private (one org), supplier_claimed (granted buyers).
-- The server uses the service-role key and enforces tiers in code (src/lib/store/repo.ts);
-- RLS below enforces the same rules for any client that connects with a user JWT.

create extension if not exists pgcrypto;

-- ── Tenancy ────────────────────────────────────────────────────────────
create table public.orgs (
  id uuid primary key default gen_random_uuid(),
  slug text unique not null,
  name text not null,
  legal_name text,
  address text,
  contact_email text,
  website text,
  created_at timestamptz not null default now()
);

create table public.org_members (
  org_id uuid not null references public.orgs(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member' check (role in ('owner','member','viewer')),
  primary key (org_id, user_id)
);

create or replace function public.is_org_member(o uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.org_members m where m.org_id = o and m.user_id = auth.uid());
$$;

-- ── Supplier graph (the network) ───────────────────────────────────────
create table public.suppliers (
  id uuid primary key default gen_random_uuid(),
  key text unique not null,
  name text not null,
  aliases text[] not null default '{}',
  country text,
  claimed boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.supplier_models (
  id uuid primary key default gen_random_uuid(),
  supplier_id uuid not null references public.suppliers(id) on delete cascade,
  key text not null,
  codes text[] not null default '{}',
  fingerprint jsonb not null default '{}',
  created_at timestamptz not null default now(),
  unique (supplier_id, key)
);

create table public.supplier_grants (
  supplier_id uuid not null references public.suppliers(id) on delete cascade,
  org_id uuid not null references public.orgs(id) on delete cascade,
  access text not null default 'legit_interest' check (access in ('legit_interest','authority')),
  created_at timestamptz not null default now(),
  primary key (supplier_id, org_id)
);

-- ── Battery models (one per brand product) ─────────────────────────────
create table public.battery_models (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  name text not null,
  supplier_id uuid references public.suppliers(id),
  supplier_model_id uuid references public.supplier_models(id),
  article_numbers text[] not null default '{}',
  invoice_line text,
  created_at timestamptz not null default now()
);

-- ── Documents, pages, facts ────────────────────────────────────────────
create table public.documents (
  id uuid primary key default gen_random_uuid(),
  org_id uuid references public.orgs(id) on delete cascade,
  tier text not null check (tier in ('network','private','supplier_claimed')),
  title text not null,
  file_name text not null,
  source_url text,
  sha256 text not null,
  storage_path text not null,
  page_count int not null default 0,
  doc_type text,
  intake jsonb,
  supplier_id uuid references public.suppliers(id),
  supplier_model_id uuid references public.supplier_models(id),
  status text not null default 'uploaded',
  error text,
  created_at timestamptz not null default now(),
  -- Network documents must be public: a source URL is required.
  constraint network_needs_url check (tier <> 'network' or source_url is not null)
);
create index on public.documents (sha256);
create index on public.documents (supplier_model_id);

-- Which documents feed which battery model. A network document can feed many models.
create table public.model_documents (
  battery_model_id uuid not null references public.battery_models(id) on delete cascade,
  document_id uuid not null references public.documents(id) on delete cascade,
  role text not null check (role in ('own','network','supplier_reply')),
  created_at timestamptz not null default now(),
  primary key (battery_model_id, document_id)
);

create table public.pages (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id) on delete cascade,
  page_no int not null,
  text text not null default '',
  image_path text,
  char_count int not null default 0,
  unique (document_id, page_no)
);

create table public.facts (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id) on delete cascade,
  page_no int not null,
  field_id text not null,
  value jsonb,
  display text not null,
  unit text,
  raw text not null default '',
  quote text not null default '',
  quote_verified boolean not null default false,
  scope text not null default 'unknown' check (scope in ('pack','cell','unknown')),
  confidence real not null default 0,
  extractor text not null,
  agent_run_id uuid,
  created_at timestamptz not null default now()
);
create index on public.facts (document_id);
create index on public.facts (field_id);

-- ── Passport ───────────────────────────────────────────────────────────
create table public.passport_fields (
  id uuid primary key default gen_random_uuid(),
  battery_model_id uuid not null references public.battery_models(id) on delete cascade,
  field_id text not null,
  status text not null check (status in ('filled','flagged','gap','deferred','na','awaiting_bms','per_battery')),
  value jsonb,
  display text,
  unit text,
  fact_id uuid references public.facts(id) on delete set null,
  source_fact_ids uuid[] not null default '{}',
  provenance text check (provenance in ('own_document','network','supplier_reply','org_profile','system','manual')),
  owner text,
  note text,
  updated_at timestamptz not null default now(),
  unique (battery_model_id, field_id)
);

create table public.flags (
  id uuid primary key default gen_random_uuid(),
  battery_model_id uuid references public.battery_models(id) on delete cascade,
  document_id uuid references public.documents(id) on delete cascade,
  field_id text,
  rule_id text not null,
  source text not null check (source in ('rule','judge')),
  severity text not null check (severity in ('info','warn','error','critical')),
  title text not null,
  message text not null,
  evidence jsonb not null default '[]',
  resolution text not null default 'open' check (resolution in ('open','accepted','overridden')),
  override_reason text,
  overridden_by text,
  created_at timestamptz not null default now(),
  -- Liability trail: an override must say why.
  constraint override_needs_reason check (resolution <> 'overridden' or length(coalesce(override_reason,'')) >= 10)
);

create table public.gap_requests (
  id uuid primary key default gen_random_uuid(),
  battery_model_id uuid not null references public.battery_models(id) on delete cascade,
  supplier_id uuid references public.suppliers(id),
  field_ids text[] not null default '{}',
  subject jsonb not null default '{}',
  body jsonb not null default '{}',
  languages text[] not null default '{}',
  status text not null default 'draft' check (status in ('draft','sent','answered')),
  checks jsonb not null default '{}',
  reply_document_id uuid references public.documents(id),
  created_at timestamptz not null default now()
);

create table public.batteries (
  id uuid primary key default gen_random_uuid(),
  battery_model_id uuid not null references public.battery_models(id) on delete cascade,
  serial text not null,
  production_date date,
  batch text,
  uid text unique not null,
  created_at timestamptz not null default now(),
  unique (battery_model_id, serial)
);

-- ── Pipeline + telemetry + audit ───────────────────────────────────────
create table public.pipeline_runs (
  id uuid primary key default gen_random_uuid(),
  battery_model_id uuid references public.battery_models(id) on delete cascade,
  org_id uuid references public.orgs(id) on delete cascade,
  kind text not null,
  status text not null default 'running',
  error text,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);

create table public.pipeline_steps (
  id uuid primary key default gen_random_uuid(),
  pipeline_run_id uuid not null references public.pipeline_runs(id) on delete cascade,
  agent text not null,
  label text not null,
  status text not null,
  detail text,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);

create table public.agent_runs (
  id uuid primary key default gen_random_uuid(),
  pipeline_run_id uuid references public.pipeline_runs(id) on delete set null,
  agent text not null,
  agent_version text not null,
  model text,
  mode text not null,
  ok boolean not null,
  error text,
  tokens_in int not null default 0,
  tokens_out int not null default 0,
  cost_usd numeric(12,6) not null default 0,
  latency_ms int not null default 0,
  created_at timestamptz not null default now()
);

create table public.llm_cache (
  key text primary key,
  model text not null,
  response jsonb not null,
  created_at timestamptz not null default now()
);

create table public.audit_events (
  id uuid primary key default gen_random_uuid(),
  org_id uuid references public.orgs(id) on delete cascade,
  battery_model_id uuid references public.battery_models(id) on delete cascade,
  actor text not null,
  action text not null,
  payload jsonb not null default '{}',
  created_at timestamptz not null default now()
);

-- ── Row level security ─────────────────────────────────────────────────
alter table public.orgs enable row level security;
alter table public.org_members enable row level security;
alter table public.suppliers enable row level security;
alter table public.supplier_models enable row level security;
alter table public.supplier_grants enable row level security;
alter table public.battery_models enable row level security;
alter table public.documents enable row level security;
alter table public.model_documents enable row level security;
alter table public.pages enable row level security;
alter table public.facts enable row level security;
alter table public.passport_fields enable row level security;
alter table public.flags enable row level security;
alter table public.gap_requests enable row level security;
alter table public.batteries enable row level security;
alter table public.pipeline_runs enable row level security;
alter table public.pipeline_steps enable row level security;
alter table public.agent_runs enable row level security;
alter table public.llm_cache enable row level security;
alter table public.audit_events enable row level security;

create policy "members read own org" on public.orgs for select using (public.is_org_member(id));
create policy "members read memberships" on public.org_members for select using (user_id = auth.uid());

-- The supplier graph itself is public knowledge.
create policy "graph readable" on public.suppliers for select to authenticated using (true);
create policy "graph models readable" on public.supplier_models for select to authenticated using (true);
create policy "grants visible to grantee" on public.supplier_grants for select using (public.is_org_member(org_id));

create policy "models by org" on public.battery_models for all using (public.is_org_member(org_id)) with check (public.is_org_member(org_id));

-- Tiers: network docs visible to every signed-in customer; private docs to their org;
-- supplier-claimed docs to orgs the supplier granted.
create policy "documents by tier" on public.documents for select to authenticated using (
  tier = 'network'
  or (tier = 'private' and public.is_org_member(org_id))
  or (tier = 'supplier_claimed' and exists (
        select 1 from public.supplier_grants g where g.supplier_id = documents.supplier_id and public.is_org_member(g.org_id)))
);
create policy "documents insert own org" on public.documents for insert with check (org_id is not null and public.is_org_member(org_id));

create policy "model docs by org" on public.model_documents for all using (exists (select 1 from public.battery_models m where m.id = battery_model_id and public.is_org_member(m.org_id)));
create policy "pages follow documents" on public.pages for select using (exists (select 1 from public.documents d where d.id = pages.document_id));
create policy "facts follow documents" on public.facts for select using (exists (select 1 from public.documents d where d.id = facts.document_id));

create policy "passport by org" on public.passport_fields for all using (exists (select 1 from public.battery_models m where m.id = battery_model_id and public.is_org_member(m.org_id)));
create policy "flags by org" on public.flags for select using (exists (select 1 from public.battery_models m where m.id = battery_model_id and public.is_org_member(m.org_id)));
create policy "flags override by org" on public.flags for update using (exists (select 1 from public.battery_models m where m.id = battery_model_id and public.is_org_member(m.org_id)));
create policy "requests by org" on public.gap_requests for all using (exists (select 1 from public.battery_models m where m.id = battery_model_id and public.is_org_member(m.org_id)));
create policy "batteries by org" on public.batteries for all using (exists (select 1 from public.battery_models m where m.id = battery_model_id and public.is_org_member(m.org_id)));
create policy "runs by org" on public.pipeline_runs for select using (public.is_org_member(org_id));
create policy "steps by run" on public.pipeline_steps for select using (exists (select 1 from public.pipeline_runs r where r.id = pipeline_run_id));

-- Audit log: append-only for members, never updated or deleted by clients.
create policy "audit read by org" on public.audit_events for select using (public.is_org_member(org_id));
create policy "audit append by org" on public.audit_events for insert with check (public.is_org_member(org_id));
-- (no update/delete policies → denied)

-- agent_runs and llm_cache: service role only (no policies).

-- ── Realtime ───────────────────────────────────────────────────────────
alter publication supabase_realtime add table public.passport_fields, public.flags, public.pipeline_steps;

-- ── Storage bucket for PDFs, page images and QR codes ──────────────────
insert into storage.buckets (id, name, public) values ('passready', 'passready', false)
on conflict (id) do nothing;
