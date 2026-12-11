// Inactive release configuration. Set only an authorized app-exclusive Worker hostname in a preview build.
export const MANAGED_R2_PREVIEW = false;
export const MANAGED_R2_HOST = '';
export const isDedicatedR2Host=h=>/^mnemosyne-backup\.[a-z0-9][a-z0-9-]{0,61}\.workers\.dev$/.test(h);
export const managedR2Configured=isDedicatedR2Host(MANAGED_R2_HOST);
export const managedR2Max=4*1024*1024;
export const managedAssetPrefix=MANAGED_R2_PREVIEW?'managed-r2-v1:asset:':'managed-backup-v1:asset:';
export const managedCredentialKey=MANAGED_R2_PREVIEW?'managed-r2-v1:credential':'managed-backup-v1:credential';
export const managedJobKind=MANAGED_R2_PREVIEW?'mnemosyne-managed-r2-v1':'mnemosyne-managed-v1';
