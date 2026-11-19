-- Health Log: accounts, encrypted entries and plans.
-- Run once in the Supabase SQL editor (Project → SQL Editor → New query → paste → Run).
--
-- Nothing here is readable health information: each row of records is ciphertext made on the person's
-- device, and the vault holds only keys that are themselves encrypted (wrapped). Row-level security
-- limits every account to its own rows.

-- Wrapped data keys, one vault per account
create table if not exists public.vaults (
  user_id uuid primary key references auth.users (id) on delete cascade,
  kdf jsonb not null,                     -- how the password key was derived, e.g. {"v":1,"iterations":600000}
  pw_wrapped text not null,               -- data key wrapped by the password-derived key
  recovery_wrapped text not null,         -- data key wrapped by the recovery key
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Encrypted entries. rev rises on every write, so devices can ask for "everything after rev N".
create sequence if not exists public.records_rev;
create table if not exists public.records (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id text not null check (char_length(id) between 1 and 64),
  iv text not null check (char_length(iv) <= 32),
  ciphertext text not null check (char_length(ciphertext) <= 200000),
  deleted boolean not null default false,
  client_updated_at timestamptz,
  rev bigint not null default nextval('public.records_rev'),
  primary key (user_id, id)
);
create index if not exists records_user_rev on public.records (user_id, rev);

-- Stamp a new rev on every write, and never let an older version replace a newer one
-- (two devices syncing at the same moment)
create or replace function public.records_before_write() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and old.client_updated_at is not null and new.client_updated_at is not null
     and new.client_updated_at < old.client_updated_at then
    return null; -- keep the newer row
  end if;
  new.rev := nextval('public.records_rev');
  return new;
end $$;
drop trigger if exists records_before_write on public.records;
create trigger records_before_write before insert or update on public.records
  for each row execute function public.records_before_write();

-- Plans. Everyone starts on the free beta; later a Stripe webhook (with the service key) will update this.
create table if not exists public.entitlements (
  user_id uuid primary key references auth.users (id) on delete cascade,
  plan text not null default 'beta' check (plan in ('beta', 'trial', 'monthly', 'yearly', 'lifetime', 'none')),
  status text not null default 'active' check (status in ('active', 'lapsed')),
  trial_ends_at timestamptz,
  period_ends_at timestamptz,
  stripe_customer_id text,
  updated_at timestamptz not null default now()
);

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.entitlements (user_id) values (new.id) on conflict (user_id) do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Each account sees and changes only its own rows. Plans can be read but not changed by the account.
alter table public.vaults enable row level security;
alter table public.records enable row level security;
alter table public.entitlements enable row level security;

drop policy if exists "own vault" on public.vaults;
create policy "own vault" on public.vaults for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy if exists "own records" on public.records;
create policy "own records" on public.records for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy if exists "read own plan" on public.entitlements;
create policy "read own plan" on public.entitlements for select to authenticated
  using (user_id = (select auth.uid()));

-- Delete my account: removes the sign-in and, through the foreign keys, the vault, entries and plan
create or replace function public.delete_account() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'Not signed in';
  end if;
  delete from auth.users where id = auth.uid();
end $$;
revoke execute on function public.delete_account() from public, anon;
grant execute on function public.delete_account() to authenticated;
