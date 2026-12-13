-- RAAD Cockpit schema. Run the whole file once in Supabase: SQL Editor > New query > paste > Run.
-- Then add yourself as an admin (see the last section).

create extension if not exists pgcrypto;

-- ---------- who may use the panel ----------
create table if not exists admins (email text primary key);

create or replace function is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from admins where lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')));
$$;

-- ---------- leads ----------
create table if not exists leads (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  source text default 'website',
  name text, company text, email text, phone text,
  vehicle_interest text,
  message text,
  wants_finance boolean default false,
  status text not null default 'new' check (status in ('new','active','won','lost')),
  stage text not null default 'enquiry',
  closed_at timestamptz,
  closed_reason text,
  closed_note text,
  value numeric(12,2),
  next_action text,
  next_action_date date,
  raw jsonb
);
create index if not exists leads_status_idx on leads (status);
create index if not exists leads_created_idx on leads (created_at desc);
create index if not exists leads_email_idx on leads (lower(email));

-- ---------- timeline ----------
create table if not exists activities (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references leads(id) on delete cascade,
  created_at timestamptz not null default now(),
  type text not null,            -- enquiry | note | email_out | partner_request | quote | status
  subject text,
  body text,
  meta jsonb
);
create index if not exists activities_lead_idx on activities (lead_id, created_at desc);

-- ---------- partners (suppliers / dealers you ask for prices) ----------
create table if not exists partners (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  name text not null,
  contact_name text,
  email text not null,
  phone text,
  notes text,
  active boolean not null default true
);

create table if not exists partner_requests (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references leads(id) on delete cascade,
  created_at timestamptz not null default now(),
  vehicle text, spec text, quantity text,
  subject text, body text
);

create table if not exists partner_request_recipients (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references partner_requests(id) on delete cascade,
  partner_id uuid not null references partners(id) on delete cascade,
  sent_at timestamptz,
  price numeric(12,2),
  availability text,
  note text,
  replied_at timestamptz
);
create index if not exists prr_request_idx on partner_request_recipients (request_id);

-- ---------- templates ----------
create table if not exists templates (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  kind text not null check (kind in ('email','partner_request')),
  name text not null,
  subject text,
  body text
);

-- ---------- quotes ----------
create sequence if not exists quote_seq start 1;
create table if not exists quotes (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  lead_id uuid not null references leads(id) on delete cascade,
  number text not null unique default ('Q' || to_char(now(), 'YY') || '-' || lpad(nextval('quote_seq')::text, 4, '0')),
  valid_until date,
  vehicle text,
  lines jsonb not null default '[]',
  vat_rate numeric(5,2) not null default 20,
  subtotal numeric(12,2) not null default 0,
  vat numeric(12,2) not null default 0,
  total numeric(12,2) not null default 0,
  notes text,
  pdf_path text,
  sent_at timestamptz
);
create index if not exists quotes_lead_idx on quotes (lead_id);

-- ---------- settings (key / value) ----------
create table if not exists settings (key text primary key, value text);

-- keep updated_at fresh on leads
create or replace function touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;
drop trigger if exists leads_touch on leads;
create trigger leads_touch before update on leads for each row execute function touch_updated_at();

-- ---------- row level security: only admins can read or write anything ----------
do $$
declare t text;
begin
  foreach t in array array['admins','leads','activities','partners','partner_requests','partner_request_recipients','templates','quotes','settings']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists %I on %I', t || '_admin', t);
    execute format('create policy %I on %I for all to authenticated using (is_admin()) with check (is_admin())', t || '_admin', t);
  end loop;
end $$;

-- ---------- private storage bucket for quote PDFs ----------
insert into storage.buckets (id, name, public) values ('quotes', 'quotes', false) on conflict (id) do nothing;
drop policy if exists quotes_files_admin on storage.objects;
create policy quotes_files_admin on storage.objects for all to authenticated
  using (bucket_id = 'quotes' and is_admin()) with check (bucket_id = 'quotes' and is_admin());

-- ---------- inbound email (replies) ----------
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

-- ---------- starter content (edit all of this in the panel) ----------
-- Dollar-quoted strings ($q$ ... $q$) so apostrophes and line breaks need no escaping.
insert into settings (key, value) values
 ('company_name', $q$RAAD Vans$q$),
 ('legal_line', $q$RAAD Vans is a trading name of Sax Ltd, registered in the Isle of Man, company number 136910C. VAT number GB005551607. Registered office: Sandford Villa, Douglas, Isle of Man, IM2 5HW.$q$),
 ('my_name', $q$Ben$q$),
 ('email_signature', $q$Kind regards,
Ben
RAAD Vans
07624 409665
sales@raadvans.com
www.raadvans.com$q$),
 ('vat_rate', $q$20$q$),
 ('quote_validity_days', $q$7$q$),
 ('quote_notes', $q$Prices are shown excluding VAT unless stated. Stock and specification are confirmed on order. Delivery date is an estimate and is confirmed when the van is ordered. See www.raadvans.com/terms for our terms of sale.$q$),
 ('lost_reasons', $q$Price too high
Bought elsewhere
No response
Finance declined
Timing
Vehicle unavailable
Other$q$)
on conflict (key) do nothing;

insert into templates (kind, name, subject, body)
select 'email', 'Enquiry received', $q$Your van enquiry: {{vehicle}}$q$,
$q$Hi {{first_name}},

Thanks for getting in touch about {{vehicle}}. I am looking into stock and pricing and will come back to you shortly with a written quotation.

If there is anything you would like me to know in the meantime, such as timing, colour or specification, just reply to this email.$q$
where not exists (select 1 from templates where name = 'Enquiry received');

insert into templates (kind, name, subject, body)
select 'email', 'Quotation attached', $q$Your RAAD Vans quotation {{quote_number}}$q$,
$q$Hi {{first_name}},

Please find attached quotation {{quote_number}} for {{vehicle}}, totalling {{quote_total}} including VAT.

The quotation is valid until {{quote_valid_until}}. If you would like to go ahead, or want anything changed, just reply to this email.$q$
where not exists (select 1 from templates where name = 'Quotation attached');

insert into templates (kind, name, subject, body)
select 'email', 'Follow up', $q$Following up: {{vehicle}}$q$,
$q$Hi {{first_name}},

Just following up on the quotation for {{vehicle}}. Do you have any questions, or would you like me to adjust anything?$q$
where not exists (select 1 from templates where name = 'Follow up');

insert into templates (kind, name, subject, body)
select 'partner_request', 'Price request', $q$Price request: {{vehicle}}$q$,
$q$Hi {{partner_contact}},

I have a customer looking for {{vehicle}}.

Specification: {{spec}}
Quantity: {{quantity}}

Could you please let me know your best price, and when you could supply it?

Thanks$q$
where not exists (select 1 from templates where name = 'Price request');

-- ---------- LAST STEP: make yourself an admin (replace with your login email) ----------
-- insert into admins (email) values ('ben@sax.co.im');

-- ---------- market prices (from the price watch) ----------
create table if not exists market (
  id int primary key default 1 check (id = 1),
  updated_at timestamptz not null default now(),
  data jsonb not null default '{}'
);
alter table market enable row level security;
drop policy if exists market_admin on market;
create policy market_admin on market for all to authenticated using (is_admin()) with check (is_admin());
