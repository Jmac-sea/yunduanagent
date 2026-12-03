# 01 · 技术栈与工程结构

> 对齐现有骨架（`server/*.js`、`web/src/*.jsx`、根 `package.json` 为 ESM）。**不引入 TypeScript**：省去构建步骤，降低 120 分钟内的出错面；类型通过 JSDoc 注释在 `shared/events.js` 中说明。

## 1. 技术栈（锁定）

| 层 | 选型 | 版本约束 | 备注 |
|---|---|---|---|
| 运行时 | Node.js | 22 LTS | 镜像 `node:22-bookworm-slim`（骨架当前为 `node:22-slim`，M0 切换）|
| 语言 | JavaScript（ESM）+ JSDoc | `"type":"module"` | 无编译步骤 |
| 后端框架 | Fastify | 5.x | `@fastify/static` `@fastify/multipart` |
| 数据库 | SQLite | `better-sqlite3` 11.x | WAL，同步 API |
| 实时 | SSE | 原生 | 会话级，`Last-Event-ID` |
| 打包下载 | `archiver` | 7.x | zip 流 |
| 日志 | `pino`（Fastify 内置）| | 脱敏 |
| 校验 | `zod` | 3.x | 请求体校验 |
| 前端 | React 18 + Vite 5 | | SPA，`web/dist` 由后端托管 |
| 样式 | Tailwind CSS | 3.x | |
| 前端库 | `react-markdown` `remark-gfm` `highlight.js` `lucide-react` `zustand` | | |
| 测试 | Vitest | 2.x | 后端单测/集成；前端少量组件测试 |
| 冒烟 | `scripts/smoke.mjs` | | 对运行中的服务做端到端 |
| Agent CLI | Claude Code | 锁定 `2.1.335`（骨架已锁）| |
| 容器 | Docker + Compose v2 | | 单服务、单卷 `./data:/data` |

## 2. Agent CLI 与模型接入

- **命令**：`claude -p "<prompt>" --output-format stream-json --verbose --dangerously-skip-permissions --model $MODEL_NAME [--session-id <uuid> | --resume <uuid>]`
- **运行身份**：非 root（`USER node`），`HOME=/data/agent-home`，`cwd=/data/workspaces/<sessionId>`。
- **配置命名（决策）**：应用统一使用协议中立的 `MODEL_API_BASE_URL / MODEL_API_KEY / MODEL_NAME`；`scripts/entrypoint.sh` 与 adapter 将其映射为 CLI 所需变量（`ANTHROPIC_BASE_URL / ANTHROPIC_AUTH_TOKEN / ANTHROPIC_MODEL`）。理由：平台协议未知，若需加转换代理，CLI 指向本地代理而上游地址仍保留在 `MODEL_*`。
- **协议探测（M0 必做，由人执行 curl，AI 编程工具不得调用该 API）**：
  1. `POST {BASE}/messages`（Anthropic 格式）可用 → 直连。
  2. 仅 `POST {BASE}/chat/completions`（OpenAI 格式）可用 → 容器内启动协议转换代理（`proxy/`，≤150 行，Anthropic→OpenAI），CLI 指向 `http://127.0.0.1:8787`。
  3. 代理方案不稳定 → 新增 `adapters/opencode.js`，`AGENT_PROVIDER=opencode`。
- **适配器接口**（`server/adapters/types.js` JSDoc）：
  ```js
  /** @typedef {{ name:string,
   *   buildCommand(ctx):{cmd:string,args:string[],env:object},
   *   parseLine(line:string):NormalizedEvent[],
   *   isResumeError(stderr:string):boolean }} AgentAdapter */
  ```

## 3. 目录结构

```
cloud-agent-workbench/
├── AGENT.md                    # 题目要求 + 规范入口
├── agents/                     # 规范（SDD 唯一来源）
├── docs/PLAN.md                # 设计背景
├── server/
│   ├── index.js                # 入口：配置→DB→recovery→CLI 自检→路由→监听
│   ├── config.js               # 环境变量读取与校验
│   ├── db.js                   # SQLite 初始化 + 迁移执行
│   ├── migrations/001-init.sql
│   ├── sessions.js             # 会话/消息/run 的数据访问与业务
│   ├── runner.js               # 会话锁、并发池、spawn、超时、取消、状态机
│   ├── stream.js               # 事件落库 + SSE 广播 + 补发
│   ├── files.js                # 目录树/预览/上传/zip + safeResolve
│   ├── snapshot.js             # 工作区快照与 diff
│   ├── recovery.js             # 启动回收
│   ├── errors.js               # AppError + classifyError + 脱敏
│   ├── routes/                 # health.js sessions.js messages.js files.js events.js
│   ├── adapters/               # types.js claude.js (opencode.js 可选)
│   └── test/                   # *.test.js + fixtures/fake-claude.mjs
├── web/
│   ├── index.html  vite.config.js  tailwind.config.js
│   └── src/                    # main.jsx App.jsx api.js store.js components/
├── shared/events.js            # 归一化事件 JSDoc 与常量
├── proxy/                      # （仅在需要协议转换时）
├── demo-materials/             # sales.csv  meeting-notes.md
├── scripts/                    # entrypoint.sh  smoke.mjs
├── data/                       # 运行时数据（不入库）
├── Dockerfile  docker-compose.yml  .env.example  README.md
```

## 4. 环境变量

| 变量 | 默认 | 说明 |
|---|---|---|
| `PORT` | 3000 | 服务端口 |
| `DATA_DIR` | `/data` | 数据根目录（本地开发设 `./data`）。含 `db/` `workspaces/` `agent-home/` |
| `MODEL_API_BASE_URL` | — | 必填 |
| `MODEL_API_KEY` | — | 必填，永不返回前端、永不入日志 |
| `MODEL_NAME` | — | 必填（本项目：`linext-5.3-luna`）|
| `AGENT_PROVIDER` | `claude-code` | `claude-code` \| `opencode` |
| `MAX_CONCURRENT_RUNS` | 3 | 全局并发上限 |
| `RUN_TIMEOUT_MS` | 600000 | 单轮总超时 |
| `RUN_IDLE_TIMEOUT_MS` | 180000 | 无输出超时 |
| `MAX_UPLOAD_BYTES` | 52428800 | 单文件上限 |
| `LOG_LEVEL` | info | |

`.env.example` 只含占位符。**骨架中的 `WORKSPACE_ROOT`、`ANTHROPIC_*` 在 M0 统一替换为上表命名。**

## 5. 骨架需修正项（M0 清单）

| 问题 | 位置 | 修正 |
|---|---|---|
| 以 root 运行，Claude Code 拒绝 root 下使用 `--dangerously-skip-permissions` | Dockerfile | `USER node`，目录 `chown node:node` |
| CLI 历史挂 `/root/.claude`；**SQLite 未持久化** | docker-compose.yml | 单卷 `./data:/data`，`HOME=/data/agent-home` |
| 缺少 python 数据分析工具链 | Dockerfile | 装 `python3 python3-pip` + `pandas openpyxl pypdf python-docx matplotlib` |
| `web/dist` 构建依赖宿主 | Dockerfile | 多阶段：build 阶段构建前端 |
| 配置变量命名不一致 | .env.example / README | 统一为 `MODEL_*` |
