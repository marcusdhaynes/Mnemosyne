# Business Drive backup — implementation foundation

This branch adds server-side folder provisioning, not a deployed backup service. Do not enable production uploads until written provider approval and business OAuth authorization are obtained.

## Configuration

The owner has confirmed that the existing 5 TB subscription is attached to the designated storage account, and the dedicated private folder `Mnemosyne - Private Storage` has been created and verified. Store its folder ID and the confirmed account email in server-only deployment configuration. Do not use credentials from any other Google account; never commit account-specific identifiers, OAuth secrets, refresh tokens or customer photos to this public repository. The application must use its own OAuth client and must not rely on a ChatGPT connection. Use a dedicated Google Cloud OAuth client with the minimum applicable Drive scopes, offline access, and a securely stored refresh token. Verify that the token has access to the root folder. The adapter refuses mismatched account identity, missing approval, a shared or unowned root, and missing customer consent.

The adapter receives an access-token provider, expected business owner, root ID and approved flag. Only an authenticated backend may invoke it. Set approved only after written approval. Never accept account ID, device ID, session time, consent or root ID as authorization claims from the browser; resolve ownership and consent from verified server records. Serialize folder provisioning by account/device/session using database locks or a durable job queue; Google Drive permits duplicate names and this adapter is not a distributed lock.

## Folder layout

    Mnemosyne - Private Storage
      Somniel Synchreaua [iPhone 18]
        [202612030923]
          Camera Roll
          Family

The device and session display labels are not identity keys. The adapter uses distinct account, device and session identifiers to derive Drive appProperties keys; repeat sequential provisioning reuses matching folder IDs. The timestamp is the start of a backup session (not each photo), formatted YYYYMMDDHHmm in a supplied time zone, UTC by default. Keep the session identifier stable across retries. Browser clients cannot reliably determine device name or exact model; native platform APIs should be used when permitted, otherwise show an editable label and honest fallback.

Customer library data remains private. Do not grant staff broad Drive access: provide an authenticated, order-scoped staff gateway only after specific customer authorization. Do not enable public links.

## Verification

Run node --test tests/business-drive.test.mjs or npm test. These are mocked API tests, not live Google tests.

## Remaining work / go-live gate

- Obtain Google Drive API written approval for application backup.
- Authorize the intended business account and create the verified root.
- Connect the adapter to authenticated server routes and durable Supabase identity/consent/session records.
- Implement original-byte uploads, durable incremental queues, resumable transfers, deduplication, capacity reservations, download/delete flows and independent backups.
- Add native device metadata and explicit backup opt-in UI; implement platform background scheduling.
- Implement order-specific staff access, logs and deletion.
- Execute live synthetic-file tests, permission tests and full release matrix before deployment.
