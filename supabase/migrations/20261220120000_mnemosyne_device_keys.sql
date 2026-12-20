-- Per-install device keys for promptless Mnemosyne backup provisioning.
-- Clients self-provision on their first Backup press; only SHA-256 hashes of
-- keys are stored, keys are revocable per install, and the existing global
-- owner device key keeps working for already-authorized devices.
create table if not exists public.mnemosyne_device_keys (
  id uuid primary key default gen_random_uuid(),
  install_id uuid not null,
  key_hash text not null unique,
  label text,
  revoked boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists mnemosyne_device_keys_install_idx
  on public.mnemosyne_device_keys (install_id);
alter table public.mnemosyne_device_keys enable row level security;
revoke all on public.mnemosyne_device_keys from public, anon, authenticated;
grant select, insert, update, delete on public.mnemosyne_device_keys to service_role;
