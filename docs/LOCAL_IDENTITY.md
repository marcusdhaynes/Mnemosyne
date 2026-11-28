# Local facial identity suggestions

Version 0.2.6 implements an opt-in, local Android/iOS model adapter and review workflow. This is not an authentication feature. No recognition model is bundled and no weights are downloaded automatically. The user must select a trusted, appropriately licensed TFLite model. Model input contract: one float32 RGB tensor [1,112,112,3], channel values (pixel-127.5)/127.5, output [1,128], [1,192] or [1,512] float32. Model-specific preprocessing and thresholds must be validated before distribution. The model parser is native code; use trusted sources only.

1. Open People Collections and Detect faces.
2. Name at least one detected face for each known person.
3. Generate identity index and select the model. Existing embeddings for the same model digest are reused; other models never mix.
4. Review identity suggestions and confirm or reject matches. Confirmed labels are never assigned silently. Rejections persist, and correcting an assignment rejects its previous identity.
5. Erase biometric embeddings to delete stored vectors and rejection history from the active catalog while preserving photos and confirmed labels. This is not a forensic erasure guarantee; backups and filesystem copies are outside this operation.

Current initial heuristic: normalized cosine >= 0.82, with a margin of >= 0.08 over the next best person. Scores are not calibrated probabilities. No same-photo reference matching. Face crops from 320px previews require at least 48px on each edge; pose, occlusion, alignment and low resolution can reduce accuracy. Matching is paginated but scans confirmed references; large-scale benchmarks and vector indexing remain necessary. No unknown-person clustering or desktop inference yet. No photo, vector or identity data is uploaded to Supabase.

Release gate: qualify redistribution rights and provenance for a bundled model; validate real native inference, calibration, false-match/false-nonmatch rates across representative conditions, correction behavior, and platform builds. No model or native test execution is claimed here.
