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
- [ ] Add failing whole workflow fake-provider tests, old-version and cached retry tests.
- [x] Wire V3-only observe-components, profile context/gates, deterministic prototype adaptation, new admission.
- [x] Verify old prompts unchanged and unknown version rejected pre-call.

### Task 3: Acceptance
- [ ] Independent security/compatibility review.
- [ ] Real server upload pipeline with controlled provider; label not real-model visual acceptance.
- [ ] Report exact model trial budget before any new remote request.
- [ ] Only after review and regression, backup/build/deploy and verify served artifact hashes/UI.
