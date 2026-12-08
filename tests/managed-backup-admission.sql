\set ON_ERROR_STOP on
create role anon;
create role authenticated;
create role service_role;
\ir ../supabase/migrations/20261208190500_mnemosyne_managed_backup.sql
do $$
declare a jsonb; b jsonb; repeated jsonb;
begin
 if has_function_privilege('anon','public.mn_managed_admit_v1(text,text,text,bigint,integer)','execute') or
    has_function_privilege('authenticated','public.mn_managed_admit_v1(text,text,text,bigint,integer)','execute') then raise exception 'public admission'; end if;
 a:=public.mn_managed_admit_v1(repeat('a',64),repeat('f',64),repeat('c',64),100,100);
 b:=public.mn_managed_admit_v1(repeat('b',64),repeat('f',64),repeat('c',64),100,100);
 repeated:=public.mn_managed_admit_v1(repeat('a',64),repeat('f',64),repeat('c',64),100,0);
 if (select bytes from public.mn_managed_usage_v1 where bucket='global')<>200 then raise exception 'resume probe charged declared asset size'; end if;
 if (select count(*) from public.mn_managed_jobs_v1)<>2 then raise exception 'retry created new lifetime reservation'; end if;
 if a is null or b is null or repeated is null or a->>'owner'=b->>'owner' or a->>'receipt'=b->>'receipt'
  or a->>'owner'<>repeated->>'owner' or a->>'receipt'<>repeated->>'receipt' then raise exception 'receipt isolation or replay'; end if;
 if public.mn_managed_admit_v1(repeat('a',64),repeat('f',64),repeat('c',64),101,101) is not null then raise exception 'asset byte binding'; end if;
 update public.mn_managed_devices_v1 set disabled=true where credential_hash=repeat('a',64);
 if public.mn_managed_admit_v1(repeat('a',64),repeat('f',64),repeat('c',64),100,100) is not null then raise exception 'revoked device admitted'; end if;
 update public.mn_managed_usage_v1 set enrollments=4 where bucket='source:'||repeat('f',64);
 if public.mn_managed_admit_v1(repeat('d',64),repeat('f',64),repeat('c',64),100,100) is not null then raise exception 'source enrollment cap'; end if;
 update public.mn_managed_jobs_v1 set created_at=now()-interval '25 hours';
 update public.mn_managed_jobs_v1 set object_id='bound-upload-fixture' where owner=(b->>'owner')::uuid;
 perform public.mn_managed_admit_v1(repeat('b',64),repeat('1',64),repeat('c',64),100,0);
 if (select count(*) from public.mn_managed_jobs_v1)<>1 or not exists(select 1 from public.mn_managed_jobs_v1 where object_id='bound-upload-fixture') then raise exception 'stale cleanup incorrectly retains unbound or drops bound'; end if;
 update public.mn_managed_usage_v1 set enrollments=20 where bucket='global';
 if public.mn_managed_admit_v1(repeat('d',64),repeat('1',64),repeat('c',64),100,100) is not null then raise exception 'global enrollment cap'; end if;
 update public.mn_managed_usage_v1 set bytes=17179869184 where bucket='global';
 if public.mn_managed_admit_v1(repeat('b',64),repeat('f',64),repeat('c',64),100,100) is not null then raise exception 'global byte cap'; end if;
end $$;
