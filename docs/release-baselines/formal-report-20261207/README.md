# Formal audience-facing copy · 2026-12-07

Approved release overlay for the 4320 pre-design writer and publication checks. The writer distinguishes outcomes from production instructions, asks for one substantive page claim plus complete supporting prose, allows concise labels in diagrams/tables, and preserves material conditions/uncertainty. The text gate rejects explicit production-only labels/directives; it does not pretend to judge meaning by bullet count or replace semantic review. Existing internal note projection stays separate.

Apply only to runtime sources matching SHA-256 guards in `formal-report-patch.mjs`. The exported patch functions take a UTF-8 source string and return the changed string. Stage first, run syntax and stock tests, verify service idle before installing, preserve a rollback copy, and check the actual endpoint after restart. Do not apply to a checkout until effective runtime baseline and remote sources have been reconciled.

- Deployed writer SHA-256: `f9c5fe570f137973539b93eed1eeaddbf4f86d9bda76cdb659192e6d1ab1a27b`
- Deployed public-copy validator SHA-256: `b725eccc40f60be02d27c9ed569f5e4ba61e3afb80b7111a73e4bca87726aab6`
- 14 focused checks passed (including false positives, bounded claims and note projection); 43 stock staged tests passed. The service returned HTTP 200 after installation.
- A single official page-revision sample was submitted on the supported app path after installation. Inspect the actual written page, existing source references and notes before counting it as accepted. No live project content, credentials or test workflows are included here.
