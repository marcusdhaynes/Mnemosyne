# Round 44: Android architecture-specific candidate qualification

Base revision: 87b4295d5ecc7a697bd35a9f82394f46fa95bac8. The existing universal APK remains the official qualification input. This independent candidate workflow builds the universal baseline and three ABI-specific APKs from the same revision, verifies archive integrity, exact native architecture, required Flutter/application libraries, application identity, version and cryptographic signing certificate, and requires each candidate to be smaller than the universal baseline. It records exact byte counts, SHA-256 digests and relative savings. No original media or feature is removed.

The candidate artifacts are deliberately excluded from the existing beta release asset pattern. Actual CI results, installed interaction, physical hardware compatibility and publication are pending. No strict audit requirement is newly closed. The existing main verification and rollback checkpoints are unchanged.

Synthetic fixtures cover one universal and three split archives plus wrong ABI, missing library and duplicate entries. Real package builds and signatures are checked in CI.
