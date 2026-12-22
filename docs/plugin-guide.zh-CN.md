# Virtuoso Bridge — DSH 插件指南

[English](plugin-guide.md) | **简体中文** · [README](../README.zh-CN.md)

本指南介绍 `dsh-virtuoso-bridge` 插件的安装、DSH 界面、运行时行为、智能体工具、
故障排查和开发方式。

## 1. 插件定位

插件为 [virtuoso-bridge-lite](https://github.com/Arcadia-1/virtuoso-bridge-lite)
提供 DeepSeek Harness（DSH）封装，管理：

- 安装 virtuoso-bridge-lite 的隔离 Python venv；
- SSH 连接和主机密钥信任；
- 跨会话存活的 SSH 隧道和 CIW 守护进程；
- 固定端口旧版守护进程，以及自动会话/实例发现；
- 批量 Python 任务和对全部 Python API 的直接访问；
- 持久化的任务监视器：按自身定时器采样，条件满足时用简报唤醒提交它的会话；
- 左侧配置页和右侧运行时面板。

插件是标准 DSH bundle，分为 Host（`index.js`、`lib/`）和 Client（`client.js`）两半。
每个运行时由 `runtime/vb_sidecar.py` 持有真正的 virtuoso-bridge 客户端。固定端口的
远程连接中，SSH 转发也由 Host 托管：`lib/tunnel.js` 以隐藏、非 detached 子进程启动
`ssh -N -L`，等待 OpenSSH 的 `Entering interactive session` 日志行判断就绪，并用子
进程事件上报隧道状态，而不是探测转发端口。`runtime/vb_plugin_env.py` 安装接管 shim，
让所有 Python helper 使用该转发（PID 与本地/远端端口），不会再启动第二个 `ssh.exe`。
Windows 上必须使用非 detached：隐藏的非 detached 子进程会保留隐藏控制台，`ssh -J`
的隐式子进程会继承它；detached 隧道反而会让该孙进程弹出可见控制台窗口。自动会话
连接会先执行只读实例发现，再打开隧道，使 Host 转发到的实例与 sidecar 将要选择的
实例一致。插件不实现自己的
Maestro runner、job store、dialog manager 或 history manager；这些能力使用
上游 VBL/DSH 设施。插件唯一的调度器是任务监视器，它不派发任何仿真，只做采样。

## 2. 环境要求

- DSH 0.2.2 系列、Cordis 4.x；
- DSH 提供的 Node.js 运行时；
- Python 3.9+（用于插件 venv）。安装和更新会在创建或修复 venv 前检查本地解释器；
  版本不受支持时安装会以可处理的错误停止，不会创建 venv。
- 首次安装需要访问 Python 包索引；
- 建议 `PATH` 中有 OpenSSH；没有时安装会要求确认并改用 Paramiko；
- 实际 SKILL 操作需要可访问的 SSH 主机和运行中的 Virtuoso CIW。

## 3. 安装

插件以公开 scoped 包 **`@nekomona/dsh-virtuoso-bridge`** 发布。

### 从 npm 安装（推荐）

让智能体安装该 bundle，或使用插件管理器的 `install_bundle` 指定包名：

> Install the DSH bundle `@nekomona/dsh-virtuoso-bridge`.

不需要 submodule，也不需要 Python checkout。发布包内含插件所装
`virtuoso-bridge-lite/` 的打包子集（`pyproject.toml`、`README.md`、`AGENTS.md`、
`LICENSE`、`mcp_server.py`、`src/**`、`skills/**`）以及
`virtuoso-bridge-lite.pin.json`，插件只需创建 venv 并从该源码安装。

### 从 git checkout 安装（开发）

```powershell
git clone --recurse-submodules https://github.com/nekomona/dsh-virtuoso-bridge.git <plugin-directory>
```

`virtuoso-bridge-lite/` 是固定到上游 virtuoso-bridge-lite 的 git submodule。如果
clone 时没有加 `--recurse-submodules`，安装前先初始化：

```powershell
git submodule update --init virtuoso-bridge-lite
```

通过 DSH 插件管理器安装该目录，或让智能体执行：

> Install the plugin bundle at `<plugin-directory>`.

安装后刷新一次 DSH 页面以加载最新浏览器 bundle。

数据目录：

```text
%USERPROFILE%\.dsh\virtuoso-bridge\<profile>\
```

`<profile>` 默认是 `default`，可由 `$DSH_PROFILE`、`config.dataDir` 或
`VB_PLUGIN_DATA_DIR` 覆盖。

## 4. 首次配置

从左侧全局面板列表打开 **Virtuoso Bridge 配置**。页面默认显示
**服务器连接**；环境、默认设置、存储和活动默认折叠。

### 4.1 环境

环境卡提供：

- 未安装时的 **安装**；
- 已安装时的 **诊断**；
- `⋯` 菜单中的 **修复**、**更新**；
- 折叠的 **来源与安装日志**，包含：
  - 来源模式（内置源码 / 本地仓库 / git）；
  - Python 可执行文件；
  - 本地路径或 git URL/ref；
  - 内置来源的 `virtuoso-bridge-lite.pin.json` 固定信息（上游提交、日期、许可）；
  - 安装日志；
  - 后端和文档详情。

来源和 `pythonPath` 一起保存；安装/更新前会先保存当前可见的来源草稿，确保实际使用
用户选择的来源。

### 4.2 来源模式

- **内置源码**：默认，从插件固定的 `virtuoso-bridge-lite/` git submodule 安装
  （`1f186abfbb3d658211743cd707f3156ed2f59a87`，记录在
  `virtuoso-bridge-lite.pin.json`）。固定的是精确提交，`.gitmodules` 不声明 `branch`，
  因此上游 `main` 更新不会改变内置源码；不要执行 `git submodule update --remote`。
  不需要访问工具仓库；pip 仍需包索引。源码安装必须已初始化 submodule：
  `virtuoso-bridge-lite/` 缺失或未初始化时，安装会报错并给出
  `git submodule update --init virtuoso-bridge-lite`（以及固定提交）的提示。npm 用户
  不会遇到该状态，因为发布包内含 `virtuoso-bridge-lite/` 的打包子集。
- **本地开发仓库**：从 `source.localRepoPath` 以 editable 方式安装，代码修改在下次
  运行时启动时生效。
- **Git 仓库**：按 `source.repoUrl` / `source.gitRef` 克隆到 profile 数据目录。

### 4.3 连接

连接卡直接显示：

- 状态和名称；
- **启动/停止**；
- **编辑**；
- **测试**；
- **部署守护进程设置**；
- 自动会话的 **选择实例**（按配置的工作目录做只读发现，并可 **扫描全部工作目录**）；
- `⋯`：DSH 自动连接、删除。

连接卡按 SSH 端点（`user@host:port`，含 jump host）分组。组头显示连接数和运行中的
运行时尚，并提供 **检测会话** 与 **在此服务器上新建连接**。

连接编辑器只显示主要字段，高级网络、主机角色、shell/Cadence 环境、凭据和
工作目录子实例位于折叠区域。点击编辑会自动滚动到编辑器。自动会话还可以在保存前
执行只读发现：填好服务器信息，点击 **发现实例**，选择一行即可把其工作目录和实例端口
填入草稿。

**检测会话** 会列出该服务器上所有已注册守护进程，并标记已属于某个连接或工作目录
子实例的行（先按工作目录，再按端口匹配）。没有归属的行提供 **添加为连接**，点击后
用服务器、工作目录和端口预填编辑器。编辑器保存前的发现流程相同，因此新服务器可以
先填写、发现，再与现有 CIW 对应，无需手工输入端口。

高级字段包括 jump host、SSH backend（默认 Paramiko）、SSH proxy、identity file、角色覆盖
（`daemonHost`、`deployHost`、`guiHost`、`spectreHost`）、远程暂存根目录、
client id、备注和子实例。远程暂存根目录建议使用绝对路径：Virtuoso 的 `load()`
不会展开 `~`，带 `~` 的 IL 路径会加载失败；`~/` 仍可用，并会在任何部署或上传前
于远端账号解析。

**测试** 是分层健康报告，而不仅是 SSH ping：显示 SSH 可达/认证、远端 Python、
暂存根目录状态，以及配置端口上的守护进程应答（`ready`、`no-listener`、`legacy`、
`auth`、`timeout`）。运行时正在运行时，测试复用其 Host 托管隧道（helper 采用同一
PID/端口），不会额外启动 `ssh.exe`；运行时停止时会打开一条短命的 Host 托管探测
隧道，不再使用上游的游离转发。

创建连接、或修改现有连接的 SSH 目标，属于工作区之外的修改。连接是一项长期授权：
启动它会在该账号上打开 SSH 会话和已签名的 bridge 守护进程，智能体因此可以运行
shell、Python 和 SKILL。所以智能体工具会通过 DSH 权限卡片请求用户批准，除非会话
具备 **完全权限**（`danger-full-access`）；被拒绝或批准不可用即终态。重复提交相同 SSH
目标（同时修改备注、暂存根目录、子实例、环境等）以及配置页自身的 **保存** 按钮无需批准。

### 4.4 凭据

守护进程 token 写入 DSH credentials 服务，不保存在连接 JSON 或日志中。
token 输入框只写；界面只显示是否已保存，并支持清除。

## 5. 守护进程部署

**部署守护进程设置** 只准备/上传生成的 account bootstrap，不启动隧道、不启动/连接
守护进程，也不加载 SKILL。成功后，在目标空闲 CIW 中执行：

```skill
load("/path/to/virtuoso_setup.il")
```

### 固定端口模式

连接选择远程端口（或由 SSH 用户名派生）。CIW setup 在该端点启动守护进程。

### 自动会话

启用 `autoSessions` 或使用工作目录子实例。发现会列出所有已注册守护进程，然后插件按
连接的 `remoteWorkDir` 过滤，归一化规则与上游 `VB_REMOTE_WORK_DIR` 一致；因此同一
服务器上的两个 CIW 会各自解析到自己的工作目录，无需手工选择。该过滤值会传给 bridge，
并在打开隧道前再次应用，从而保证 Host 转发到 sidecar 最终选择的实例。

发现会用真实的 `python -c` 负载探测远端解释器，优先使用 Cadence 自带 Python，其次是
`/usr/bin/python3`，并跳过 Calibre 的 `python3` 等无法处理括号的 shell 包装脚本。
没有工作目录过滤且仍存在多个实例时属于歧义：启动会保持运行时停止并打开实例选择器，
而不是自行猜测。选择一行会把其端口和工作目录保存到连接，并重启已有运行时。
**扫描全部工作目录** 会列出服务器上的其余实例；没有连接归属的行可以一键添加。每个
子实例拥有独立的 VBL profile/sidecar，并在右侧显示为独立运行时卡。

### 冲突处理

如果远端生成 bundle 与当前 bundle 不同，普通部署不会覆盖。面板显示：

- 新/当前包版本（已知时）；
- 现有守护进程版本（已知时），否则显示“版本未知”；
- 后端冲突详情。

只有用户明确点击红色 **覆盖** 按钮才允许替换，旧 bundle 会保留。
通过 `daemonSetup` / install-daemon 管理的共享 setup 对客户端只读。

覆盖后需在 CIW 中加载新返回的 setup 行。

## 6. 运行时生命周期

| 状态 | 含义 |
| --- | --- |
| `stopped` | 无管理运行时 |
| `starting` | 隧道/sidecar 启动中 |
| `connecting` | sidecar 连接/部署中 |
| `waiting` | 隧道已建立，守护进程未响应 |
| `running` | 守护进程正常响应 |
| `error` | 启动/健康检查/运行时失败 |
| `needs-trust` | 未知 SSH 主机密钥等待确认 |

运行时面板显示连接状态、守护进程/健康摘要、远程项目工作目录和错误详情。
Host 每 20 秒检查一次状态；守护进程不响应时会检查 X11 对话框。

### 弹窗阻塞

当 CIW 被模态弹窗阻塞：

- 状态会包含弹窗标题；
- 面板显示警告；
- 提示用户点击/回答 Virtuoso 中的弹窗后刷新；
- 不会误提示重装或重新部署守护进程。

如果守护进程之前正常、随后停止响应，面板会显示守护进程丢失原因，而不是首次安装
提示。

## 7. 右侧运行时面板

右侧标签固定为 **Virtuoso Bridge**；标签太窄时由 DSH 自动裁剪/隐藏文字。

内容：

- **环境**：仅在环境未就绪时显示，并提供 **打开设置**。
- **服务器连接**：所有连接，包含启动/停止、状态和详情折叠。
- **任务队列**：按连接分组显示所有监视任务。每行显示类型、状态标签、下次采样的
  相对时间、连续满足进度（例如 2/3）、最近采样、简报状态，以及 **取消**
  （任务进入终态后为 **清理**）和 **查看简报** 按钮。
- **智能体活动**：当前会话的智能体置顶并高亮。每个智能体独立展开/折叠历史；
  运行中的工具始终可见。
- **连接 pill**：与 **最近使用** 同一行显示该智能体使用过的服务器。
  不活跃超过 10 分钟变灰；超过 30 分钟从 pill 中移除，但智能体行保留。
- **存储**：一行显示缓存大小/剩余空间；完整路径、大小和清理按钮在配置页。

双击智能体行会在主视图打开对应 DSH 会话；单击展开/折叠历史。

### Composer 按钮

输入框左侧的 VB 图标带状态点：

- 绿色：已连接；
- 黄色：等待/阻塞；
- 红色：错误；
- 呼吸绿色：该会话正在执行工具。

不显示额外文字；会话没有活动运行时不显示按钮。

## 8. 智能体工具

### `virtuoso_bridge_runtime`

常用动作：

- `status`、`list`
- `start`、`stop`、`restart`
- `ping`
- `deploy_daemon`
- `instances`、`select_instance`
- `detect_shell`
- `host_key`、`trust_host`
- `save_connection`、`delete_connection`、`connections`

示例：

```text
virtuoso_bridge_runtime action=status
virtuoso_bridge_runtime action=start connection=lab
virtuoso_bridge_runtime action=deploy_daemon connection=lab
virtuoso_bridge_runtime action=select_instance connection=lab port=65123
```

`status` 只显示活跃/近期智能体，并报告项目 cwd、守护进程状态、弹窗状态、
首次就绪前的 setup 提示和错误。`save_connection` 在 `id` 和 `name` 都不匹配现有
连接时创建新行；现有行的 `host`、`user`、`sshPort`、`jumpHost`/`jumpUser` 或角色
主机变化时视为重定向。这两种情况都会通过 DSH 权限卡片请求用户批准，除非会话具备
**完全权限**；被拒绝或批准不可用即终态。

### `virtuoso_bridge_api`

描述或调用任意公开 VBL 目标：

```text
virtuoso_bridge_api action=describe
virtuoso_bridge_api action=describe target=client
virtuoso_bridge_api action=describe target=client.schematic
virtuoso_bridge_api action=describe target=client.schematic method=open_window
virtuoso_bridge_api action=describe method=open_window
virtuoso_bridge_api action=call target=client.schematic method=open_window ...
```

不带 `target=` 的 `describe` 有意返回紧凑索引：每个目标一行，含类名和方法/属性数量；
每个已写入文档的类一行；另有一行提示去描述具体目标。加上 `target=` 可获得该目标的每个方法
一行（`name(signature) -> return` 加一句摘要），以及属性和子目标路径；再加上 `method=`
则只返回一个方法，含完整 docstring 和参数表。只给 `method=` 会列出定义该方法的
所有目标。

结果仍然超出内联预算（约 14,000 字符）时不会被截断：完整负载会以 JSON 写入
`<cache dir>/results/`，回复末尾给出该路径，可直接读取或 grep。较大的 `action=call`
结果同样如此；用 `virtuoso_bridge_setup action=clear_cache cache=results` 清理。

目标包括 `client`、`client.schematic`、`client.layout`、`client.library`、
`client.symbol`、`client.maestro`、`client.sos`、`client.dialogs`、
`client.requests` 和 `spectre`。

`call` 可带一行可选 `description`。调用在 Chat 中与脚本运行共用同一张可展开代码卡：
`execute_skill` 调用显示其 SKILL 源码，其他调用显示参数，卡片图标为 Virtuoso Bridge。

### `virtuoso_bridge_script`

在插件 venv 中运行 Python，可直接使用已连接客户端：

```python
result = {"windows": client.schematic.list_windows()}
```

行为：

- `run` 创建 action/job；未完成时返回 `Running` 和 job id；
- `status` 返回完整 job 快照；
- `list` 列出近期 job；
- `cancel` 取消任务；
- 必须提供一行 `description`，用于工具卡和历史；
- `run` 接受内联 `code` 或指向 Python 文件的 `path`，由调用方选择，每个 job 相互独立；
  文件方式更利于复用：可以用文件工具读、改并重新运行；相对 `path` 以当前 Session
  工作目录为基准；
- Chat 工具卡显示 `Script: <description>`、代码和结果，并且始终可展开。

### `virtuoso_bridge_setup`

- `status`、`preflight`
- `install`、`update`
- `diagnose`
- `configure`、`set_source`
- `caches`、`clear_cache`

### `virtuoso_bridge_watch_*`

八个工具管理**监视任务**：插件按自身定时器持续采样的长期请求。插件不派发任何
仿真、也不提交任何作业；它只采样，并且每个条件只产生一份简报。

| 工具 | 用途 |
| --- | --- |
| `virtuoso_bridge_watch_submit` | 提交资源监视或仿真监视 |
| `virtuoso_bridge_watch_list` | 列出某连接的任务：状态、下次采样、简报状态 |
| `virtuoso_bridge_watch_status` | 读取一个任务及其近期采样和简报 |
| `virtuoso_bridge_watch_cancel` | 取消一个任务；其待领取简报变为未送达 |
| `virtuoso_bridge_watch_briefs` | 领取待领取的简报（错过唤醒时的拉取兜底） |
| `virtuoso_bridge_watch_ack` | 用领取时返回的 lease id 确认简报 |
| `virtuoso_bridge_watch_sweep` | 立即执行失效检查并清理账本 |
| `virtuoso_bridge_watch_notify` | 查看并运行由管理员配置的带外通知器 |

- `kind: "wait_for_resource"` 通过只读探针采样一个服务器指标（`load1`、`load5`、
  `memFreeBytes`、`diskFreeBytes`、`diskFreeRatio`、`quotaState`），当
  `{metric, path, op, value}` 连续满足 `requiredConsecutive` 次（默认 2）后触发。
- `kind: "wait_for_simulation"` 接受在 bridge venv 中运行的 Python **检查器**
  （内联 `code` 或文件 `path`）。其 stdout 最后一行必须是单个 JSON 对象，`state`
  取 `running | finished | failed | unknown`，并带 `summary` 字符串。提交时会先试跑
  一次检查器：违反契约、非零退出或超时会被拒绝并附输出尾部，且不保存任何任务；
  若检查器已报告终态，则任务和简报立即创建。
- 提交成功后智能体应结束本轮。插件会以普通 follow-up 轮次唤醒提交它的会话；
  被委派的会话会被拒绝，子智能体会解析到其树根会话。
- 简报不含历史上下文、不含凭据，也绝不授权取消服务器上的任何东西。领取简报会加
  租约（默认 5 分钟）；租约过期后简报回到 `pending` 并计一次尝试；累计三次后变为
  `undelivered` 并保持可见。不会因为投递失败而自动取消任何东西。
- 任务状态：`watching`、`satisfied`、`delivered`、`undelivered`、`error`（连续三次
  采样失败，保留最后一次成功采样）、`stale`、`cancelled`。失效任务保留最近采样、
  原因和待领取简报；原因包括 `connection-missing`、`connection-disabled`、
  `runtime-gone`、`checker-missing` 和 `overdue`。
- 账本是每连接一个 JSON 文件，位于 `<dataDir>/tasks/`，以原子方式写入，因此任务、
  简报和投递记录在 Host 重启后仍然存在。租约绑定进程，重启后回到 `pending`。
  sweep 会裁剪采样环和投递记录，并删除超过 7 天保留期的终态任务；它从不删除
  待领取的简报。
- 带外通知器只能通过 admin 作用域的 MCP 工具 `vbridge_task_notify` 配置，因为它会在
  本机启动一个程序；DSH 工具只能查看它并为仍待领取的简报运行它。
- 配置页的**任务监视器**卡片可实时开关整个功能。关闭后会关闭账本、停止所有采样
  定时器，并让每个监视工具都回答监视器已被关闭；再次开启会重新打开账本中仍存在
  的任务。

同一账本也可通过 MCP 的 `vbridge_task_*` 工具访问。每个会话只会看到一种读取简报的方式，
在 `initialize` 时检测：支持协议 `2025-11-25` 且声明 `capabilities.tasks` 的客户端
用 `task: {}` 提交并通过 `tasks/result` 读取（`GET` 流推送
`notifications/tasks/status`），其他客户端则持有 `vbridge_task_wait` 或用
`vbridge_task_briefs` 领取；其他方式的工具不会列出，会话列表会显示每个客户端检测到的
方式。MCP 卡片中的**同时提供与标准 MCP 列表一致的工具名**开关可去掉那十个只为
对齐上游 MCP 工具列表而存在的动词（关闭后 `extended` 为 36 个工具而非 46 个）。
所有工具都以 `vbridge_` 为前缀；作用于运行时的工具可带 `connection` 或 `runtime`，
因此两个连接同时运行时不会混淆。`vbridge_status` 会告诉客户端哪些工具被挡住、
以及如何解锁。
设置页底部的**已签发令牌**列表是一个紧凑表格，每行一个访问令牌，共用表头：
名称、工具集、访问范围、中间以点号代替的令牌，然后是 **复制**、**复制 JSON**
与 **作废**。**显示**会把点号令牌换成真实密钥并变成 **隐藏**；令牌处于隐藏状态时，
**复制** 与 **复制 JSON** 都是禁用的，因为没有密钥的客户端配置几乎没有用处。
签发时没有保存密钥的令牌无法显示：它的 **显示** 是禁用的，该行改为提供
**新密钥**，为同一个令牌重新签发密钥，并关闭旧密钥建立的会话。鼠标悬停在名称上
会出现 **编辑**，双击名称同样进入编辑，按 **Enter** 结束编辑。建立过会话的令牌
下方会多出一条缩进的**活动**折叠行，展开后列出这些会话。未命名的令牌显示其首个
会话上报的客户端名，否则显示密钥末四位。右侧栏用 `<令牌名>_<会话 id>` 标识
MCP 会话。
完整参考见 [MCP 指南](mcp-server.md)；
检查器与简报流程见[智能体工作流配方](agent-workflows.md#waiting-for-a-long-run-submit-a-watch)。

### 工具结果中的 CIW 诊断

调用期间 CIW 有输出时，`virtuoso_bridge_api` 的 `call` 和已结束的
`virtuoso_bridge_script` 任务会在结果后附加一段紧凑的 CIW 块：

```text
--- CIW: 1 warning, 1 error, 1 output line (41 other lines) ---
*WARNING* (DB-270212): dbOpenCellViewByType: ...
CDF: An error occurred when evaluating callback.
```

警告会从 SKILL 警告端口强制刷出，CIW 块则从会话 `CDS.log` 读取；Virtuoso 的日志写入器
会批量输出，因此某一行仍可能晚一次调用才出现。失败的调用和已结束的脚本任务在读取前会
短暂等待，以提高同一次结果内交付的概率。该块是尽力而为的，可能缺失（例如本地 Windows
Virtuoso、没有 `/proc` 或通道繁忙）。CIW 是共享的：某一行也可能来自用户在
Virtuoso 中的输入或另一个工具，所以请把它当作 CIW 输出，而不是该结果的证据。
采集失败不会让调用失败；在配置页取消勾选 **将 CIW 的警告/错误随结果一并报告**
（`ciwReport`）即可关闭。

当该块缺失或出现得太晚时，[智能体工作流配方](agent-workflows.md#ciw-diagnostics-after-a-call)
给出了显式读取 CIW 的方法。

## 9. 活动、存储和诊断

- 配置页的 **活动** 默认折叠，包含操作和日志。
- 配置页的 **存储** 包含缓存名称、路径、字节数、文件数、剩余空间和逐项清理按钮。
- 右侧面板只保留一行存储摘要。
- 运行时诊断包含阶段、SSH 后端、主机密钥探测、隧道/守护进程状态、错误详情和弹窗
  检查结果。
- 任务账本是每连接一个 JSON 文件，位于 `<dataDir>/tasks/`；监视诊断（失效原因、
  采样错误、投递尝试）显示在面板和插件日志中。

## 10. 安全

- 主机密钥必须显式信任；变更密钥视为冲突，不会被静默替换。
- 创建连接或修改其 SSH 目标是工作区之外的访问授权；会话不具备完全权限时智能体工具
  会请求批准，拒绝即终态。
- 守护进程 token 由 DSH credentials 保存，通过 sidecar 环境传入。
- Dashboard 通过仅回环可读的端点引导每进程 token。
- 远程 setup 路径由 VBL 进行私有目录和所有权校验。
- 共享/install-daemon setup 不能被客户端替换。
- 监视简报不含历史上下文、不含凭据，也不授权任何远端取消；MCP token 不能唤醒
  它不拥有的 DSH 会话。
- 带外通知器为 admin 作用域：argv 数组、首元素为可执行文件的绝对路径、不使用
  shell、不做插值，简报通过 stdin 或文件送达程序，绝不出现在命令行上。
- 资源探针是只读的：只读取负载、内存、磁盘和配额状态，不在服务器上写入任何内容。

## 11. 故障排查

### 守护进程无响应

1. 检查 CIW 是否被模态弹窗阻塞；面板/状态会报告标题，点击/回答弹窗。
2. 如果 setup 从未加载，执行打印的 `load("...")`。
3. 如果守护进程之前正常，检查 CIW 是否被长命令占用、会话崩溃或端口变化。
4. 不要直接重装；面板会显示实际健康原因。

### 部署冲突

1. 阅读冲突卡，比较显示的版本。
2. 只有在现有生成 bundle 过期/损坏或 profile 变化时才点击 **覆盖**。
3. 覆盖后在目标 CIW 加载新的 setup 行。

### DSH 中出现 `Failed to fetch`

客户端会清理过期 dashboard base/token 后重试一次，带请求超时，并优先使用当前页面
origin。如果 dashboard 服务重启，刷新 DSH 页面。

### 历史一直显示加载中

历史内容在展开时获取；本地超时会清除加载状态，成功时显示代码/结果。后端不可达时
会显示错误而不是无限等待。

### SSH / OpenSSH 问题

- 确认 `ssh` 在 `PATH` 中（守护进程隧道需要）；连接后端默认使用 Paramiko，
  也可在单条连接上切换为 OpenSSH；
- 检查连接编辑器中的 jump host、端口和角色字段；
- 主机密钥冲突必须由用户显式信任。

### 监视任务一直没有触发

1. 读取 `virtuoso_bridge_watch_status task=<id>`：近期采样会说明原因——指标未被
   上报、检查器仍然输出 `running`，或某次采样出错。
2. `stale` 任务会保留原因：连接已不存在或被禁用、检查器文件消失、需要
   `connect: true` 的检查器连续三个周期找不到运行时，或下次采样严重逾期。
3. `error` 任务在连续三次采样失败后停止，并保留最后一次成功采样；它不会被取消。
4. 显示 `undelivered` 的简报已到达重试上限。用 `virtuoso_bridge_watch_briefs`
   领取并确认，不要重跑工作。
5. `the task watcher is unavailable` 表示账本无法打开；请查看插件日志。

## 12. 开发

```powershell
node --check index.js
node --check client.js
node --check lib/manager.js
node --check lib/tools.js
node --check lib/watch/index.js
node --check lib/mcp/server.js
node --test tests/*.test.mjs
python -m py_compile runtime/vb_sidecar.py
python -m py_compile runtime/watch_probe.py
node --check runtime/vb_deploy.py
node scripts/prepare-vendor.mjs --verify-only
node scripts/check-no-private-data.mjs
node scripts/check-branch-privacy.mjs --worktree
node --test tests/*.test.mjs
npm pack --dry-run
```

`prepare-vendor.mjs --verify-only` 校验 `virtuoso-bridge-lite/` gitlink 是否与
`virtuoso-bridge-lite.pin.json` 一致，且 `.gitmodules` 未配置 branch（发布工作流执行
同一检查；完整脚本作为 `prepack` 自动运行）；`check-no-private-data.mjs` 是面向
token、本机路径和备份目录的公开发布检查；`check-branch-privacy.mjs` 还会扫描本分支
新增的提交信息与 diff，拒绝服务器名、账号名和用户主目录（git 的作者/提交者身份
除外）；`--worktree` 同时检查未提交改动，CI 提供 base SHA 与可选的
`VB_PRIVATE_NAMES` 仓库变量。如果该 base 提交已不在检出中（分支被 force-push
或重写过），检查改为扫描上一个发布标签以来的提交，而不是直接失败。
`npm pack --dry-run` 只列出发布包内容，不执行发布。

客户端修改后刷新 DSH 页面；Host 修改需重新加载插件。插件原则是封装现有
VBL/DSH API，而不是增加并行基础设施。

## 13. 限制

- 插件不能自动向运行中的 CIW 加载 SKILL。
- 不包含 Cadence 或 Spectre 许可/硬件。
- 首次安装需要下载 Python 依赖。
- UI 渲染依赖 DSH 版本和主题。
- 实际 SKILL/GUI 行为取决于已安装的 VBL 版本和 CIW 状态。
- 监视器只观察：不派发仿真、不提交作业，也绝不取消远端工作。

## 14. 许可

MIT。`virtuoso-bridge-lite/` 是 virtuoso-bridge-lite 的上游 git submodule，保留上游
MIT 许可与归属；固定提交、日期和许可记录在 `virtuoso-bridge-lite.pin.json`。
