# dsh-tool-gate

按 **预设 → 工具** 的规则表，拒绝某个 agent 预设继承指定的工具。

DeepSeek Harness 的预设本身只负责组装插件行；本插件在 agent 创建时读取它所属的预设 id，
把配置里的工具名/通配符展开成实际工具名，然后在该 agent 自己的 context 上调用
`tools.restrict({ deny })`。因此：

- 不需要改动任何预设的 `cordis.patch.yml`；
- 规则表保存在设置页，保存即对当前所有活动 agent 生效，新 agent 创建时自动继承；
- 卸载/禁用插件时，所有由本插件安装的限制会一并解除。

## 安装

```powershell
plugin_manager install_bundle "C:\path\to\dsh-tool-gate"
```

安装后重启宿主（或由 plugin_manager 热装载），在 **Settings → 工具门禁** 中编辑规则表。

## 规则表

设置项只有一个字段 `rules`，键是预设 id，值是工具名模式数组：

```json
{
  "standard": ["mnemon_*", "todo_write"],
  "minimal": ["present"],
  "*": ["bash"]
}
```

- 模式默认按精确工具名匹配；`*` 匹配任意长度字符，`?` 匹配单个字符。
- `*` 是兜底基线，叠加到每个预设；预设自己的条目在其上追加（合并去重）。
- agent 没有解析出预设 id 时不应用任何规则（`*` 也不应用）。
- 预设留空 = 只继承兜底；`*` 留空 = 只用各自的条目。
- `run_code` 是工具层的调度入口，永远不能被拒绝，插件会把它过滤掉。

设置页每行对应一个预设，用换行或逗号分隔多个模式；保存时通过
`settings.update(ns, { rules }, revision)` 写回，并发保存冲突会以错误提示返回。

## 实现要点

- `index.js` 是宿主侧：`Config.rules` 是 **volatile** 字段，设置面板才会投影它，且保存时无需重启。
- 引擎监听 `agent/created`（创建等待该 listener，因此内部绝不抛错）、`agent/disposed`、
  `tools/change` 与 `loader/volatile-update`；用 `Map<agentId, state>` 记录已安装的限制，
  以「预设 id + 拒绝集合签名」去重，签名变化时先 dispose 旧限制再装新的。
- 可拒绝的工具集合取自 `ctx.tools.view(agent).restrictableNames`（全局层 + 祖先层的并集，
  不含 agent 自己层）。预设挂载的工具属于祖先层，所以可以被拒绝；agent 自己层注册的工具
  无法被拒绝，这是工具层的语义限制，不是本插件的取舍。
- `client.js` 是 Web 设置页：用 `remote.settings.describe()` 找命名空间（优先 ns 为
  `tool-gate`，其次找带 `rules` 字段的命名空间），用 `remote.agentPresets.list()` 列出预设，
  并把列表里没有、但规则里存在的键也显示出来，避免孤儿规则无法编辑。

## 开发

```powershell
npm install
npm test        # node --test
```

纯函数（模式解析、规则查找、展开、签名）在 `src/patterns.js`，测试在
`test/patterns.test.js`，不依赖宿主运行时。
