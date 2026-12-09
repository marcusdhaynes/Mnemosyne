-- Mnemosyne-only managed uploads, never the legacy backup pin.
begin;
create function public.mnemosyne_managed_vault_root_read_v1()
returns text language sql security definer set search_path=''
as $$
 select case when count(*)=1
   and min(decrypted_secret) ~ '^[A-Za-z0-9_-]{10,200}$'
   then min(decrypted_secret) else null end
 from vault.decrypted_secrets where name='mnemosyne_alt_candidate_id';
$$;
revoke all on function public.mnemosyne_managed_vault_root_read_v1() from public,anon,authenticated;
grant execute on function public.mnemosyne_managed_vault_root_read_v1() to service_role;
commit;
