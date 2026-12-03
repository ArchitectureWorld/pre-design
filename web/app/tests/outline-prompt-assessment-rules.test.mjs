import test from 'node:test'
import assert from 'node:assert/strict'
import {outlinePrompt} from '../src/outline-contract.mjs'
import {assessmentSchema} from '../src/outline-assessment.mjs'

test('the prompt labels a chapter with no deliverable as blocked', () => {
  assert.match(outlinePrompt({history: []}), /canDo 为空时，assessment\.level="blocked"/u)
})

test('the prompt limits representative references without discarding evidence', () => {
  const prompt = outlinePrompt({history: []})
  const [, capText] = prompt.match(/assessment\.evidenceIndexes 每章最多(\d+)项/u) ?? []
  const cap = Number(capText)
  assert.ok(Number.isInteger(cap) && cap > 0)
  const ids = n => Array.from({length: n}, (_, i) => i)
  assert.equal(assessmentSchema.safeParse({level: 'inventory', evidenceIndexes: ids(cap)}).success, true)
  assert.equal(assessmentSchema.safeParse({level: 'inventory', evidenceIndexes: ids(cap + 1)}).success, false)
  assert.match(prompt, /完整资料依据仍保留在本章 basis 与全局 evidence/u)
})
