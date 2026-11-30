// Client half of Tool Gate: the preset → denied-tools table inside Settings.
//
// The page edits exactly one volatile host field, `rules`, through
// `ctx.remote.settings`. It finds its namespace by the entry id first and by
// the `rules` field second, so a renamed row degrades the page instead of
// breaking it. Preset ids come from `ctx.remote.agentPresets.list()`; any rule
// key that list does not know is still shown, so a rule for a currently broken
// preset can be edited rather than silently dropped.
//
// The factory is side-effect free, React comes from the browser module table,
// and the only state is component state: nothing here needs disposing.
window.__ModuleLoader__.load({
  id: '@beibingyangliuying/dsh-tool-gate',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    /** Fallback preset key understood by the host. */
    const FALLBACK = '*'

    const muted = { margin: '0 0 6px', lineHeight: 1.6, opacity: 0.8 }
    const card = {
      border: '1px solid currentColor',
      borderRadius: 10,
      padding: '12px 14px',
      marginBottom: 10,
      opacity: 0.95,
    }
    const label = { display: 'flex', alignItems: 'baseline', gap: 8, fontWeight: 600, marginBottom: 6 }
    const id = { fontSize: '0.85em', fontWeight: 400, opacity: 0.6 }
    const textarea = {
      display: 'block',
      width: '100%',
      boxSizing: 'border-box',
      minHeight: 58,
      padding: '7px 10px',
      font: 'inherit',
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
      fontSize: '0.92em',
      lineHeight: 1.5,
      color: 'inherit',
      background: 'transparent',
      border: '1px solid currentColor',
      borderRadius: 6,
      resize: 'vertical',
      opacity: 0.95,
    }
    const note = { margin: '6px 0 0', fontSize: '0.85em', lineHeight: 1.5, opacity: 0.65 }
    const bar = {
      display: 'flex',
      alignItems: 'center',
      gap: 12,
      borderTop: '1px solid currentColor',
      paddingTop: 14,
      marginTop: 4,
      opacity: 0.95,
    }
    const button = {
      padding: '7px 20px',
      font: 'inherit',
      color: 'inherit',
      background: 'transparent',
      border: '1px solid currentColor',
      borderRadius: 6,
      cursor: 'pointer',
      opacity: 0.9,
    }
    const disabled = { ...button, cursor: 'default', opacity: 0.45 }
    const status = { fontSize: '0.9em', opacity: 0.75 }

    // The component outlives apply, so the context it calls through is held at
    // factory level; closing over apply's parameter would only fail at runtime.
    let pluginCtx

    /** Normalize every describe()/update() answer into a namespace list. */
    function readNamespaces(view) {
      if (Array.isArray(view)) return view
      if (view === null || typeof view !== 'object') return []
      if (Array.isArray(view.namespaces)) return view.namespaces
      if (Array.isArray(view.settings)) return view.settings
      if (Array.isArray(view.forms)) return view.forms
      if (typeof view.ns === 'string' && 'value' in view) return [view]
      return []
    }

    /** The namespace this page edits: the entry id first, the `rules` field second. */
    function findTarget(view) {
      const namespaces = readNamespaces(view)
      return (
        namespaces.find((candidate) => candidate?.ns === 'tool-gate') ??
        namespaces.find(
          (candidate) =>
            candidate?.value !== null &&
            typeof candidate?.value === 'object' &&
            Object.prototype.hasOwnProperty.call(candidate.value, 'rules'),
        )
      )
    }

    function messageOf(error) {
      return error instanceof Error ? error.message : String(error)
    }

    function splitPatterns(text) {
      return String(text)
        .split(/[\n,]/)
        .map((part) => part.trim())
        .filter((part) => part !== '')
    }

    function formatPatterns(value) {
      return Array.isArray(value) ? value.join('\n') : ''
    }

    /** One row per preset, the fallback first, then any rule key the roster lacks. */
    function buildRows(presets, configuredKeys) {
      const rows = [{ id: FALLBACK, name: '所有预设（兜底）', note: '兜底规则叠加到每个预设；预设自己的条目在其上继续追加。' }]
      const seen = new Set([FALLBACK])
      for (const preset of presets) {
        const presetId = preset?.id
        if (typeof presetId !== 'string' || seen.has(presetId)) continue
        seen.add(presetId)
        rows.push({
          id: presetId,
          name: typeof preset?.name === 'string' && preset.name !== presetId ? preset.name : presetId,
          note: preset?.broken !== undefined ? '该预设当前未能正常挂载。' : undefined,
        })
      }
      for (const key of configuredKeys) {
        if (typeof key !== 'string' || seen.has(key)) continue
        seen.add(key)
        rows.push({ id: key, name: key, note: '规则里存在，但当前预设列表没有返回它。' })
      }
      return rows
    }

    function ToolGateSection() {
      const [state, setState] = React.useState({ status: 'loading' })
      const [draft, setDraft] = React.useState({})

      const load = React.useCallback(async () => {
        setState({ status: 'loading' })
        try {
          const [settingsResponse, presetsResponse] = await Promise.all([
            pluginCtx.remote.settings.describe(),
            pluginCtx.remote.agentPresets
              .list()
              .catch((error) => ({ ok: false, error: { message: messageOf(error) } })),
          ])
          if (!settingsResponse.ok) {
            setState({ status: 'error', message: settingsResponse.error.message })
            return
          }
          const target = findTarget(settingsResponse.value)
          if (target === undefined) {
            setState({ status: 'missing' })
            return
          }
          const rules = target.value?.rules ?? {}
          const presets = presetsResponse.ok ? (presetsResponse.value?.presets ?? []) : []
          const rows = buildRows(presets, Object.keys(rules))
          const values = {}
          for (const row of rows) values[row.id] = formatPatterns(rules[row.id])
          setState({
            status: 'ready',
            ns: target.ns,
            revision: target.revision,
            rows,
            presetsError: presetsResponse.ok ? undefined : presetsResponse.error?.message,
          })
          setDraft(values)
        } catch (error) {
          setState({ status: 'error', message: messageOf(error) })
        }
      }, [])

      React.useEffect(() => {
        load()
      }, [load])

      const apply = React.useCallback(async () => {
        if (state.status !== 'ready' && state.status !== 'saving') return
        const base = state
        const rules = {}
        for (const [presetId, text] of Object.entries(draft)) {
          const patterns = splitPatterns(text)
          if (patterns.length > 0) rules[presetId] = patterns
        }
        setState({ ...base, status: 'saving', error: undefined })
        try {
          const response = await pluginCtx.remote.settings.update(base.ns, { rules }, base.revision)
          if (!response.ok) {
            setState({ ...base, status: 'ready', error: response.error.message })
            return
          }
          const saved = response.value
          setState({
            ...base,
            status: 'ready',
            revision: typeof saved?.revision === 'number' ? saved.revision : base.revision,
            baseline: { ...draft },
            saved: true,
            error: undefined,
          })
        } catch (error) {
          setState({ ...base, status: 'ready', error: messageOf(error) })
        }
      }, [state, draft])

      if (state.status === 'loading') return h('p', { style: muted }, '正在读取工具门禁配置…')

      if (state.status === 'missing') {
        return h(
          'div',
          null,
          h('p', { style: muted }, '没有找到 Tool Gate 的设置命名空间。'),
          h('p', { style: muted }, '请确认 @beibingyangliuying/dsh-tool-gate 已作为顶层插件行装载，且其配置字段 rules 标记为 volatile。'),
        )
      }

      if (state.status === 'error') {
        return h(
          'div',
          null,
          h('p', { style: muted }, '读取配置失败：' + state.message),
          h('div', { style: bar }, h('button', { style: button, type: 'button', onClick: load }, '重试')),
        )
      }

      const busy = state.status === 'saving'
      const dirty = state.rows.some((row) => draft[row.id] !== (state.baseline?.[row.id] ?? ''))

      return h(
        'div',
        null,
        h(
          'p',
          { style: muted },
          '每个预设一行，写下该预设禁止继承的工具名。一行一个，或用逗号分隔；支持 ',
          h('code', null, '*'),
          ' 与 ',
          h('code', null, '?'),
          ' 通配符。保存后立即作用于当前所有活动 agent，新 agent 创建时自动继承；重启宿主不是必需的。',
        ),
        h(
          'p',
          { style: muted },
          '提示：工具名就是模型看到的名称，例如 ',
          h('code', null, 'bash'),
          '、',
          h('code', null, 'mnemon_recall'),
          '、',
          h('code', null, 'present'),
          '。预设留空表示只继承兜底规则；兜底留空表示只用各预设自己的条目。',
        ),
        state.presetsError
          ? h('p', { style: note }, '预设列表读取失败（' + state.presetsError + '），下面只显示已保存的规则键。')
          : null,
        state.rows.map((row) =>
          h(
            'div',
            { key: row.id, style: card },
            h(
              'label',
              { style: label, htmlFor: 'tool-gate-' + row.id },
              row.name,
              h('span', { style: id }, row.id),
            ),
            h('textarea', {
              id: 'tool-gate-' + row.id,
              style: textarea,
              spellCheck: false,
              placeholder: row.id === FALLBACK ? '例如：present, todo_write' : '例如：mnemon_*, todo_write',
              value: draft[row.id] ?? '',
              disabled: busy,
              onChange: (event) => setDraft({ ...draft, [row.id]: event.target.value }),
            }),
            row.note ? h('p', { style: note }, row.note) : null,
          ),
        ),
        h(
          'div',
          { style: bar },
          h(
            'button',
            { style: busy || !dirty ? disabled : button, type: 'button', disabled: busy || !dirty, onClick: apply },
            busy ? '应用中…' : '应用',
          ),
          h(
            'span',
            { style: status },
            state.error
              ? '未应用：' + state.error
              : state.saved && !dirty
                ? '已应用，当前活动 agent 已更新。'
                : dirty
                  ? '有未保存的改动。'
                  : '',
          ),
        ),
        h(
          'p',
          { style: note },
          '注：agent 自己层里注册的工具无法被屏蔽；预设挂载的工具和 profile 全局工具都可以。' +
            ' 「所有预设（兜底）」会叠加到每个预设，预设自己的条目在其上追加。',
        ),
      )
    }

    return {
      // Both `remote` and `remote.settings` are required: the latter is the
      // sub-namespace, the former its root.
      inject: ['slots', 'remote', 'remote.settings', 'remote.agentPresets'],
      apply(ctx) {
        pluginCtx = ctx
        ctx.slots.inject('settings.section', () =>
          ctx.slots.register(
            { name: 'settings.section', id: 'tool-gate', order: 45, label: '工具门禁' },
            ToolGateSection,
          ),
        )
      },
    }
  },
})
