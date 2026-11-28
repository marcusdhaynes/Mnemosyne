# Mnemosyne Supabase contract

Project: Somniel Holdings LLC (`tbrqqjrzknhdnwcpkqro`). Schema: `app_mnemosyne`. Executor: `app_mnemosyne_executor` (NOLOGIN, NOINHERIT, NOBYPASSRLS). Registered in `app_directory.app_routes` as Mnemosyne.

Provisioned migration: `provision_mnemosyne_private_app_schema`.

Tables: `__app_metadata`, `release_manifests`, `feature_config`, `user_preferences`, `sync_devices`. All have RLS enabled. No anonymous or authenticated client grants; schema is private. Executor can manage release manifests and feature configuration, not user data. Future user endpoints require explicit authorization, narrowly scoped grants, and isolation tests. No client keys or credentials in this repository. No photo files, hashes, facial embeddings or GPS data uploaded. No live client integration or update delivery claimed. Release manifests must refer only to verified artifacts and digests.
