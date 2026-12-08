-- The Drive folder ID is private configuration, not part of source or exposed to clients.
create or replace function public.mnemosyne_owner_drive_root_read()
returns text
language sql
stable
security invoker
set search_path = ''
as $$
  select decrypted_secret from vault.decrypted_secrets
  where name = 'mnemosyne_owner_drive_root_v1'
  limit 1
$$;
revoke all on function public.mnemosyne_owner_drive_root_read() from public, anon, authenticated;
grant execute on function public.mnemosyne_owner_drive_root_read() to service_role;
