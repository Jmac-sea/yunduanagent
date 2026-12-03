# 07 · 测试规范

## 1. 分层

| 层 | 工具 | 范围 | 是否消耗模型额度 |
|---|---|---|---|
| L1 单元 | Vitest | `safeResolve`、`classifyError`、`adapters/claude.parseLine`、`snapshot diff`、文件名清洗 | 否 |
| L2 集成 | Vitest + Fastify `inject` + **fake CLI** | 路由、DB、runner、SSE 补发、恢复 | 否 |
| L3 冒烟 | `scripts/smoke.mjs` 对运行中服务 | 真实 CLI + 真实模型的端到端 | **是（极少量）** |
| L4 手工验收 | 浏览器 | 两个演示场景 + 异常场景，截图/录屏留证 | 是 |

> 额度 \$10：L1/L2 全部使用 fake CLI，**真实模型只在 L3/L4 使用**，每次提示词保持短小。

## 2. Fake CLI

`server/test/fixtures/fake-claude.mjs`：按 `FAKE_SCENARIO` 环境变量输出预置的 stream-json 行并以指定退出码结束。场景：
`ok`（system→thinking→tool_use Write→tool_result→text→result）/ `slow`（每秒一行，用于取消与超时）/ `auth-error` / `rate-limit` / `resume-error` / `crash`（非零退出无 result）/ `garbage`（夹杂非 JSON 行）。
runner 通过 `CLI_BIN` 环境变量覆盖可执行路径，测试时指向 fake。

## 3. 用例清单（按里程碑归属）

| ID | 层 | 内容 | 里程碑 |
|---|---|---|---|
| T-DB-INIT | L2 | 迁移幂等；表与索引存在；唯一活跃 run 索引生效 | M1 |
| T-DB-CASCADE | L2 | 删会话级联删除 messages/runs/events | M1 |
| T-ADAPTER-MAP | L1 | 原始事件→归一化事件映射覆盖全部类型 | M2 |
| T-ADAPTER-BADLINE | L1 | 非 JSON 行不抛错 | M2 |
| T-ERR-CLASSIFY | L1 | 401/429/5xx 文本分类；key 脱敏 | M2 |
| T-RUN-OK | L2 | 一轮完整执行：状态流转、事件落库、assistant 消息、changed_files | M2 |
| T-RUN-CANCEL | L2 | 取消后进程组消失，状态 cancelled，锁释放 | M3 |
| T-RUN-TIMEOUT | L2 | 总超时/空闲超时触发，状态 timeout | M3 |
| T-RUN-QUEUE | L2 | 并发上限 1 时第二个会话 queued，前者结束后自动开始 | M3 |
| T-RUN-FAIL | L2 | crash 场景 failed，stderr 摘要入 error 事件 | M3 |
| T-RESUME-FALLBACK | L2 | resume-error 触发重建并成功 | M3 |
| T-RECOVERY | L2 | 预置 running 记录，重启后 interrupted 且可再次发送 | M3 |
| T-API-409 | L2 | 活跃时再发消息返回 409 | M3 |
| T-API-NOCRED | L2 | 无凭据时 503 | M3 |
| T-SSE-REPLAY | L2 | 带 Last-Event-ID 只补发后续事件；先补发后实时无丢失/重复 | M3 |
| T-FILE-TRAVERSAL | L1/L2 | `../`、绝对路径、符号链接逃逸被拒 | M4 |
| T-FILE-PREVIEW | L2 | 文本、过大、二进制三种响应 | M4 |
| T-UPLOAD-LIMIT | L2 | 超限 413；文件名清洗；同名自动编号 | M4 |
| T-ARCHIVE | L2 | zip 内容与工作区一致且排除噪音目录 | M4 |
| T-SESSION-DELETE | L2 | 运行中删除：先终止再清理目录 | M4 |
| T-WEB-BUILD | L3 | `npm run build:web` 成功；后端托管 `index.html` | M5 |
| T-E2E-SMOKE | L3 | health→建会话→发消息（真实模型）→等 completed→查文件 | M6 |
| T-DOCKER | L3 | `docker compose up --build` 后 health 为 healthy | M6 |
| T-PERSIST | L3 | `docker compose restart` 后会话、事件、文件仍在 | M6 |

## 4. 手工验收清单（M7 执行并留证）

- [ ] A：会话 1 开发工具 → 工具卡片实时出现 → 右栏预览 → 追问修改 → 预览更新
- [ ] B：会话 2 上传 `sales.csv`/`meeting-notes.md` → 分析 → 报告/图表 → 下载
- [ ] 会话 1 运行时切到会话 2 再切回，过程不丢
- [ ] 运行中刷新/关闭页面再打开，进度恢复并继续
- [ ] 点「停止」生效；同会话连发 409 提示；故意错 key 的错误展示
- [ ] `docker compose restart` 后一切仍在，被打断的 run 显示 interrupted

## 5. 命令

```bash
npm test               # L1 + L2（vitest run）
npm run lint           # node --check 全部源文件
npm run smoke          # L3，需服务已启动且 .env 有真实凭据
```
CI 非必需；提交前本地必须跑 `npm test && npm run lint`。
