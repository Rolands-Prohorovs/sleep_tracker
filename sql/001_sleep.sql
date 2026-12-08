-- =====================================================================
-- 001_sleep.sql  —  Sleep tracker table, Row Level Security, grants
-- Run once in Supabase: Dashboard → SQL Editor → New query → paste → Run.
-- Safe to re-run: it does not drop or change existing data.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Shared helper: keeps updated_at current. Future trackers reuse it.
-- ---------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------
-- Table
--   wake_date : the calendar day you woke up (Latvian time). One per day.
--   bed_at    : exact moment you went to bed  (timestamptz = absolute instant)
--   wake_at   : exact moment you woke up
--   duration_min is computed by the database from the two instants, so
--   daylight-saving nights (23 h / 25 h days) are always correct.
-- ---------------------------------------------------------------------
create table if not exists public.sleep_entries (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null default auth.uid()
                  references auth.users (id) on delete cascade,
  wake_date     date not null,
  bed_at        timestamptz not null,
  wake_at       timestamptz not null,
  duration_min  integer generated always as
                  (round(extract(epoch from (wake_at - bed_at)) / 60)::integer) stored,
  note          text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),

  constraint sleep_one_entry_per_day unique (user_id, wake_date),
  constraint sleep_wake_after_bed    check (wake_at > bed_at),
  constraint sleep_max_24h           check (wake_at - bed_at <= interval '24 hours'),
  constraint sleep_note_length       check (note is null or char_length(note) <= 500)
);

drop trigger if exists sleep_entries_updated_at on public.sleep_entries;
create trigger sleep_entries_updated_at
  before update on public.sleep_entries
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------
-- Row Level Security: only the logged-in owner can see or change a row.
-- ---------------------------------------------------------------------
alter table public.sleep_entries enable row level security;

drop policy if exists "sleep: owner can select" on public.sleep_entries;
drop policy if exists "sleep: owner can insert" on public.sleep_entries;
drop policy if exists "sleep: owner can update" on public.sleep_entries;
drop policy if exists "sleep: owner can delete" on public.sleep_entries;

create policy "sleep: owner can select" on public.sleep_entries
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "sleep: owner can insert" on public.sleep_entries
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "sleep: owner can update" on public.sleep_entries
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "sleep: owner can delete" on public.sleep_entries
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- ---------------------------------------------------------------------
-- Grants: logged-in users only. The anonymous role gets nothing at all.
-- (RLS above still limits each user to their own rows.)
-- ---------------------------------------------------------------------
revoke all on table public.sleep_entries from anon, authenticated;
grant select, insert, update, delete on table public.sleep_entries to authenticated;

revoke all on function public.set_updated_at() from public, anon, authenticated;
