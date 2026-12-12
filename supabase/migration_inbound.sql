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

-- short reference per lead, used in the reply address (lead-<ref>@reply...)
alter table leads add column if not exists ref text;
update leads set ref = substr(md5(id::text), 1, 6) where ref is null;
alter table leads alter column ref set default substr(md5(gen_random_uuid()::text), 1, 6);
create unique index if not exists leads_ref_idx on leads (ref);
