/**
 * preflight.mjs — cold, honest gate run for UniHR.
 *
 * WHY THIS EXISTS
 * A warm .next/types + tsconfig.tsbuildinfo makes `npx tsc --noEmit` report
 * green on code that does not actually typecheck. That has already produced
 * four false "all gates pass" reports in this repo. This script always starts
 * cold, so the numbers it prints are the real ones.
 *
 * USAGE
 *   npm run preflight              # typecheck + lint + unit tests
 *   npm run preflight -- --full    # also drops and recreates .next/types and
 *                                  # regenerates route types (slowest, safest)
 *   npm run preflight -- --fast    # skip the cache wipe
 *   npm run preflight -- --strict  # exit non-zero when TEST_DATABASE_URL is
 *                                  # unset, i.e. a skipped suite counts as a
 *                                  # failure. Use in any "are we green?" run.
 *
 * EXIT CODE: 0 only when every selected step passed. With --strict, a suite
 * that did not run at all (no TEST_DATABASE_URL) also exits 1.
 *
 * OUTPUT: printed to the console AND written to preflight.log so the exact
 * transcript can be pasted into a bug report.
 */

import { spawnSync } from 'node:child_process'
import { rmSync, writeFileSync, appendFileSync, existsSync } from 'node:fs'
import process from 'node:process'
const platform = () => process.platform

const LOG = 'preflight.log'
const argv = process.argv.slice(2)
const FULL = argv.includes('--full')
const FAST = argv.includes('--fast')
const HAS_TEST_DB = !!process.env.TEST_DATABASE_URL
const STRICT = argv.includes('--strict')

writeFileSync(
  LOG,
  [
    'UniHR preflight',
    `when      : ${new Date().toISOString()}`,
    `platform  : ${platform()}`,
    `node      : ${process.version}`,
    `mode      : ${FAST ? 'fast (no cache wipe)' : FULL ? 'full (wipe + typegen)' : 'cold (wipe)'}`,
    `TEST_DATABASE_URL set: ${HAS_TEST_DB ? 'yes - integration suite will run' : 'no - integration suite skipped'}`,
    '',
  ].join('\n')
)

function log(line) {
  console.log(line)
  appendFileSync(LOG, line + '\n')
}

function run(label, command, args, extraEnv = {}) {
  log(`\n=== ${label} ===`)
  log(`$ ${command} ${args.join(' ')}`)
  const started = Date.now()
  const res = spawnSync(command, args, {
    stdio: 'inherit',
    shell: platform() === 'win32',
    env: {
      ...process.env,
      NODE_OPTIONS: process.env.NODE_OPTIONS || '--max-old-space-size=4096',
      ...extraEnv,
    },
  })
  const ms = Date.now() - started
  const ok = res.status === 0
  const crashed = typeof res.status === 'number' && res.status >= 128
  if (crashed) {
    log('')
    log(`!! ${label} CRASHED (exit ${res.status}, signal ${res.signal || 'n/a'}) - this is NOT a type error.`)
    log('!! Almost always out of memory, or the heap is set larger than the machine has RAM.')
    log('!! Close Docker Desktop / VS Code / browsers first, then re-run with a heap that fits, e.g.:')
    log('!!   $env:NODE_OPTIONS="--max-old-space-size=4096"; npm run preflight')
    log(`--- ${label}: CRASH (exit ${res.status}, ${(ms / 1000).toFixed(1)}s)`)
    return { label, ok: false, status: res.status, ms, crashed: true }
  }
  log(`--- ${label}: ${ok ? 'PASS' : 'FAIL'} (exit ${res.status}, ${(ms / 1000).toFixed(1)}s)`)
  return { label, ok, status: res.status, ms, crashed: false }
}

// ---------------------------------------------------------------- cache wipe
if (!FAST) {
  log('\n=== cache wipe ===')
  for (const target of ['.next/types', '.next/dev/types', 'tsconfig.tsbuildinfo', 'tsbuildinfo']) {
    if (existsSync(target)) {
      try {
        rmSync(target, { recursive: true, force: true })
        log(`removed ${target}`)
      } catch (e) {
        log(`WARN: could not remove ${target}: ${e.message}`)
      }
    } else {
      log(`${target} already absent`)
    }
  }
}

const results = []

// --------------------------------------------------------------- route types
if (FULL || !FAST) {
  results.push(run('route types', 'npx', ['next', 'typegen']))
}

// ------------------------------------------------------------------- gates
results.push(run('typecheck', 'npx', ['tsc', '--noEmit']))
results.push(run('lint', 'npx', ['eslint', '.']))
// --maxWorkers=4 is deliberate. Vitest spawns one worker per CPU core by default,
// and on a many-core machine that starves the module loader: files then hit
// testTimeout while merely importing, which reads as a test failure but is not one.
results.push(run('unit tests', 'npx', ['vitest', 'run', '--exclude', 'tests/integration/**', '--maxWorkers=4']))

if (HAS_TEST_DB) {
  results.push(
    run('integration tests', 'npx', ['vitest', 'run', 'tests/integration'], {
      DATABASE_URL: process.env.TEST_DATABASE_URL,
    })
  )
} else {
  // A skipped suite is not a passing suite. This block is deliberately loud and
  // is repeated in the summary, so a DB-less run can never be read as
  // "everything passed" - that misreading has already happened in this repo.
  log('')
  log('==================================================================')
  log('!!!  INTEGRATION TESTS NOT RUN')
  log('!!!  TEST_DATABASE_URL is not set -> 0 integration tests executed.')
  log('!!!  This run says nothing about them. Set it and re-run:')
  log('!!!    $env:TEST_DATABASE_URL="<test-db-url>"; npm run preflight')
  log('==================================================================')
}

// ------------------------------------------------------------------ summary
log('\n================ PREFLIGHT SUMMARY ================')
for (const r of results) {
  log(`${r.ok ? 'PASS' : r.crashed ? 'CRASH' : 'FAIL'}  ${r.label.padEnd(20)} exit=${r.status}  ${(r.ms / 1000).toFixed(1)}s`)
}
const failed = results.filter((r) => !r.ok)
const skipped = HAS_TEST_DB
  ? []
  : ['integration tests     TEST_DATABASE_URL not set -> 0 of them ran']
for (const s of skipped) log(`SKIP  ${s}`)
log('==================================================')
if (failed.length > 0) {
  log(`${failed.length} GATE(S) FAILED: ${failed.map((f) => f.label).join(', ')}`)
} else if (skipped.length > 0) {
  log('ALL SELECTED GATES PASSED - BUT THIS RUN IS INCOMPLETE')
  log(`SKIPPED: ${skipped.length} suite(s) never executed (see above).`)
  log(STRICT ? 'STRICT: a skipped suite is treated as a failure.' : 'Re-run with --strict in any gate that must prove full coverage.')
} else {
  log('ALL GATES PASSED (nothing skipped)')
}
log(`full transcript: ${LOG}`)

process.exit(failed.length > 0 || (STRICT && skipped.length > 0) ? 1 : 0)
