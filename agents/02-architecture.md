# 02 · 架构规范

## 1. 模块职责

| 模块 | 职责 | 禁止 |
|---|---|---|
| `routes/*.js` | 参数校验（zod）、调用 service、返回 DTO | 写业务逻辑、直接 spawn |
| `runner.js` | 会话锁、全局并发、spawn、超时、取消、状态机推进 | 感知 HTTP |
| `adapters/*.js` | 拼命令、解析原始行 → 归一化事件、识别 resume 错误 | 访问数据库 |
| `stream.js` | 事件写库获取 seq → 广播给订阅者；按 seq 补发 | 解析 CLI 输出 |
| `snapshot.js` | 工作区快照（路径+mtime+size）与 diff | |
| `files.js` | 目录树、预览、上传、zip；全部经 `safeResolve` | 访问工作区外路径 |
| `recovery.js` | 启动回收：running/queued → interrupted | |
| `db.js` | 连接、迁移、预编译语句 | |

## 2. 一次 Run 的时序

```
POST /sessions/:id/messages
 ├─ 校验：会话存在、无活跃 run（否则 409）、凭据已配置
 ├─ 事务：插入 user message、插入 run(queued)、sessions.status=queued
 ├─ 返回 {runId}
 └─ runner.enqueue(runId)
      ├─ 并发池未满 → start；否则保持 queued（emit run_status）
      └─ start:
          1. snapshot(before)
          2. adapter.buildCommand（首轮 --session-id；ready=1 则 --resume）
          3. spawn(detached:true, cwd=workspace, env, uid=node)
          4. runs.status=running, pid；emit run_status
          5. stdout 逐行 → adapter.parseLine → bus.publish（落库+广播）
             * 首个 system/init → sessions.cli_session_ready=1
             * Write/Edit 类 tool_use → emit file_change
          6. stderr 缓冲末 50 行
          7. 退出：
             - exit 0 且有 result → completed
             - 被 cancel → cancelled
             - 超时 → timeout
             - resume 错误 → 走重建流程（见 06-errors #9）
             - 其它 → failed，emit error（含 stderr 摘要）
          8. snapshot(after) → diff → runs.changed_files；emit file_change(final)
          9. 写 assistant message（汇总 text）；sessions.status=idle|error；emit run_status
          10. 释放锁，调度队列中的下一个
```

## 3. 并发与锁

- 会话锁：内存 `Map<sessionId, runId>` + 数据库 `runs.status in (queued,running)` 双重校验。
- 全局并发：计数器 `running < MAX_CONCURRENT_RUNS`，超出入队 FIFO。
- 进程组：`detached:true`，取消时 `process.kill(-pid,'SIGTERM')`，3s 后 `SIGKILL`。
- 超时：总时长 `RUN_TIMEOUT_MS` + 空闲 `RUN_IDLE_TIMEOUT_MS`（每次 stdout 重置）。

## 4. SSE 广播

- 每会话一个订阅者集合 `Map<sessionId, Set<Reply>>`。
- 连接建立：读取 `Last-Event-ID`（或 `?after=`）→ 补发 `seq > after` → 加入订阅集合（补发与加入之间用同步段避免丢事件）。
- 心跳：15s 一次 `:\n\n`。
- 响应头：`Content-Type: text/event-stream`、`Cache-Control: no-cache`、`X-Accel-Buffering: no`。
- 连接断开立即移除订阅者，不影响 run。

## 5. 文件访问安全

```ts
safeResolve(root, rel): string  // path.resolve(root, rel)，必须以 root + sep 开头，否则抛 400
```
- 过滤目录：`.git` `node_modules` `__pycache__` `.claude`。
- 预览限制：文本 ≤1MB，其余提示下载。
- 上传：文件名清洗（去路径、控制字符），同名自动加序号，大小限制。
- HTML 预览：前端 `iframe sandbox="allow-scripts"`，后端 raw 接口加 `Content-Security-Policy: sandbox`。

## 6. 启动流程

1. 读取并校验配置（缺失凭据 → health 标红，仍可启动）。
2. 创建数据目录，初始化 DB（迁移）。
3. `recovery`：所有 queued/running run → interrupted；sessions → interrupted/idle；写 system 消息。
4. CLI 自检：`<cli> --version`，失败 → 退出码 1。
5. 注册路由、托管 `web/dist`、监听端口。
