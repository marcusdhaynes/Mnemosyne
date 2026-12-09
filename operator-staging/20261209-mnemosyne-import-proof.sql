-- Isolated Mnemosyne operator proof ONLY. No regular migration/deployment.
begin;
create table public.mnemosyne_import_proof_once (
  singleton boolean primary key default true check(singleton),
  nonce_hash text not null check(nonce_hash ~ '^[a-f0-9]{64}$'),
  expires_at timestamptz not null,
  claimed_at timestamptz
);
alter table public.mnemosyne_import_proof_once enable row level security;
revoke all on public.mnemosyne_import_proof_once from public,anon,authenticated;
grant select,insert,update,delete on public.mnemosyne_import_proof_once to service_role;
create function public.mnemosyne_import_proof_claim_v1(p_hash text)
returns boolean language sql security invoker set search_path=''
as $$
 with chosen as (
  update public.mnemosyne_import_proof_once set claimed_at=statement_timestamp()
  where singleton=true and nonce_hash=p_hash and claimed_at is null
  and expires_at>statement_timestamp() and expires_at<=statement_timestamp()+interval '10 minutes'
  returning 1
 )
 select exists(select 1 from chosen);
$$;
revoke all on function public.mnemosyne_import_proof_claim_v1(text) from public,anon,authenticated;
grant execute on function public.mnemosyne_import_proof_claim_v1(text) to service_role;
commit;
