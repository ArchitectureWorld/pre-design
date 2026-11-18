# Component derived spec Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement task-by-task.

**Goal:** Remove redundant model Design Spec copying for newly versioned image-component references.
**Architecture:** Pure validated derivation in V14, original compiler/resource library, preserve native inheritance and legacy model path.
**Tech Stack:** Node ESM, Zod, existing workflow/checkpoints and PostgreSQL/Chrome tests.
**Spec:** docs/superpowers/specs/2026-11-18-component-derived-spec-design.md

## Global Constraints
- No model calls in this implementation/QA; no candidate churn or old task upgrade.
- Profile/source data unchanged; derived graph clearly labeled, no sharing rights inferred.

## Review Focus
- Unknown marker: reject before cache/model (Task 2).
- Source graph present: never replace it (Tasks 1/2).
- Changed/forged Profile evidence: formal validator rejects (Task 1).
- Existing checkpoint replay: existing stage inputs unchanged (Task 2).
- New admission/retry compatibility and complete resource bind/export: test explicitly (Task 2).

### Task 1: Pure derived declaration
- [ ] Write failing tests for independent page graph, exact Profile, formal validation, no native graph eligibility, no invented styles.
- [ ] Implement component-derived-spec.mjs deriveComponentDesignSpec({profile,scope,fidelity,context}) and eligibility helper.
- [ ] Run tests and commit.

### Task 2: Versioned workflow integration
- [ ] Failing integration tests: four requests vs legacy five, unchanged cache reuse, marker validation and native graph branch.
- [ ] Wire version admission/retention, local-stage derivation and explicit source limitations; adjust estimated stage text only.
- [ ] Run focused/full tests, independent review, real PG/Chrome controlled upload-binding-export QA.
- [ ] Back up and deploy only after review, verify actual served assets and fixed entrance.
