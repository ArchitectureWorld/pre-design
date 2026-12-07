#!/usr/bin/env bash
# Targeted integration checks for a disposable GitHub-hosted runner only.
# Model calls in these tests are controlled fixtures, never production credentials.
set -euo pipefail

if [[ "${GITHUB_ACTIONS:-}" != true || "${CI:-}" != true ]]; then
  printf '%s\n' 'This script is restricted to the isolated GitHub Actions workflow.' >&2
  exit 1
fi
if [[ "${PRE_LAYOUT_BROWSER_TESTS:-}" != 1 || "${PRE_LAYOUT_TEST_NO_SANDBOX:-}" != 1 ]]; then
  printf '%s\n' 'The isolated runner must explicitly enable real browser tests and its CI-only sandbox policy.' >&2
  exit 1
fi
: "${GITHUB_WORKSPACE:?GitHub workspace is required}"
: "${RUNNER_TEMP:?GitHub runner temporary directory is required}"
: "${PRE_DOSSIER_TEST_DATABASE:?Disposable PostgreSQL test configuration is required}"

cd "$GITHUB_WORKSPACE"
artifacts_dir="$RUNNER_TEMP/outcome-report-design"
export PRE_LAYOUT_SCREENSHOTS="$GITHUB_WORKSPACE/work/native-editorial-browser"
mkdir -p "$artifacts_dir" "$PRE_LAYOUT_SCREENSHOTS"
if [[ -e "$PRE_LAYOUT_SCREENSHOTS/receipt.json" ]]; then
  printf '%s\n' 'A pre-existing browser receipt cannot be reused as evidence for this run.' >&2
  exit 1
fi

cat > "$artifacts_dir/verification-scope.md" <<'SCOPE'
# Verification scope

The tests use controlled model responses and deterministic source fixtures.
The database tests use the isolated PostgreSQL 17 service; the browser test uses
the Chromium revision installed by the locked application Playwright package.
No production model, service, credential or deployment is part of these checks.

This note is a scope declaration, not a pass receipt. Use the job result and TAP
logs to assess completion. The browser test writes its own screenshots and
receipt only after the corresponding real-browser assertions have succeeded.
SCOPE
git rev-parse HEAD > "$artifacts_dir/source-commit.txt"
node --version > "$artifacts_dir/node-version.txt"

# Resolve the installed app browser explicitly; do not silently test runner Chrome.
export PREPLANNING_BROWSER_EXECUTABLE
PREPLANNING_BROWSER_EXECUTABLE="$(node --input-type=module <<'NODE'
import assert from 'node:assert/strict'
import {accessSync,constants,readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
const require=createRequire(`${process.cwd()}/web/app/package.json`)
const lock=JSON.parse(readFileSync('web/app/package-lock.json','utf8'))
const installed=require('playwright-core/package.json').version
assert.equal(installed,lock.packages['node_modules/playwright-core'].version,'Playwright must match the app lock')
const executable=require('playwright-core').chromium.executablePath()
accessSync(executable,constants.X_OK)
process.stdout.write(executable)
NODE
)"

command -v pdftotext > "$artifacts_dir/pdf-tools.txt"
command -v pdftoppm >> "$artifacts_dir/pdf-tools.txt"
fc-match -f '%{family}\n' 'Noto Sans CJK SC' | tee "$artifacts_dir/cjk-font.txt"
font_family="$(< "$artifacts_dir/cjk-font.txt")"
if [[ "$font_family" != *'Noto Sans CJK'* ]]; then
  printf '%s\n' 'The real-browser fixture requires the installed Noto CJK font.' >&2
  exit 1
fi

# Validate the exact disposable service before any test can create schemas.
node --input-type=module <<'NODE' 2>&1 | tee "$artifacts_dir/postgres-preflight.log"
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
const require=createRequire(`${process.cwd()}/web/app/package.json`)
const {Pool}=require('pg')
const config=JSON.parse(process.env.PRE_DOSSIER_TEST_DATABASE)
assert.deepEqual(config,{
  host:'127.0.0.1',port:5432,database:'pre_design_outcome',
  user:'pre_design_ci',password:'pre_design_test_only',
},'Only this workflow\'s disposable service is permitted')
const pool=new Pool({...config,connectionTimeoutMillis:10000})
try{
  const {rows:[row]}=await pool.query("SELECT current_database() AS database, current_user AS user, current_setting('server_version_num')::int AS version")
  assert.equal(row.database,config.database)
  assert.equal(row.user,config.user)
  assert(row.version>=170000&&row.version<180000,'PostgreSQL 17 is required')
  console.log(JSON.stringify({engine:'postgresql',...row}))
}finally{await pool.end()}
NODE

run_suite() {
  local suite="$1"
  shift
  node --test --test-concurrency=1 --test-reporter=tap "$@" 2>&1 | tee "$artifacts_dir/$suite.tap"
  # A green process with a disabled PostgreSQL/browser test is incomplete evidence.
  node --input-type=module - "$artifacts_dir/$suite.tap" <<'NODE'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const tap=readFileSync(process.argv[2],'utf8')
const total=tap.match(/^# tests (\d+)$/m)
const skipped=tap.match(/^# skipped (\d+)$/m)
assert(total&&Number(total[1])>0,'Expected executed test cases')
assert(skipped&&Number(skipped[1])===0,'Required targeted tests must not be skipped')
NODE
}

# All new pure-function and cross-layer contracts, including real render consumers.
run_suite outcome-contracts \
  web/app/tests/outcome-page-quality.test.mjs \
  web/app/tests/page-intent-layout.test.mjs \
  web/app/tests/reference-expression-workflow.test.mjs \
  web/app/tests/report-research-refs.test.mjs \
  web/app/tests/workflow-outcome-writing.test.mjs \
  web/app/tests/referenced-proposal-inheritance.test.mjs \
  web/app/tests/workflow-qualitative-visuals.test.mjs \
  web/app/tests/presentation-deck-visual-coverage.test.mjs \
  web/app/tests/workflow-research-continuation.test.mjs \
  web/app/tests/workflow-partial-delivery.test.mjs \
  web/app/tests/native-handoff-continuation.test.mjs \
  web/app/tests/workflow-reference-layout-integration.test.mjs \
  web/app/tests/parallel-evidence-readiness.test.mjs \
  web/app/tests/archived-copy-only-envelope.test.mjs \
  web/app/tests/binary-raster-index.test.mjs \
  web/app/tests/copy-only-quantities.test.mjs \
  web/app/tests/copy-only-revision.test.mjs \
  web/app/tests/formal-decision-pair.test.mjs \
  web/app/tests/formal-decision-preview.test.mjs \
  web/app/tests/preview-compact-editorial.test.mjs \
  web/app/tests/recovered-copy-preview.test.mjs \
  web/app/tests/scoped-writing-continuation.test.mjs \
  web/app/tests/source-only-editorial-archive.test.mjs \
  web/app/tests/source-only-photo-match.test.mjs \
  web/app/tests/strict-copy-preview.test.mjs

# Real transactions, reviewed hand-offs, and frozen upstream dependency versions.
run_suite postgres-integration \
  web/app/tests/dossier-store.test.mjs \
  web/app/tests/professional-result-dependencies.test.mjs \
  web/app/tests/workflow-outcome-store.test.mjs \
  web/app/tests/section-agent-store.test.mjs \
  web/app/tests/section-research-continuation.test.mjs \
  web/app/tests/section-recovery-source.test.mjs \
  web/app/tests/section-deadline-continuation.test.mjs \
  web/app/tests/workflow-partial-api.test.mjs \
  web/app/tests/section-agent-writing.test.mjs \
  web/app/tests/section-agent-collaboration.test.mjs

# Real Chromium assertions emit the screenshots and receipt; no synthetic receipt.
run_suite native-editorial-browser \
  web/app/tests/native-editorial-workflow.test.mjs \
  web/app/tests/qualitative-stage-browser.test.mjs
for filename in native-editorial.html prose-image.png parallel-list.png receipt.json qualitative-stage.html qualitative-table.png stage-cover.png qualitative-stage-receipt.json; do
  if [[ ! -s "$PRE_LAYOUT_SCREENSHOTS/$filename" ]]; then
    printf 'Missing browser-test output: %s\n' "$filename" >&2
    exit 1
  fi
done

# Adjacent legacy contracts: archived schema versions, capacity, text and references.
# Keep this list explicit instead of running every app test or contacting providers.
run_suite adjacent-regressions \
  web/app/tests/body-editorial-presentation.test.mjs \
  web/app/tests/clean-scenario-acceptance.test.mjs \
  web/app/tests/component-slot-contract.test.mjs \
  web/app/tests/layout-library-assets.test.mjs \
  web/app/tests/layout-library-composition.test.mjs \
  web/app/tests/layout-reference-profile.test.mjs \
  web/app/tests/native-design-compiler.test.mjs \
  web/app/tests/native-text-blocks.test.mjs \
  web/app/tests/reference-deck-designer.test.mjs \
  web/app/tests/reference-image-batches.test.mjs \
  web/app/tests/reference-page-layouts.test.mjs \
  web/app/tests/section-agent-contract.test.mjs \
  web/app/tests/workflow-contract.test.mjs \
  web/app/tests/workflow-section-pages.test.mjs
