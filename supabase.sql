-- Run this once in Supabase: SQL Editor > New query > paste > Run.

create table public.reports (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  reason text not null check (char_length(reason) <= 30),
  details text check (char_length(details) <= 300),
  transcript jsonb check (pg_column_size(transcript) < 20000),
  reporter_dev text check (char_length(reporter_dev) <= 40),
  reported_dev text check (char_length(reported_dev) <= 40)
);
alter table public.reports enable row level security;
-- Visitors can ONLY add reports. Nobody but you (dashboard) can read them.
create policy "anyone can file a report" on public.reports for insert to anon with check (true);

create table public.banned_devices (
  device_id text primary key,
  reason text,
  created_at timestamptz not null default now()
);
alter table public.banned_devices enable row level security;
create policy "anyone can check bans" on public.banned_devices for select to anon using (true);
-- To ban someone: Table Editor > banned_devices > Insert row > paste the reported_dev value from a report.
