\set ON_ERROR_STOP on
create schema vault;
create table vault.decrypted_secrets(name text,decrypted_secret text);
\ir ../supabase/migrations/20261209123500_mnemosyne_managed_vault_root.sql
insert into vault.decrypted_secrets values('mnemosyne_owner_drive_root','legacy-unrelated-folder');
do $$begin
 if public.mnemosyne_managed_vault_root_read_v1() is not null then raise exception 'legacy fallback';end if;
 if has_function_privilege('anon','public.mnemosyne_managed_vault_root_read_v1()','EXECUTE') or
    has_function_privilege('authenticated','public.mnemosyne_managed_vault_root_read_v1()','EXECUTE') or
    not has_function_privilege('service_role','public.mnemosyne_managed_vault_root_read_v1()','EXECUTE')
 then raise exception 'unexpected permission grants';end if;
end$$;
insert into vault.decrypted_secrets values('mnemosyne_alt_candidate_id','fixture-exact-candidate');
set role service_role;
do $$begin
 if public.mnemosyne_managed_vault_root_read_v1() is distinct from 'fixture-exact-candidate' then raise exception 'known alternate missing';end if;
end$$;
reset role;
insert into vault.decrypted_secrets values('mnemosyne_alt_candidate_id','fixture-duplicate-id');
do $$begin
 if public.mnemosyne_managed_vault_root_read_v1() is not null then raise exception 'ambiguous binding';end if;
end$$;
delete from vault.decrypted_secrets where decrypted_secret='fixture-duplicate-id';
update vault.decrypted_secrets set decrypted_secret='../bad/id' where name='mnemosyne_alt_candidate_id';
do $$begin
 if public.mnemosyne_managed_vault_root_read_v1() is not null then raise exception 'invalid ID';end if;
end$$;
