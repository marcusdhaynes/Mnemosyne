-- Restrict the OAuth bootstrap gate and one-time claims to the backend service role.
create table if not exists public.mnemosyne_oauth_bootstrap (id boolean primary key default true check(id), token_hash text not null, expires_at timestamptz not null);
create table if not exists public.mnemosyne_oauth_claims (claim_hash text primary key, revision text not null, owner_id text not null, expires_at timestamptz not null);
alter table public.mnemosyne_oauth_bootstrap enable row level security;
alter table public.mnemosyne_oauth_claims enable row level security;
revoke all on public.mnemosyne_oauth_bootstrap,public.mnemosyne_oauth_claims from public,anon,authenticated;
grant select,insert,update,delete on public.mnemosyne_oauth_bootstrap,public.mnemosyne_oauth_claims to service_role;
create or replace function public.mnemosyne_oauth_config_read() returns jsonb language sql security invoker set search_path='' as $$ select decrypted_secret::jsonb from vault.decrypted_secrets where name='mnemosyne_owner_oauth_v1' limit 1 $$;
create or replace function public.mnemosyne_oauth_config_bootstrap(p_hash text,p_config jsonb) returns boolean language plpgsql security invoker set search_path='' as $$
begin
 perform pg_catalog.pg_advisory_xact_lock(714212013);
 if exists(select 1 from vault.decrypted_secrets where name='mnemosyne_owner_oauth_v1') then return false; end if;
 delete from public.mnemosyne_oauth_bootstrap where id and token_hash=p_hash and expires_at>pg_catalog.now();
 if not found then return false; end if;
 perform vault.create_secret(p_config::text,'mnemosyne_owner_oauth_v1','Mnemosyne designated owner OAuth configuration'); return true;
end $$;
create or replace function public.mnemosyne_oauth_config_refresh(p_revision text,p_token text,p_owner text) returns boolean language plpgsql security invoker set search_path='' as $$
declare sid uuid; current_config jsonb;
begin
 perform pg_catalog.pg_advisory_xact_lock(714212013);
 select id,decrypted_secret::jsonb into sid,current_config from vault.decrypted_secrets where name='mnemosyne_owner_oauth_v1';
 if sid is null or current_config->>'revision' is distinct from p_revision or (coalesce(current_config->>'owner_id','')<>'' and current_config->>'owner_id'<>p_owner) then return false; end if;
 perform vault.update_secret(sid,(current_config||pg_catalog.jsonb_build_object('refresh_token',p_token,'owner_id',p_owner))::text);
 return true;
end $$;
revoke all on function public.mnemosyne_oauth_config_read(),public.mnemosyne_oauth_config_bootstrap(text,jsonb),public.mnemosyne_oauth_config_refresh(text,text,text) from public,anon,authenticated;
grant execute on function public.mnemosyne_oauth_config_read(),public.mnemosyne_oauth_config_bootstrap(text,jsonb),public.mnemosyne_oauth_config_refresh(text,text,text) to service_role;
