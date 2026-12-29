-- Additive invoice sync and private share-link schema. Existing local data is untouched.
create table if not exists public.aakar_invoices (
  user_id uuid not null references auth.users(id) on delete cascade,
  invoice_number text not null,
  invoice_data jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, invoice_number),
  constraint aakar_invoice_number_nonempty check (length(trim(invoice_number)) > 0),
  constraint aakar_invoice_data_object check (jsonb_typeof(invoice_data) = 'object')
);

create table if not exists public.aakar_invoice_share_links (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  invoice_number text not null,
  token_hash text not null unique,
  expires_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  constraint aakar_share_invoice_owner_fk foreign key (user_id, invoice_number)
    references public.aakar_invoices(user_id, invoice_number) on delete cascade,
  constraint aakar_share_token_hash_hex check (token_hash ~ '^[0-9a-f]{64}$')
);

create index if not exists aakar_invoice_shares_owner_invoice_idx
  on public.aakar_invoice_share_links(user_id, invoice_number);

alter table public.aakar_invoices enable row level security;
alter table public.aakar_invoice_share_links enable row level security;

revoke all on public.aakar_invoices from anon, authenticated;
grant select, insert, update, delete on public.aakar_invoices to authenticated;
drop policy if exists "Owners manage their invoices" on public.aakar_invoices;
create policy "Owners manage their invoices" on public.aakar_invoices
  for all to authenticated using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

revoke all on public.aakar_invoice_share_links from anon, authenticated;
grant select, insert, update on public.aakar_invoice_share_links to authenticated;
drop policy if exists "Owners manage their invoice share links" on public.aakar_invoice_share_links;
create policy "Owners manage their invoice share links" on public.aakar_invoice_share_links
  for all to authenticated using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create or replace function public.get_aakar_shared_invoice(p_token_hash text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select i.invoice_data
  from public.aakar_invoice_share_links as s
  join public.aakar_invoices as i
    on i.user_id = s.user_id and i.invoice_number = s.invoice_number
  where s.token_hash = p_token_hash
    and s.revoked_at is null
    and (s.expires_at is null or s.expires_at > pg_catalog.now())
  limit 1;
$$;

revoke all on function public.get_aakar_shared_invoice(text) from public;
grant execute on function public.get_aakar_shared_invoice(text) to anon, authenticated;

-- One email per authenticated account per minute. The table is never exposed to clients.
create table if not exists public.aakar_invoice_email_limits (
  user_id uuid primary key references auth.users(id) on delete cascade,
  last_sent_at timestamptz not null
);
alter table public.aakar_invoice_email_limits enable row level security;
revoke all on public.aakar_invoice_email_limits from anon, authenticated;

create or replace function public.claim_aakar_invoice_email_slot()
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  affected integer;
  current_user_id uuid := auth.uid();
begin
  if current_user_id is null then return false; end if;
  insert into public.aakar_invoice_email_limits(user_id, last_sent_at)
  values (current_user_id, pg_catalog.now())
  on conflict (user_id) do update set last_sent_at = excluded.last_sent_at
    where public.aakar_invoice_email_limits.last_sent_at < pg_catalog.now() - interval '1 minute';
  get diagnostics affected = row_count;
  return affected = 1;
end;
$$;
revoke all on function public.claim_aakar_invoice_email_slot() from public;
grant execute on function public.claim_aakar_invoice_email_slot() to authenticated;
