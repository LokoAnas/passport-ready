-- Page analysis (text / mixed / scan / garbled / blank), line boxes and vision transcripts,
-- and evidence location on facts (for highlighting the source on the page image).
alter table public.pages
  add column kind text,
  add column layout jsonb,
  add column transcript text;

alter table public.facts
  add column evidence text not null default 'text' check (evidence in ('text', 'image')),
  add column bbox jsonb,
  add column bbox_source text check (bbox_source in ('text_layer', 'model'));
