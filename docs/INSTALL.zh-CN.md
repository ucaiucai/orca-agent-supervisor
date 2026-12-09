# Agent Supervisor 0.3.0：本地安装与升级

0.3.0 新增：标记已确认 / 全部确认、隐藏已确认（默认开启）/ 隐藏已完成、已确认任务不计入 Completed 数量、
按 Agent 会话 ID 持久化确认状态、Agent 再次产出结果时自动恢复为未确认、简体中文界面，并修复
“Orca CLI not found next to Orca”。所需权限与 0.2.0 完全相同，没有新增权限。

要求：Orca 桌面版 `1.4.259` 或更新，设置 → Plugins 里已打开插件。

## 1. 构建

```sh
cd ~/orca-agent-supervisor
npm ci
npm run build
```

`npm run build` 依次执行：类型检查 → 全部测试 → 生成 `dist/agent-supervisor`（只含 Orca 需要加载的文件，
不含测试和 `node_modules`）→ `orca plugin validate`。Orca 直接运行 TypeScript 源码，没有编译产物。

## 2. 选一种安装方式

先看当前装的是哪个：

```sh
orca plugin list --json | grep -i supervisor
```

### 方式 A：本地目录安装（自用推荐）

目录安装的插件 ID 是 `local.agent-supervisor`，和市场版 `juanikitro.agent-supervisor` 是两个插件。
先卸载市场版，避免两个看板同时运行：

```sh
orca plugin uninstall juanikitro.agent-supervisor
orca plugin install "$HOME/orca-agent-supervisor/dist/agent-supervisor" --json
```

第二条命令会返回 `approval_required`，列出权限和一个 fingerprint。核对后用这个 fingerprint 再执行一次：

```sh
orca plugin install "$HOME/orca-agent-supervisor/dist/agent-supervisor" --approve <fingerprint> --json
orca plugin open local.agent-supervisor --panel agent-supervisor
```

注意：插件存储按插件 ID 分开，换成 `local.agent-supervisor` 后，原来的面板设置（通知、折叠的项目等）
会回到默认值，重新设一次即可。

以后升级：拉取新代码后重新构建，再更新（目录安装的 update 会重新复制该目录，权限不变则沿用原授权）：

```sh
npm run build
orca plugin update local.agent-supervisor --json
```

### 方式 B：从自己的 GitHub fork 安装（多台机器共用）

把本分支推到你自己的仓库并打 `v0.3.0` 标签，然后：

```sh
orca plugin install <你的GitHub用户名>/orca-agent-supervisor --json   # 再加 --approve <fingerprint>
```

插件 ID 为 `<你的用户名>.agent-supervisor`。以后打新标签后执行 `orca plugin update <插件ID>` 即可。
同样要先卸载市场版。

### 方式 C：提交给上游

向 `juanikitro/orca-agent-supervisor` 提 PR。合并并发布到插件目录后，直接执行
`orca plugin update juanikitro.agent-supervisor`；因为没有新增权限，会沿用现有授权，设置也会保留。

### 开发调试

```sh
orca plugin dev load ~/orca-agent-supervisor --json   # 再加 --approve <fingerprint>
orca plugin dev unload ~/orca-agent-supervisor         # 移除
```

## 3. 回滚

```sh
orca plugin uninstall local.agent-supervisor
orca plugin install juanikitro.agent-supervisor --json   # 再加 --approve <fingerprint>
```

## 4. 使用说明

- 已完成卡片右下角的 ✓：标记已确认；右键菜单里也有“标记为已确认 / 标记为未确认”。
- 顶部“全部确认”：确认所有项目中的已完成任务；每个项目“已完成”列标题旁的 ✓ 只确认该项目。
- 设置 → 隐藏已确认（默认开）、隐藏已完成、语言（跟随 Orca / English / 简体中文）。
- 确认和隐藏只影响插件看板：不删除聊天记录、不关闭 Agent、不删除 Worktree。
- 确认状态按 Orca 的 Agent 会话 ID 保存，重启 Orca 后仍然有效；原生 Chat、CLI 终端和 SSH 远程工作区都一样。
- 已确认的 Agent 再次开始工作并产生新结果后，会自动回到未确认。
- 项目里没有需要显示的任务时，整个项目自动隐藏。

## 5. “Orca CLI not found” 排查

原因：macOS 上插件 Worker 运行在 `Orca.app/Contents/Frameworks/Orca Helper (Plugin).app` 里，
旧版本只在这个 Helper 旁边找 CLI，所以找不到 `Orca.app/Contents/Resources/bin/orca`。0.3.0 会逐级向上查找，
并依次尝试 Electron 资源目录、常见安装位置，以及 `PATH` 上指向 Orca 自带启动器的 `orca`。

如果 Orca 装在特殊位置仍提示找不到，可以显式指定后重启 Orca：

```sh
launchctl setenv ORCA_CLI_PATH /Applications/Orca.app/Contents/Resources/bin/orca
```

查看插件日志：`orca plugin logs local.agent-supervisor`。
