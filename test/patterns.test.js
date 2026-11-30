import test from 'node:test'
import assert from 'node:assert/strict'
import {
  denySignature,
  expandPatterns,
  globToRegExp,
  normalizePatterns,
  normalizeRules,
  rulesFor,
} from '../src/patterns.js'

test('globToRegExp matches exact tool names only', () => {
  const matcher = globToRegExp('bash')
  assert.equal(matcher.test('bash'), true)
  assert.equal(matcher.test('bashful'), false)
  assert.equal(matcher.test('bash '), false)
})

test('globToRegExp treats * as any run and ? as one character', () => {
  assert.equal(globToRegExp('mnemon_*').test('mnemon_recall'), true)
  assert.equal(globToRegExp('mnemon_*').test('mnemon_'), true)
  assert.equal(globToRegExp('mnemon_*').test('others_mnemon_recall'), false)
  assert.equal(globToRegExp('tool_?').test('tool_a'), true)
  assert.equal(globToRegExp('tool_?').test('tool_ab'), false)
})

test('globToRegExp escapes regular-expression metacharacters', () => {
  assert.equal(globToRegExp('a.b').test('axb'), false)
  assert.equal(globToRegExp('a.b').test('a.b'), true)
  assert.equal(globToRegExp('a+b').test('aaab'), false)
  assert.equal(globToRegExp('a+b').test('a+b'), true)
})

test('normalizePatterns accepts arrays and separated strings', () => {
  assert.deepEqual(normalizePatterns([' mnemon_* ', '', 'todo_write']), ['mnemon_*', 'todo_write'])
  assert.deepEqual(normalizePatterns('bash, todo_write\nmnemon_*'), ['bash', 'todo_write', 'mnemon_*'])
  assert.deepEqual(normalizePatterns('bash,bash,bash'), ['bash'])
  assert.deepEqual(normalizePatterns(undefined), [])
})

test('normalizeRules drops empty presets', () => {
  assert.deepEqual(normalizeRules({ standard: ['bash'], skip: [], gone: undefined }), {
    standard: ['bash'],
  })
  assert.deepEqual(normalizeRules(null), {})
})

test('rulesFor adds the star baseline to every preset', () => {
  const rules = { standard: ['mnemon_*'], '*': ['present'] }
  assert.deepEqual(rulesFor(rules, 'standard'), ['present', 'mnemon_*'])
  assert.deepEqual(rulesFor(rules, 'minimal'), ['present'])
  assert.deepEqual(rulesFor(rules, undefined), [])
  assert.deepEqual(rulesFor(rules, null), [])
  assert.deepEqual(rulesFor({ standard: ['present'], '*': ['present'] }, 'standard'), ['present'])
})

test('expandPatterns matches, deduplicates, and sorts', () => {
  const names = ['mnemon_recall', 'mystery_tool', 'mnemon_remember', 'todo_write', 'mnemon_recall']
  assert.deepEqual(expandPatterns(['mnemon_*', 'todo_write'], names), [
    'mnemon_recall',
    'mnemon_remember',
    'todo_write',
  ])
  assert.deepEqual(expandPatterns([], names), [])
})

test('denySignature ignores order', () => {
  assert.equal(denySignature(['mnemon_recall', 'bash']), denySignature(['bash', 'mnemon_recall']))
  assert.notEqual(denySignature(['bash']), denySignature(['bash', 'todo_write']))
})
