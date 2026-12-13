# 按任务改写的脚本示例

这些独立示例使用 Python 标准库。已有调度器、事件库或 watcher 的项目可以沿用原接口。需要起点时，把相关文件复制到任务工作目录后改写。

| 场景 | 可复用的部分 |
|---|---|
| 两个入口同时看到一个事件 | [handoff.py](../examples/handoff.py) 用本地 SQLite 事务保存处理权、交接号及事件进度 |
| 需要在后台等待 | [watcher.py](../examples/watcher.py) 的 `tick` 接收一次快照和发送函数。命令行入口读取快照并向指定会话发 brief |
| 核对 scratch 与结果目录 | [storage_snapshot.py](../examples/storage_snapshot.py) 在执行主机读取目录所在文件系统的余量，并保留站点配额命令的原始输出。结合实际配额范围和本批峰值解释该输出 |

## 将 watcher 接到已有批次

在本地批次目录创建一份处理数据库。启动时调用 `initialize(db, batch, turn)`，每轮使用独有的 turn 标识，同一轮始终沿用该值。chat ID 只用于路由 queue。让任务适配器读取调度器或远端事件记录，按批次原子发布本地快照。断线时保留最后确认的状态和事件，在 context 中注明连接状态和时间。

```json
{"batch":"example","events":["batch:complete"],"terminal":true,"context":{"status":"4/4 已结束，1 项未达标","data":"数据在服务器端处理，波形留在远端","resume":"D:/runs/example/RESUME.md"}}
```

`events` 是稳定的待办事件 ID。最终快照包含完成事件。case 完成后是否需要立即做决策由任务决定。适配器在 `status` 中用一行说明当前计数或影响接手的异常，按实填写 `data`，让 `resume` 指向可查批次配置、处理记录和结果的位置。每个事件已做到哪一步，由 `resume(...)` 成功领取时从处理库返回。由后台进程或已有服务自行刷新快照，才能在 Agent 结束当前轮后继续发现事件。

1. **在当前轮处理。** 将已知事件传给 `register`，用 `claim(db, turn, ids)` 领取。返回值包含实际领到的 ID 和各自的进度。`record(..., done=True)` 在相应结果得到核实并保存后调用。
2. **交出等待。** 独立启动 `python watcher.py DB SNAPSHOT --thread CHAT_ID` 或使用已有 watcher，先核实进程就绪和快照来源。调用 `handoff(db, turn)` 后立即结束本轮。此调用提交部分进度的所有权变更，旧轮次的 `claim` 和 `record` 随即失效。
3. **在新轮次接手。** 从 brief 读取批次、交接号和事件 ID，调用 `resume(db, batch, ticket, new_turn, ids)`。空结果表示没有领到工作。仅处理取得的项，再按任务总体目标选择已授权的下一步。用户另行要求提前接手时可调用 `recall`，已经入队的旧消息将因交接号失效而被跳过。

每次交接最多预留一次唤醒，可合并多个事件。发送在 SQLite 事务外执行，投递状态与结果处理进度独立保存。若 watcher 在预留后退出或发送超时，检查原交接的投递记录和会话再决定如何接回，避免盲目重发。处理库中的数据和远端仿真独立。工作进程崩溃时保存现场，按实际任务核实已执行的外部步骤再接管。

调试时给 `tick` 传入收集字符串的函数代替真实 queue。可运行 `python check_handoff.py` 验证当前轮静默、交接时到达的事件、旧轮次误领、重复 brief 和再次交接。

