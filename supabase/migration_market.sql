-- Market prices pushed in by the price watch (one row, replaced after every run)
create table if not exists market (
  id int primary key default 1 check (id = 1),
  updated_at timestamptz not null default now(),
  data jsonb not null default '{}'
);
alter table market enable row level security;
drop policy if exists market_admin on market;
create policy market_admin on market for all to authenticated using (is_admin()) with check (is_admin());
