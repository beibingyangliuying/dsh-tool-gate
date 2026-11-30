import test from 'node:test'
import assert from 'node:assert/strict'
import { apply } from '../index.js'

/**
 * Minimal host stand-in: records restrictions and lets a test fire events.
 *
 * @param names - every tool name the fake agent inherits.
 * @param preset - preset id the fake preset registry reports.
 * @returns the fake context plus inspection helpers.
 */
function makeHost(names, preset) {
  const listeners = new Map()
  const restrictions = []
  const disposers = []
  const agents = []
  const agent = {
    id: 'agent-1',
    ctx: {
      tools: {
        restrict(filter) {
          restrictions.push(filter)
          const disposer = () => disposers.push(filter)
          return disposer
        },
      },
    },
  }
  agents.push(agent)
  const ctx = {
    logger: { info() {}, warn() {}, error() {} },
    tools: {
      view: () => ({ restrictableNames: new Set(names) }),
      schemas: () => [],
    },
    agents: { list: () => agents },
    get: (name) => (name === 'agentPresets' ? { composedPreset: () => preset } : undefined),
    on(event, handler) {
      const bucket = listeners.get(event) ?? []
      bucket.push(handler)
      listeners.set(event, bucket)
    },
    effect(fn) {
      disposers.push(fn())
    },
  }
  const fire = async (event, payload) => {
    for (const handler of listeners.get(event) ?? []) handler(payload)
    // schedule() coalesces through one microtask.
    await new Promise((resolve) => setImmediate(resolve))
  }
  return { ctx, agent, agents, restrictions, disposers, fire }
}

test('apply denies the expanded pattern set for a preset', () => {
  const host = makeHost(['mnemon_recall', 'mnemon_remember', 'bash', 'run_code'], 'standard')
  apply(host.ctx, { rules: { standard: ['mnemon_*'], '*': ['bash'] } })
  assert.deepEqual(host.restrictions, [{ deny: ['bash', 'mnemon_recall', 'mnemon_remember'] }])
})

test('apply filters run_code and ignores patterns that match nothing', () => {
  const host = makeHost(['bash', 'run_code'], 'standard')
  apply(host.ctx, { rules: { standard: ['run_code', 'nope_*'] } })
  assert.deepEqual(host.restrictions, [])
})

test('apply falls back to the star rule for a preset without its own row', () => {
  const host = makeHost(['bash', 'todo_write'], 'minimal')
  apply(host.ctx, { rules: { standard: ['bash'], '*': ['todo_write'] } })
  assert.deepEqual(host.restrictions, [{ deny: ['todo_write'] }])
})

test('a volatile save replaces the previous restriction', async () => {
  const host = makeHost(['bash', 'todo_write'], 'standard')
  const config = { rules: { standard: ['bash'] } }
  apply(host.ctx, config)
  assert.deepEqual(host.restrictions, [{ deny: ['bash'] }])

  config.rules = { standard: ['todo_write'] }
  await host.fire('loader/volatile-update', ['rules'])
  assert.deepEqual(host.restrictions, [{ deny: ['bash'] }, { deny: ['todo_write'] }])
})

test('reducing a rule lifts the restriction when nothing is left to deny', async () => {
  const host = makeHost(['bash'], 'standard')
  const config = { rules: { standard: ['bash'] } }
  apply(host.ctx, config)
  assert.deepEqual(host.restrictions, [{ deny: ['bash'] }])

  config.rules = { standard: [] }
  await host.fire('loader/volatile-update', ['rules'])
  assert.deepEqual(host.disposers.filter((entry) => typeof entry === 'object'), [{ deny: ['bash'] }])
})

test('agent disposal lifts the restriction', async () => {
  const host = makeHost(['bash'], 'standard')
  apply(host.ctx, { rules: { standard: ['bash'] } })
  await host.fire('agent/disposed', { agent: host.agent })
  assert.deepEqual(host.disposers.filter((entry) => typeof entry === 'object'), [{ deny: ['bash'] }])
})

test('the plugin effect lifts every restriction it installed', () => {
  const host = makeHost(['bash'], 'standard')
  apply(host.ctx, { rules: { standard: ['bash'] } })
  // The effect callback is the last registered disposer.
  const unload = host.disposers.at(-1)
  unload()
  assert.deepEqual(host.disposers, [unload, { deny: ['bash'] }])
})
