-- Health Log: let signed-in accounts use the tables (row-level security still limits each to its own rows).
-- Newer Supabase projects don't grant table access to the API roles automatically.
-- Run once in the SQL editor, after 0001. Safe to run again.

grant usage on schema public to authenticated;
grant select, insert, update, delete on public.vaults to authenticated;
grant select, insert, update, delete on public.records to authenticated;
grant select on public.entitlements to authenticated;
grant usage, select on sequence public.records_rev to authenticated;
grant execute on function public.delete_account() to authenticated;

-- Visitors who aren't signed in get nothing
revoke all on public.vaults, public.records, public.entitlements from anon;
