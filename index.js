/**
 * Host half of Tool Gate: applies one preset→patterns table to every live agent.
 *
 * A restriction has to be installed on the agent's own context, so this plugin
 * never edits a preset's composition. For each live agent it resolves the
 * preset id, expands the configured patterns against the tools that agent
 * could be restricted out of, and calls `agent.ctx.tools.restrict({ deny })`.
 * The restriction masks both profile-global tools and the preset's own
 * (ancestor) tools, and lifts with its disposer when the rules change or the
 * plugin unloads.
 *
 * @example
 * rules: { standard: ['mnemon_*', 'todo_write'], '*': ['present'] }
 */
import Schema from '@deepseek-ai/schemastery'
import { denySignature, expandPatterns, normalizeRules, rulesFor } from './src/patterns.js'

export const name = 'tool-gate'

export const inject = ['tools', 'agents']

export const Config = Schema.object({
  rules: Schema.dict(Schema.array(Schema.string()))
    .default({})
    // Only volatile fields reach the settings panel: `volatileForm()` drops a
    // field that needs a remount, and `describe()` then removes the whole entry
    // without a word. This call also lets a saved table reach running agents
    // without a host restart.
    .volatile()
    .description(
      '预设 id → 该预设禁止继承的工具名或通配符。`*` 是未单独列出的预设的兜底规则。' +
        '通配符支持 `*`（任意字符）和 `?`（单个字符），普通名称按精确匹配；例如 ' +
        '{"standard": ["mnemon_*", "todo_write"], "*": ["present"]}。',
    ),
})

export function apply(ctx, config) {
  /** @type {Map<string, {preset: string, names: string[], signature: string, disposer: () => void}>} */
  const states = new Map()
  let disposed = false
  let scheduled = false

  const log = {
    info: (message) => ctx.logger?.info?.(`[tool-gate] ${message}`),
    warn: (message) => ctx.logger?.warn?.(`[tool-gate] ${message}`),
    error: (message) => ctx.logger?.error?.(`[tool-gate] ${message}`),
  }

  /** Read the current volatile table; the wrapper is updated in place on save. */
  function readRules() {
    const value = config.rules
    const raw = value !== null && typeof value === 'object' && typeof value.get === 'function' ? value.get() : value
    return normalizeRules(raw)
  }

  /** Lift this agent's restriction and forget it. */
  function release(agentId) {
    const state = states.get(agentId)
    if (state === undefined) return
    states.delete(agentId)
    try {
      state.disposer()
    } catch (error) {
      log.warn(`lifting the restriction for agent "${agentId}" failed: ${String(error)}`)
    }
  }

  /**
   * Every tool name this agent could be restricted out of.
   *
   * `view().restrictableNames` is the inherited surface before restrictions and
   * excludes tools registered into the agent's own layer, which `restrict()`
   * rejects. The visible-schemas fallback unions what we previously denied, so
   * changing a rule can still re-deny a tool the old rule hid.
   */
  function restrictableNames(agent) {
    try {
      const view = ctx.tools.view(agent)
      if (view?.restrictableNames instanceof Set) return [...view.restrictableNames]
    } catch {
      // Older runtime without the internal view: fall through to the public read.
    }
    const visible = ctx.tools.schemas(agent).map((schema) => schema.name)
    return [...new Set([...visible, ...(states.get(agent.id)?.names ?? [])])]
  }

  /** Recompute and, when the target deny set changed, replace the agent's restriction. */
  function sync(agent) {
    if (disposed || agent === null || typeof agent !== 'object' || agent.ctx === undefined) return
    const previous = states.get(agent.id)
    const preset = ctx.get('agentPresets')?.composedPreset?.(agent.ctx)

    // No resolved preset means there is no preset to take tools away from. The
    // binding can also land after creation; `tools/change` calls us again then.
    if (preset === undefined) {
      release(agent.id)
      return
    }

    const patterns = rulesFor(readRules(), preset)
    const names =
      patterns.length === 0
        ? []
        : expandPatterns(patterns, restrictableNames(agent)).filter((tool) => tool !== 'run_code')

    if (names.length === 0) {
      release(agent.id)
      if (patterns.length > 0) {
        log.warn(`preset "${preset}": patterns ${JSON.stringify(patterns)} matched no tool`)
      }
      return
    }

    const signature = denySignature(names)
    if (previous !== undefined && previous.preset === preset && previous.signature === signature) return

    release(agent.id)
    const disposer = agent.ctx.tools.restrict({ deny: names })
    states.set(agent.id, { preset, names, signature, disposer })
    log.info(`preset "${preset}" denies ${names.length} tool(s): ${names.join(', ')}`)
  }

  /** Sync every live agent; one broken agent must not stop the others. */
  function syncAll() {
    for (const agent of ctx.agents.list()) {
      try {
        sync(agent)
      } catch (error) {
        log.warn(`agent "${agent?.id ?? '?'}": ${String(error)}`)
      }
    }
  }

  /** Coalesce bursts of tool changes into one pass. */
  function schedule() {
    if (scheduled || disposed) return
    scheduled = true
    queueMicrotask(() => {
      scheduled = false
      if (!disposed) syncAll()
    })
  }

  // `agent/created` is a serial await before creation resolves, so this listener
  // must never throw: a rejection would fail the whole agent creation.
  ctx.on('agent/created', (payload) => {
    try {
      sync(payload?.agent)
    } catch (error) {
      log.warn(`agent creation listener: ${String(error)}`)
    }
  })

  ctx.on('agent/disposed', (payload) => {
    try {
      release(payload?.agent?.id)
    } catch (error) {
      log.warn(`agent disposal listener: ${String(error)}`)
    }
  })

  // A preset mounts its tools (and recomposes) through this event, and a saved
  // table is re-read through the loader's volatile-update notification.
  ctx.on('tools/change', schedule)
  ctx.on('loader/volatile-update', schedule)

  syncAll()

  ctx.effect(() => () => {
    disposed = true
    for (const agentId of [...states.keys()]) release(agentId)
  })
}
