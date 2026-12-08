-- Disabled by default: no public grants, no media or service keys in this schema.
create table public.mn_managed_devices_v1 (
  id uuid primary key default gen_random_uuid(), credential_hash text unique not null check (credential_hash ~ '^[0-9a-f]{64}$'),
  folder_id text unique, created_at timestamptz not null default now(), disabled boolean not null default false
);
create table public.mn_managed_usage_v1 (
  bucket text primary key, requests integer not null default 0, bytes bigint not null default 0,
  enrollments integer not null default 0, day date not null default (now() at time zone 'UTC')::date
);
create table public.mn_managed_jobs_v1 (
  owner uuid not null references public.mn_managed_devices_v1(id), asset text not null check (asset ~ '^[0-9a-f]{64}$'),
  size bigint not null check (size between 1 and 5368709120), object_id text unique, session_sealed text,
  created_at timestamptz not null default now(), verified boolean not null default false, receipt uuid not null default gen_random_uuid(),
  primary key(owner,asset)
);
alter table public.mn_managed_devices_v1 enable row level security;
alter table public.mn_managed_usage_v1 enable row level security;
alter table public.mn_managed_jobs_v1 enable row level security;
revoke all on public.mn_managed_devices_v1,public.mn_managed_usage_v1,public.mn_managed_jobs_v1 from anon,authenticated;
grant select,update on public.mn_managed_jobs_v1,public.mn_managed_devices_v1 to service_role;

create index mn_managed_stale_unbound_v1 on public.mn_managed_jobs_v1(created_at) where object_id is null and not verified;
create function public.mn_managed_admit_v1(p_hash text,p_source text,p_asset text,p_size bigint,p_charge integer)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare d public.mn_managed_devices_v1; j public.mn_managed_jobs_v1; v_day date := (now() at time zone 'UTC')::date; k text; source_key text;
begin
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' or p_source is null or p_source !~ '^[0-9a-f]{64}$'
     or p_asset is null or p_asset !~ '^[0-9a-f]{64}$'
     or p_size is null or p_size < 1 or p_size > 5368709120 or p_charge is null or p_charge < 0 or p_charge > least(p_size,8388608) then return null; end if;
  -- All counter mutations, enrollments and initial reservations are atomic. Global lock serializes admission, not actual Drive uploads.
  perform pg_catalog.pg_advisory_xact_lock(826730318);
  -- Only unbound reservations can be reclaimed here. No Drive write could have started.
  delete from public.mn_managed_jobs_v1 where object_id is null and not verified and created_at < now()-interval '24 hours';
  select * into d from public.mn_managed_devices_v1 where credential_hash=p_hash;
  if d.disabled is true then return null; end if;
  -- Counters intentionally have bounded key cardinality per day.
  delete from public.mn_managed_usage_v1 where day<v_day;
  insert into public.mn_managed_usage_v1(bucket,day) values('global',v_day) on conflict do nothing;
  if exists(select 1 from public.mn_managed_usage_v1 where bucket='global' and
    (requests>=10000 or bytes+p_charge>17179869184 or (d.id is null and enrollments>=20))) then return null; end if;
  source_key:='source:'||p_source;
  insert into public.mn_managed_usage_v1(bucket,day) values(source_key,v_day) on conflict do nothing;
  if exists(select 1 from public.mn_managed_usage_v1 where bucket=source_key and
    (requests>=5000 or bytes+p_charge>6442450944 or (d.id is null and enrollments>=4))) then return null; end if;
  update public.mn_managed_usage_v1 set requests=requests+1,bytes=bytes+p_charge,enrollments=enrollments+(case when d.id is null then 1 else 0 end)
    where bucket in ('global',source_key);
  if d.id is null then
    if (select count(*) from public.mn_managed_devices_v1)>=2000 then return null; end if;
    insert into public.mn_managed_devices_v1(credential_hash) values(p_hash) returning * into d;
  end if;
  k:=d.id::text;
  insert into public.mn_managed_usage_v1(bucket,day) values(k,v_day) on conflict do nothing;
  if exists(select 1 from public.mn_managed_usage_v1 where bucket=k and (requests>=4096 or bytes+p_charge>5368709120)) then return null; end if;
  update public.mn_managed_usage_v1 set requests=requests+1,bytes=bytes+p_charge where bucket=k;
  select * into j from public.mn_managed_jobs_v1 where owner=d.id and asset=p_asset;
  if found and j.size<>p_size then return null; end if;
  if not found then
    if (select count(*) from public.mn_managed_jobs_v1 where owner=d.id)>=10000 then return null; end if;
    if (select coalesce(sum(size),0) from public.mn_managed_jobs_v1 where owner=d.id)+p_size>10737418240 then return null; end if;
    if (select coalesce(sum(size),0) from public.mn_managed_jobs_v1)+p_size>107374182400 then return null; end if;
    insert into public.mn_managed_jobs_v1(owner,asset,size) values(d.id,p_asset,p_size) returning * into j;
  end if;
  return jsonb_build_object('owner',j.owner,'receipt',j.receipt,'object_id',j.object_id,'session',j.session_sealed,'verified',j.verified);
end $$;
revoke all on function public.mn_managed_admit_v1(text,text,text,bigint,integer) from public,anon,authenticated;
grant execute on function public.mn_managed_admit_v1(text,text,text,bigint,integer) to service_role;
