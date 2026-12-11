// Isolated preview configuration; no endpoint or rollout flag is enabled by default.
const managedR2Preview=bool.fromEnvironment('MNEMOSYNE_R2_PREVIEW');
const managedR2Host=String.fromEnvironment('MNEMOSYNE_R2_HOST');
bool get managedR2Configured=>RegExp(r'^mnemosyne-backup\.[a-z0-9][a-z0-9-]{0,61}\.workers\.dev$').hasMatch(managedR2Host);
String get managedPrefix=>managedR2Preview?'managed-r2-v1:asset:':'managed-backup-v1:asset:';
String get managedIntent=>managedR2Preview?'managed-r2-v1:intent:':'managed-backup-v1:intent:';
String get managedKeyFilename=>managedR2Preview?'managed-r2-v1.key':'managed-backup-v1.key';
