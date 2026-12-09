-- Operator staging only. This is intentionally NOT in supabase/migrations.
begin;
create table if not exists public.mnemosyne_alt_nonce_once (
 stage text primary key check(stage in ('reserve','canary')),
 nonce_hash text unique not null check(nonce_hash ~ '^[0-9a-f]{64}$'),
 expires_at timestamptz not null,
 claimed_at timestamptz
);
alter table public.mnemosyne_alt_nonce_once enable row level security;
revoke all on public.mnemosyne_alt_nonce_once from public,anon,authenticated;
grant select,insert,update,delete on public.mnemosyne_alt_nonce_once to service_role;
create or replace function public.mnemosyne_alt_claim_once(p_stage text,p_hash text)
returns boolean language sql security invoker set search_path='' as $$
 with claim as (
  update public.mnemosyne_alt_nonce_once
    set claimed_at=statement_timestamp()
    where stage=p_stage and nonce_hash=p_hash and claimed_at is null
      and expires_at>statement_timestamp()
      and expires_at<=statement_timestamp()+interval '10 minutes'
    returning 1
 )
 select exists(select 1 from claim);
$$;
revoke all on function public.mnemosyne_alt_claim_once(text,text) from public,anon,authenticated;
grant execute on function public.mnemosyne_alt_claim_once(text,text) to service_role;
-- Only the isolated service runtime reads these four candidate fields.
create or replace function public.mnemosyne_alt_staging_read()
returns jsonb language sql security definer set search_path='' as $$
 select case when count(*)=count(distinct name) then pg_catalog.jsonb_object_agg(
  case name when 'mnemosyne_alt_candidate_id' then 'candidate'
   when 'mnemosyne_alt_canary_id' then 'canary' when 'mnemosyne_alt_expected_owner' then 'owner'
   when 'mnemosyne_alt_expected_email' then 'email'
   when 'mnemosyne_alt_operator_enable' then 'enabled' when 'mnemosyne_alt_canary_enable' then 'canary_enabled' end, decrypted_secret
  ) else null end
 from vault.decrypted_secrets
 where name in ('mnemosyne_alt_candidate_id','mnemosyne_alt_canary_id','mnemosyne_alt_expected_owner','mnemosyne_alt_expected_email','mnemosyne_alt_operator_enable','mnemosyne_alt_canary_enable');
$$;
revoke all on function public.mnemosyne_alt_staging_read() from public,anon,authenticated;
grant execute on function public.mnemosyne_alt_staging_read() to service_role;
create or replace function public.mnemosyne_alt_reservation_write(p_candidate text,p_canary text)
returns boolean language plpgsql security definer set search_path='' as $$
declare prior jsonb;
begin
 if p_candidate is null or p_canary is null or p_candidate !~ '^[A-Za-z0-9_-]{10,200}$'
 or p_canary !~ '^[A-Za-z0-9_-]{10,200}$'
 or p_candidate=p_canary then return false;end if;
 perform pg_catalog.pg_advisory_xact_lock(918274603);
 if not exists (select 1 from public.mnemosyne_alt_nonce_once where stage='reserve'
   and claimed_at>statement_timestamp()-interval '60 seconds' and expires_at>statement_timestamp()) then return false;end if;
 prior:=public.mnemosyne_alt_staging_read();
 if prior->>'enabled' is distinct from 'approved-distinct-private-folder-v1' then return false;end if;
 if prior ? 'candidate' or prior ? 'canary' then
  return coalesce(prior->>'candidate'=p_candidate and prior->>'canary'=p_canary,false);
 end if;
 perform vault.create_secret(p_candidate,'mnemosyne_alt_candidate_id');
 perform vault.create_secret(p_canary,'mnemosyne_alt_canary_id');
 return true;
end;
$$;
revoke all on function public.mnemosyne_alt_reservation_write(text,text) from public,anon,authenticated;
grant execute on function public.mnemosyne_alt_reservation_write(text,text) to service_role;
commit;
