\set ON_ERROR_STOP on
create role anon;
create role authenticated;
create role service_role bypassrls;
create schema vault;
create table vault.decrypted_secrets(name text,decrypted_secret text);
\ir ../operator-staging/20261209-mnemosyne-alt-one-use.sql
insert into vault.decrypted_secrets values ('mnemosyne_alt_candidate_id','not-production-id'),
 ('mnemosyne_alt_canary_id','not-production-canary'),('mnemosyne_alt_expected_owner','fixture-owner'),
 ('mnemosyne_alt_expected_email','fixture@example.test'),('unrelated','must-not-leak');
do $$ begin
 if has_function_privilege('anon','public.mnemosyne_alt_claim_once(text)','EXECUTE')
 or has_function_privilege('authenticated','public.mnemosyne_alt_staging_read()','EXECUTE')
 or has_table_privilege('anon','public.mnemosyne_alt_nonce_once','SELECT')
 or not has_function_privilege('service_role','public.mnemosyne_alt_claim_once(text)','EXECUTE') then
 raise exception 'alternate operator privilege boundary failed';end if;
end $$;
set role service_role;
insert into public.mnemosyne_alt_nonce_once(nonce_hash,expires_at) values(repeat('a',64),statement_timestamp()+interval '5 minutes');
do $$begin
 if public.mnemosyne_alt_claim_once(repeat('b',64)) then raise exception 'wrong nonce';end if;
 if not public.mnemosyne_alt_claim_once(repeat('a',64)) then raise exception 'valid nonce rejected';end if;
 if public.mnemosyne_alt_claim_once(repeat('a',64)) then raise exception 'claimed twice';end if;
 if public.mnemosyne_alt_staging_read()<> '{"candidate":"not-production-id","canary":"not-production-canary","owner":"fixture-owner","email":"fixture@example.test"}'::jsonb then raise exception 'unexpected Vault scope';end if;
end $$;
update public.mnemosyne_alt_nonce_once set claimed_at=null,expires_at=now()-interval '1 second';
do $$ begin if public.mnemosyne_alt_claim_once(repeat('a',64)) then raise exception 'expired nonce';end if;end $$;
update public.mnemosyne_alt_nonce_once set expires_at=now()+interval '20 minutes';
do $$ begin if public.mnemosyne_alt_claim_once(repeat('a',64)) then raise exception 'overlong nonce';end if;end $$;
reset role;
