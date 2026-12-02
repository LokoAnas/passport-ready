-- Newer Supabase projects do not grant table privileges to the API roles by default.
-- Grant explicitly; row-level security (core migration) still decides which rows each role sees.

grant usage on schema public to anon, authenticated, service_role;

-- Server (service role): full access. Used only from server code; never shipped to the browser.
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant all on sequences to service_role;

-- Signed-in users: DML filtered by RLS policies (org membership, tiers, supplier grants).
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage on all sequences in schema public to authenticated;
grant execute on function public.is_org_member(uuid) to authenticated;

-- Audit log is append-only for everyone except the service role.
revoke update, delete on public.audit_events from authenticated;

-- Anonymous visitors get no table access; the public passport is served by the server.
