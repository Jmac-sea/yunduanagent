# 09 · 里程碑计划（路线图）

总时长 120 分钟，**风险优先**：先打通「CLI → 事件 → 浏览器」这条最脆弱的主链路，再补外围。每个里程碑：目标 → 任务 → 测试 → 验收 → 提交。完成后在本文件勾选。

```
M0 环境&协议 ─► M1 数据层 ─► M2 Runner核心 ─► M3 会话API+SSE+异常 ─► M4 文件API
   10'            10'           20'              15'                    10'
                                                                       │
        M8 README+提交 ◄─ M7 演示+证据 ◄─ M6 Docker+集成 ◄─ M5 前端 ◄──┘
            10'              10'             10'            25'
```

---

## 分支与合并节奏

所有里程碑**只在 `develop`（及其 `feat/* fix/*`）开发**；里程碑通过验收后 `develop → main`（`--no-ff`）；仅在最终交付（M8）及关键可演示节点执行 `main → release`（`--ff-only`），`release` 不接受任何直接提交。**每个里程碑及其中每个小节点（表格中的一项任务完成即算）都要提交并立即 push 到 `develop`，不攒推送。**紧急缺陷走 `hotfix/*`（从 `main` 切出）。详见 [GIT_COMMIT_CONVENTION.md](GIT_COMMIT_CONVENTION.md) §3。

---

## M0 · 环境与协议探测（10')

**目标**：确定模型 API 协议与 CLI 命令可用；修正骨架已知问题。

| # | 任务 | 说明 |
|---|---|---|
| 1 | 人工 curl 探测协议 | 对 `MODEL_API_BASE_URL` 分别试 `/messages`（Anthropic）与 `/chat/completions`（OpenAI），记录结论到 `docs/evidence/protocol.md`。**由人执行，AI 编程工具不得调用该 API** |
| 2 | 按结论选路径 | 直连 / 本地转换代理 / OpenCode（见 01-tech-stack §2）|
| 3 | 修正骨架（01-tech-stack §5） | Dockerfile 非 root + 多阶段 + python 工具链；compose 单卷；`.env.example` 与 README 配置名改 `MODEL_*` |
| 4 | 安装依赖与脚本 | 根 `package.json` 加依赖与 `test`/`lint`/`smoke`/`build:web` 脚本 |
| 5 | 本地手动跑通 | 宿主或容器中 `claude -p "回复 ok" --output-format stream-json --verbose`，确认出现 `system/assistant/result` 事件；再试一次 `--resume` |

**测试**：手动命令输出保存 `docs/evidence/cli-smoke.txt`。
**验收**：
- [ ] 协议结论已记录，路径已选定
- [ ] CLI 真实返回 stream-json 且 `--resume` 可续接
- [ ] 骨架修正项全部完成，`docker build` 可通过
**提交**：`build(docker): 非 root 运行并改为单卷持久化`、`chore(deps): 安装服务端依赖与脚本`

---

## M1 · 数据层（10'）

**目标**：SQLite 初始化、迁移、数据访问函数。依据 [03-database.md](03-database.md)。

| # | 任务 | 文件 |
|---|---|---|
| 1 | 配置加载与校验 | `server/config.js` |
| 2 | 迁移机制 + 001 建表 | `server/db.js` `server/migrations/001-init.sql` |
| 3 | 会话/消息/run/事件 CRUD | `server/sessions.js`（含事务封装）|
| 4 | 启动回收 | `server/recovery.js` |

**测试**：T-DB-INIT、T-DB-CASCADE（Vitest，内存库或临时目录）。
**验收**：
- [ ] 迁移幂等，重复启动不报错
- [ ] 唯一活跃 run 索引阻止同会话两个活跃 run
- [ ] 删会话级联清理
**提交**：`feat(db): 新增 SQLite 初始化与迁移`、`feat(session): 实现会话与 run 数据访问`

---

## M2 · Runner 核心（20'·最高风险）

**目标**：能拉起 CLI、解析事件、落库、归一化；先用 fake CLI 打通，再接真实 CLI。依据 [02-architecture.md](02-architecture.md)、[04-api.md](04-api.md) §3–4。

| # | 任务 | 文件 |
|---|---|---|
| 1 | 归一化事件定义 | `shared/events.js` |
| 2 | Claude 适配器：buildCommand / parseLine / isResumeError | `server/adapters/claude.js` `types.js` |
| 3 | 错误分类与脱敏 | `server/errors.js` |
| 4 | 快照与 diff | `server/snapshot.js` |
| 5 | 事件总线：先落库拿 seq 再广播（暂无 HTTP）| `server/stream.js` |
| 6 | Runner：spawn、逐行解析、状态机、assistant 消息汇总 | `server/runner.js` |
| 7 | fake CLI 与测试夹具 | `server/test/fixtures/fake-claude.mjs` |

**测试**：T-ADAPTER-MAP、T-ADAPTER-BADLINE、T-ERR-CLASSIFY、T-RUN-OK（fake）；然后用真实 CLI + 真实模型跑**一次**极短任务（如「创建 hello.txt」），确认文件生成、事件落库。
**验收**：
- [x] fake 场景全部通过
- [x] 真实 CLI 一轮任务：事件完整落库，`changed_files` 正确
- [x] 首轮用 `--session-id`，ready=1 后用 `--resume`；二轮能记住上文

> 证据：[docs/evidence/m2-runner.md](../docs/evidence/m2-runner.md)（真实 CLI 两轮：创建 hello.txt + 续问「刚才创建的文件名」）。
> 实现说明：M2 交付 `server/stream.js` 负责「先落库拿 seq 再广播」，广播目标为 `server/bus.js`
> 的订阅者注册表；M3 的 SSE 路由直接订阅 bus，二者分工见 02-architecture.md §4。
**提交**：`feat(runner): 拉起 CLI 并归一化事件`、`feat(sse): 事件先落库再广播`、`test(runner): 新增 fake CLI 与单测`

> 若 M2 超时：砍掉 thinking 事件展示与 usage 统计，保证 text/tool_use/tool_result/result/error 五类可用。

---

## M3 · 会话 API + SSE + 异常处理（15'）

**目标**：HTTP 层完整可用，异常规范落地。依据 [04-api.md](04-api.md)、[06-errors.md](06-errors.md)。

| # | 任务 | 文件 |
|---|---|---|
| 1 | 入口：配置→DB→recovery→CLI 自检→监听；统一错误处理 | `server/index.js` |
| 2 | health / sessions / messages / cancel 路由 | `server/routes/*.js` |
| 3 | SSE 路由：补发 + 实时 + 心跳 | `server/routes/events.js` |
| 4 | runner 补全：会话锁、并发队列、取消（进程组）、超时、resume 回退 | `server/runner.js` |
| 5 | `GET /sessions/:id?withEvents=1` | `routes/sessions.js` |

**测试**：T-RUN-CANCEL、T-RUN-TIMEOUT、T-RUN-QUEUE、T-RUN-FAIL、T-RESUME-FALLBACK、T-RECOVERY、T-API-409、T-API-NOCRED、T-SSE-REPLAY。
**验收**：
- [ ] 用 curl 能完成「建会话→发消息→SSE 看到事件→completed」
- [ ] 取消后无残留子进程
- [ ] 模拟重启后 running 变 interrupted，可继续发送
**提交**：`feat(session): 会话与消息路由`、`feat(sse): 断线补发与心跳`、`feat(runner): 会话锁、队列、取消与超时`、`feat(server): 启动恢复与错误处理`

---

## M4 · 文件 API（10'）

**目标**：目录树、预览、上传、下载、zip、删除会话清理。

| # | 任务 | 文件 |
|---|---|---|
| 1 | `safeResolve`、噪音目录过滤 | `server/files.js` |
| 2 | files / content / raw / download / archive / upload 路由 | `server/routes/files.js` |
| 3 | 会话删除：先终止再清理目录 | `routes/sessions.js` |

**测试**：T-FILE-TRAVERSAL、T-FILE-PREVIEW、T-UPLOAD-LIMIT、T-ARCHIVE、T-SESSION-DELETE。
**验收**：
- [ ] 穿越路径一律 400
- [ ] 上传的文件位于 `uploads/`，Agent 可读
- [ ] zip 可正常解压且内容正确
**提交**：`feat(files): 目录树、预览与下载`、`feat(files): 上传与 zip 打包`

> **后端到此完整**。此时应能纯 curl 走通全部核心流程，作为前端的契约基线。

---

## M5 · 前端（25'）

**目标**：三栏工作台。依据 [05-frontend.md](05-frontend.md)。分三步，每步可独立演示：

| 步 | 任务 | 时间 |
|---|---|---|
| 5a | Vite+React+Tailwind 脚手架；`api.js`；Zustand store；`SessionList` + `HealthBar`；新建/切换/重命名/删除会话 | 7' |
| 5b | `ChatView` + `RunBlock` + `ToolCard` + `Composer`；SSE 订阅、去重、重连；发送/停止；409 提示；历史回放 | 10' |
| 5c | `FileTree` + `Previewer`（md / html iframe / csv / 代码 / 图片）；上传；下载 zip；成果芯片联动；`file_change` 自动刷新 | 8' |

**测试**：T-WEB-BUILD；手动：对照 07-testing §4 前 3 项。
**验收**：
- [x] 浏览器中完成一次完整任务并看到工具卡片
- [x] 刷新页面后历史与进行中的任务恢复
- [x] HTML 成果可在右栏实时预览，md 报告可渲染
**提交**：`feat(web): 会话列表与健康状态`、`feat(web): 对话流与工具卡片`、`feat(web): 文件树与成果预览`

> 验证记录见 [docs/evidence/m5-frontend.md](../docs/evidence/m5-frontend.md)。

> 若 M5 超时的砍线顺序：CSV 表格 → 回到底部按钮 → 非当前会话轮询 → 深色适配（保留 md/html/代码/图片预览与上传/下载）。

---

## M6 · Docker 与集成（10'）

**目标**：容器内全流程可用。依据 [08-delivery.md](08-delivery.md) §2。

| # | 任务 |
|---|---|
| 1 | `scripts/entrypoint.sh`（HOME、`.claude.json`、变量映射）|
| 2 | Dockerfile 最终化（多阶段、python 工具链、USER node、HEALTHCHECK、CMD 切到真实 server）|
| 3 | `scripts/smoke.mjs` 并接入 `npm run smoke` |
| 4 | `docker compose up --build` 后跑 smoke；`docker compose restart` 后验证持久化 |

**测试**：T-DOCKER、T-E2E-SMOKE、T-PERSIST。
**验收**：
- [ ] 从全新 clone + `.env` 起得来，`docker compose ps` 为 healthy
- [ ] 容器内 Agent 能执行 `python3 -c "import pandas"`
- [ ] 重启后会话、文件、事件仍在，被打断的 run 标 interrupted
**提交**：`build(docker): 多阶段构建与入口脚本`、`test(server): 新增端到端冒烟脚本`

---

## M7 · 演示与验证证据（10'）

**目标**：按 [08-delivery.md](08-delivery.md) §5–6 执行并留证。

| # | 任务 |
|---|---|
| 1 | 生成 `demo-materials/sales.csv`、`meeting-notes.md`、`DEMO-SCRIPT.md` |
| 2 | 执行场景 A（含追问）与场景 B（含追问、下载），中途刷新页面、切换会话 |
| 3 | 异常演示：409、停止、错 key（临时改 env 后恢复）|
| 4 | 按 E1–E10 收集到 `docs/evidence/` |

**验收**：
- [ ] E1–E10 齐全
- [ ] 手动验收清单（07-testing §4）全部勾选
**提交**：`docs(docs): 补充演示材料与验证证据`

---

## M8 · README 与提交（10'）

| # | 任务 |
|---|---|
| 1 | 完成 README（08-delivery §3 九章）；更新 `docs/PLAN.md` 与实现不一致处 |
| 2 | 凭据自检：`git grep -nE "exam_"` 与全历史扫描为空 |
| 3 | 创建公开仓库并推送；另目录 clone 后按 README 复验 |

**验收**：
- [ ] 公开仓库可访问，README 完整含已知限制
- [ ] 从零 clone 能按 README 启动
- [ ] 仓库中无任何凭据
**提交**：`docs: 完善 README 与已知限制`

---

## 进度看板

| 里程碑 | 状态 | 实际用时 | 备注 |
|---|---|---|---|
| M0 环境&协议 | ✅ | ~10' | 协议探测见 `docs/evidence/protocol.md` |
| M1 数据层 | ✅ | ~10' | 迁移与数据访问，21 个单测 |
| M2 Runner 核心 | ✅ | ~25' | 真实 CLI 两轮通过，见 `docs/evidence/m2-runner.md` |
| M3 会话 API+SSE+异常 | ✅ | ~15' | HTTP/SSE/统一错误处理，见 `docs/evidence/` |
| M4 文件 API | ✅ | ~10' | 目录树、预览、上传、zip、删除清理 |
| M5 前端 | ✅ | ~30' | 三栏工作台，见 `docs/evidence/m5-frontend.md` |
| M6 Docker+集成 | ✅ | ~10' | 镜像与容器验证见 `docs/evidence/docker-integration.md` |
| M7 演示+证据 | ✅ | ~10' | 演示材料见 `demo-materials/`，证据见 `docs/evidence/final-verification.md` |
| M8 README+提交 | ✅ | ~10' | README、凭据自检、分支同步 `develop → main → release` |

## 风险与兜底

| 风险 | 触发信号 | 兜底 |
|---|---|---|
| 平台协议非 Anthropic | M0 curl 探测 | 本地转换代理 → OpenCode 适配器 |
| 真实 CLI 事件与预期不符 | M2 真实跑一轮 | 以真实输出样本修正 `parseLine`，样本存入 `test/fixtures` |
| 额度消耗过快 | 用量接近 \$7 | 之后只用 fake CLI 测试，真实模型仅留给演示 |
| 时间落后 | 任一里程碑超时 >50% | 按各里程碑的砍线顺序裁剪，保证 M6–M8 不被挤掉 |
| 容器内权限/目录写入失败 | M6 启动报 EACCES | 入口脚本 chown；README 说明 `data/` 权限 |
