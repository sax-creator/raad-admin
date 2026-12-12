-- Inbound email support. Run once in Supabase: SQL Editor > New query > paste > Run. Safe to re-run.
alter table leads add column if not exists unread boolean not null default false;
alter table leads add column if not exists last_inbound_at timestamptz;

create table if not exists inbox (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  email_id text unique,
  from_email text,
  from_name text,
  to_addr text,
  subject text,
  body text,
  handled boolean not null default false
);
alter table inbox enable row level security;
drop policy if exists inbox_admin on inbox;
create policy inbox_admin on inbox for all to authenticated using (is_admin()) with check (is_admin());
