# Versioned Component Upload V3 Implementation Plan
> **For agentic workers:** Use executing-plans task-by-task.

**Goal:** Connect validated page components to private reusable candidates for newly admitted uploads, without altering old jobs.
**Architecture:** Version 3 observes each selected page before profile, requires one evidence-backed archetype per page, then requests a strict style/geometry proposal and compiles through the deterministic adapter. The existing workflow checkpoint mechanism validates every cached output again. The model cannot author permissions, source IDs, arbitrary SVG or review receipts.
**Tech Stack:** Existing JavaScript, Zod, node:test, PostgreSQL and native HTML renderer.
**Spec:** docs/architecture/REFERENCE_COMPONENT_CONTRACT_V3.md; approved reference-fidelity-workbench design and parent instruction to proceed.

## Global Constraints
- Only explicit new native upload conversations use version 3; ordinary default remains 2 and retry/old versions retain exact prompts.
- At most six explicitly selected image pages from one owned document in V3, rejected before model calls if exceeded; unselected text/native objects are excluded.
- Results private, visual review pending; image objects are placeholders, never original image copies.
- No additional real model calls before reporting bounded test budget.
- Unsupported geometry/content must fail explicitly, not disappear.

## Review Focus
- Forged or swapped page identity fails before adaptation.
- Cached outputs go through same source/role/geometry gates.
- Incomplete per-page profile, lost local text and unmapped decorations cannot masquerade as fidelity.
- Model-supplied permissions or SVG are rejected by strict schema.
- Old versions and old checkpoints are unchanged.

### Task 1: V3 stage contracts and source/profile correspondence
- [x] Add failing tests for per-page observation, profile coverage/counts and strict adaptation.
- [x] Implement component-upload-workflow.mjs with bounded source mapping and restricted model style proposal.
- [x] Run focused tests, review source immutability/permissions.

### Task 2: Workflow integration and admission
- [x] Add failing whole workflow fake-provider tests, old-version and cached retry tests.
- [x] Wire V3-only observe-components, profile context/gates, deterministic prototype adaptation, new admission.
- [x] Verify old prompts unchanged and unknown version rejected pre-call.

### Task 3: Acceptance
- [x] Independent security/compatibility review.
- [x] Real server upload pipeline with controlled provider; label not real-model visual acceptance.
- [x] Report exact model trial budget before any new remote request.
- [x] Only after review and regression, backup/build/deploy and verify served artifact hashes/UI.

## Verified outcome, 2026-11-17
- Cloud implementation through `7381a4c`; deployed aggregate `cc04c84` to existing CSADI-Linux port 4320, with source/dist/database/config backup and unchanged project data/model policy snapshots.
- Local focused regression: 76 passed. Controlled-provider real PostgreSQL upload and real Chrome tests passed; these do not establish real-model visual fidelity.
- Actual served hashes matched all five checked assets. Live entry showed trial default OFF, explicit page selection/cost disclosure, retained original three-page candidate, matrix and large preview with Escape close, zero page errors.
- Independent compatibility/security review passed, including old version paths and strict V3 profile format.
- Authorized real original-PDF page 15 round consumed three requests (observe/components/profile), zero fallback/retry, 241451 ms. Components produced 37 observations; profile failed because it repeated 25 optional coarse regions against the prior 24-item bound. No design-spec/adaptation, candidate or publication followed.
- `7381a4c` removes the redundant regions field from V3 profile contract only, sends its strict schema and preserves old versions. Offline reproduction/review passed; no additional real request has validated the changed prompt.
- Provider-reported tokens recovered: 29333 input + 6237 output = 35570 total. Currency cost unavailable; reported token counts are not a bill.
- Real-model full-flow success and source visual fidelity remain unverified. Original three-page candidate remains private and awaiting user visual judgment.

## Next gated verification (not executed)
- Preserve successful observe/components checkpoints; confirm fingerprints and caps before reusing them. Changed profile input must recompute, not reinterpret the rejected original response.
- Request a fresh bounded budget before profile/design-spec/adapt model calls. Stop at first failure, no implicit retries; no source image sharing or publication.
- Acceptance must jointly check complete source component coverage, honest unknown/missing features, editable content replacement, and original-page visual comparison. Structural success alone cannot pass this gate.
