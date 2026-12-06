# One-page writing continuation · 2026-12-07

For the existing authenticated one-page writing workflow, a directly preceding completed edit is a task-local instruction, not a new project fact. Only the same current draft, same section and same item with verified task receipt, snapshot, input fingerprint, and exact text can carry that instruction. Every real material, interaction, and already adopted instruction stays in the original fingerprint, and unrelated changes continue to block normal approval. Not used for whole report, assumption, image, or research workflows. A different or unverifiable revision requires ordinary reconciliation.

Patch exact runtime dossier store identified by `store-integration.mjs`, and place `scoped-writing-continuation.mjs` beside it. Stage, rerun relevant checks, require an idle runtime, keep a reversible backup, and verify service health. No live project data or CI workflow change.

- Core unit tests 13/13.
- Stock isolated dossier checks 69 passed, 2 skipped.
- Runtime read-only preflight accepted only the exact eligible page and denied a neighboring page; retained the full original material inventory.
- Deployed store hash `a7791878c81ab911c20729144e0453cdf13db953c24abcdff18452b848f6a360`. The first scoped official rerun accepted and froze the prior task receipt. Output quality is a separate review.
