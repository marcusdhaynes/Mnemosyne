# Round 44: Android architecture-specific candidate qualification

Base revision: 87b4295d5ecc7a697bd35a9f82394f46fa95bac8. The existing universal APK remains the official qualification input. This independent candidate workflow builds the universal baseline and three ABI-specific APKs from the same revision, verifies archive integrity, exact native architecture, required Flutter/application libraries, application identity, version and cryptographic signing certificate, and requires each candidate to be smaller than the universal baseline. It records exact byte counts, SHA-256 digests and relative savings. No original media or feature is removed.

The candidate artifacts are deliberately excluded from the existing beta release asset pattern. Actual CI results, installed interaction, physical hardware compatibility and publication are pending. No strict audit requirement is newly closed. The existing main verification and rollback checkpoints are unchanged.

Synthetic fixtures cover one universal and three split archives plus wrong ABI, missing library and duplicate entries. Real package builds and signatures are checked in CI.

## Round 50 — observed signature format correction

Run 46192066698 job 141124899701 compiled universal and split APKs but failed certificate output parsing. Downloaded main Android smoke artifact 15272996471: verified status, one signer and V2 Signer: certificate SHA-256 digest, Android Debug certificate. Updated parser accepts legacy and scheme-qualified labels, requires exactly one verified signer, full digest, consistent scheme digests. Raw badging/signature output preserved on failure. Eleven additional fixture checks authored. Same-run signing consistency does not imply production signing or cross-run update compatibility. Actual size reduction and split install acceptance pending. Main and existing release unchanged.

## Round 53 — actual Flutter split version-code correction

Downloaded diagnostic artifact 15286597297 from run 46202451781. Actual AAPT2 values for build 30: universal 30, armeabi-v7a 1030, arm64-v8a 2030, x86_64 4030. The old x86_64 slot 3 was incorrect. Updated to exact observed slot 4 and require each split's actual distinct code, not the universal code. Fixture covers observed mapping; subsequent CI qualification and installed split testing pending. Do not distribute these splits as upgrades until version-code strategy and persistent signing are qualified; a lower-code universal package cannot normally replace a higher-code split. Main and published beta unaffected.

## Round 55 — same-run split installation and upgrade candidate

Previous ABI workflow 46216794755 passed all archive and signature checks; measured universal 177530956 bytes, ARM32 54447487, ARM64 70431225, x86_64 76685974. New qualification adds exact same-run hash/provenance validation, native x86_64 API 35 emulator, genuine album creation on universal APK, in-place higher-code x86_64 split upgrade, read-only database integrity and exact album preservation, second album creation, explicit universal downgrade rejection without override, and isolated fresh split installation with a new album. Reuses the actual passing main Android interaction driver. The candidate is not a release; no ARM hardware, cross-run signing compatibility, or stable upgrade policy established. Main unchanged; new runtime checks pending.

## Round 59 — emulator command path correction

Run 46220492982 job 141213830393 compiled and qualified the APKs, booted the x86_64 emulator, but failed before installation because android-emulator-runner executed each script line in a separate shell. The `cd mobile` did not persist to the Python command. Use a single repository-root-relative command for the driver and every input/output path. No runtime checks relaxed. Split installation remains unverified until the corrected run passes.
