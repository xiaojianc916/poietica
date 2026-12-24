# @poietica/feature-preferences

偏好与界面记忆：持久化主题、语言、日志级别、通用与外观选项、快捷键覆盖和按界面键保存的界面状态。

## 职责

- **偏好**：`Preferences` 包含 `theme`、`language`、`logLevel`、`general`、`appearance`、`modelPicker`、`updates`；`prefs.update` 做分组字段级合并、按契约 schema 校验后广播。
- **宿主状态**：偏好、界面记忆（`uiState`）与快捷键覆盖保存在客户端的 `host.json`（`CoreClient` 读取，写入去抖 300ms 后落盘，内容未变化时跳过写入）。`prefs.*`、`uiState.*`、`keymap.*` 均为 `owner: 'host'` 的契约方法，由 `CoreClient` 在客户端本地应答，不依赖 Core 就绪。宿主状态不在 `nsh/storage` 中：nsh 的开发版只把存储放在应用 id 目录，不能跟随 `%APPDATA%\Poietica` 统一数据根。
- **主题与通知**：主题经 `prefs.update({ theme })` 变更，桌面端收到 `prefs.changed` 后调用 nsh 官方的 `setColorScheme` 切换深浅色；通知为 `prefs.changed` 与 `keymap.changed`。
- **界面记忆**：`uiState` 按 `UiStateKey` 枚举保存草稿、草稿附件、批准方式与吉祥物选项键值；`uiState.set` 只接受枚举内的键。
- **设置注册表桥接**：`core` 半边只把 `prefs.*` 的值作为 `SettingsProvider` 注册到统一设置注册表，值仍由客户端持有，不复制到 Core DB。
- **设置页（`ui`）**：通用、外观、快捷键页；通用页支持注入其它功能贡献的组（如 Python 运行时组、模型角色组），快捷键页可录制与恢复默认。恢复默认直接从 `Preferences` schema 生成默认值，与宿主初始偏好共用同一份定义。

## 子入口

| 入口       | 内容                                                                                                |
| ---------- | --------------------------------------------------------------------------------------------------- |
| `contract` | `prefs.*`、`uiState.*`、`keymap.*`；`Preferences`、`PreferencesPatch`、`UiStateKey`、`KeyOverrides` |
| `core`     | 把客户端偏好接入统一设置注册表的 provider                                                           |
| `ui`       | 通用与外观设置页；子入口 `./ui/keymap`、`./ui/keymap-model`、`./ui/keymap-commands`                 |

## 对外接口

契约方法为 `prefs.get` / `prefs.update`、`uiState.get` / `uiState.set`、`keymap.get` / `keymap.set` / `keymap.reset`。`keymap.set` 的 `null` 表示禁用该命令。

## 边界

偏好与界面记忆住在客户端 `host.json`，不依赖 Core 就绪，因此草稿、批准方式与吉祥物选项能在首帧前恢复。本功能不拥有业务状态：对话草稿、权限姿态等由各自功能定义形状，借用 `uiState` 键完成持久化。功能分级与设置贡献规则见 [docs/ARCHITECTURE.md](../../docs/ARCHITECTURE.md)。
