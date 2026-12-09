-- Operator staging only. This is intentionally NOT in supabase/migrations.
begin;
create table if not exists public.mnemosyne_alt_nonce_once (
 singleton boolean primary key default true check(singleton),
 nonce_hash text not null check(nonce_hash ~ '^[0-9a-f]{64}$'),
 expires_at timestamptz not null,
 claimed_at timestamptz
);
alter table public.mnemosyne_alt_nonce_once enable row level security;
revoke all on public.mnemosyne_alt_nonce_once from public,anon,authenticated;
grant select,insert,update,delete on public.mnemosyne_alt_nonce_once to service_role;
create or replace function public.mnemosyne_alt_claim_once(p_hash text)
returns boolean language sql security invoker set search_path='' as $$
 with claim as (
  update public.mnemosyne_alt_nonce_once
    set claimed_at=statement_timestamp()
    where singleton is true and nonce_hash=p_hash and claimed_at is null
      and expires_at>statement_timestamp()
      and expires_at<=statement_timestamp()+interval '10 minutes'
    returning 1
 )
 select exists(select 1 from claim);
$$;
revoke all on function public.mnemosyne_alt_claim_once(text) from public,anon,authenticated;
grant execute on function public.mnemosyne_alt_claim_once(text) to service_role;
-- Only the isolated service runtime reads these four candidate fields.
create or replace function public.mnemosyne_alt_staging_read()
returns jsonb language sql security definer set search_path='' as $
 select case when count(*)=4 and count(distinct name)=4 then pg_catalog.jsonb_object_agg(
  case name when 'mnemosyne_alt_candidate_id' then 'candidate'
   when 'mnemosyne_alt_canary_id' then 'canary' when 'mnemosyne_alt_expected_owner' then 'owner'
   when 'mnemosyne_alt_expected_email' then 'email' end, decrypted_secret
  ) else null end
 from vault.decrypted_secrets
 where name in ('mnemosyne_alt_candidate_id','mnemosyne_alt_canary_id','mnemosyne_alt_expected_owner','mnemosyne_alt_expected_email');
$;
revoke all on function public.mnemosyne_alt_staging_read() from public,anon,authenticated;
grant execute on function public.mnemosyne_alt_staging_read() to service_role;
commit;
