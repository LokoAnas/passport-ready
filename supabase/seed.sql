-- Demo tenants. Names are "-style" stand-ins; real companies only appear as
-- document authors in the public dataset (data/manifest.json).
insert into public.orgs (slug, name, legal_name, address, contact_email, website) values
  ('brand-a', 'Brand A (Prophete-style e-bike brand)', 'Brand A GmbH (demo)', 'Demo-Straße 1, 33378 Rheda-Wiedenbrück, DE', 'compliance@brand-a.example', 'https://brand-a.example'),
  ('brand-b', 'Brand B (Zündapp-style, via importer)', 'Brand B Sales GmbH (demo)', 'Demo-Weg 2, 20095 Hamburg, DE', 'compliance@brand-b.example', 'https://brand-b.example')
on conflict (slug) do nothing;
