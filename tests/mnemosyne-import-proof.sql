\set ON_ERROR_STOP on
create role anon;
create role authenticated;
create role service_role bypassrls;
\ir ../operator-staging/20261209-mnemosyne-import-proof.sql
do $$begin
 if has_function_privilege('anon','public.mnemosyne_import_proof_claim_v1(text)','execute') or
    has_function_privilege('authenticated','public.mnemosyne_import_proof_claim_v1(text)','execute') or
    has_table_privilege('anon','public.mnemosyne_import_proof_once','select') or
    not has_function_privilege('service_role','public.mnemosyne_import_proof_claim_v1(text)','execute')
 then raise exception 'invalid proof privilege boundary';end if;
end$$;
set role service_role;
insert into public.mnemosyne_import_proof_once(nonce_hash,expires_at) values(repeat('a',64),now()+interval '3 minutes');
do $$begin
 if public.mnemosyne_import_proof_claim_v1(repeat('b',64)) then raise exception 'wrong proof consumed';end if;
 if not public.mnemosyne_import_proof_claim_v1(repeat('a',64)) then raise exception 'valid proof refused';end if;
 if public.mnemosyne_import_proof_claim_v1(repeat('a',64)) then raise exception 'valid proof replayed';end if;
end$$;
update public.mnemosyne_import_proof_once set claimed_at=null,expires_at=now()-interval '3 minutes';
do $$begin
 if public.mnemosyne_import_proof_claim_v1(repeat('a',64)) then raise exception 'expired proof accepted';end if;
end$$;
