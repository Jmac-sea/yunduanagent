# 云端 Agent 助手工作台 · 技术方案（定稿）

> TalkingData · AI Agent 研发岗 线上笔试
> 版本：v2.0（合并定稿，取代 v1.0）
> 约束：120 分钟、单用户、真实 Agent CLI、Docker 交付、公开仓库

---

## 1. 题目理解

题目要回答三个问题：

1. **怎么把终端里的 Agent CLI 变成浏览器里的产品？** → 服务端编排 CLI 子进程。
2. **用户怎么知道 Agent 在干什么？** → 结构化事件流 + 工具调用卡片。
3. **工作怎么延续？** → 会话即工作目录、CLI 原生续接、事件落库可回放、重启可恢复。

### 1.1 需求拆解

| 题目原话 | 功能要求 |
|---|---|
| 新建会话，请助手开发小工具 | 会话 CRUD、工作目录隔离、代码任务 |
| 执行时用户能了解进展 | 流式事件、工具调用可视化 |
| 查看和获取成果 | 文件树、预览（MD / HTML / 代码 / CSV / 图片）、单文件与 zip 下载 |
| 提出修改意见，助手继续 | 多轮续接（`--resume`）|
| 另开会话上传材料分析整理 | 文件上传、多会话并行、数据分析工具链 |
| 关闭页面后回来继续 | 持久化 + SSE 断点补发 |
| 异常情况由你设计 | 显式错误边界（§8） |

### 1.2 非目标（主动不做）

多用户/鉴权、实时协作、水平扩展、公网部署/HTTPS、移动端适配、强沙箱（gVisor/Firecracker）。

---

## 2. 技术选型

### 2.1 Agent CLI：Claude Code（主）+ 适配层边界

| CLI | 无头模式 | 结构化流 | 续接 | 协议 | 结论 |
|---|---|---|---|---|---|
| **Claude Code** | `-p` | `--output-format stream-json --verbose` | `--session-id` / `--resume` | Anthropic Messages | **选用** |
| OpenCode | `run` | `--format json` | `--session` | OpenAI / Anthropic 均可 | 协议不匹配时的备选 |
| Codex | `exec --json` | JSONL | `exec resume` | 主推 Responses | 不选 |

理由：无头执行、结构化事件、会话续接三项齐全；事件模型区分 thinking / text / tool_use / tool_result，最适合还原执行过程。

**协议风险兜底**（开考前 5 分钟用 curl 确认平台协议）：

- 平台支持 Anthropic `/v1/messages` → 直连（`ANTHROPIC_BASE_URL` + `ANTHROPIC_AUTH_TOKEN` + `ANTHROPIC_MODEL`）。
- 只有 OpenAI `/v1/chat/completions` → 同容器内起 Claude Code Router 做协议转换；若不顺利，切 OpenCode 适配器。
- 后端只依赖归一化事件（§5.4），换 CLI 只需重写 `adapters/*.ts`，前端零改动。

### 2.2 技术栈

| 层 | 选型 | 理由 |
|---|---|---|
| 前端 | React + TypeScript + Vite + Tailwind | 开发快，构建产物由后端静态托管，无跨域 |
| 前端组件 | `react-markdown` + `remark-gfm`、`highlight.js`、`lucide-react` | 报告渲染、代码高亮、图标 |
| 后端 | Node 22 + TypeScript + Fastify | 与 CLI 同生态，`child_process` 直接编排；SSE 简单 |
| 上传 / 打包 | `@fastify/multipart`、`archiver` | 多文件上传、zip 下载 |
| 存储 | SQLite（`better-sqlite3`，WAL）| 单用户无需外部 DB，单文件随卷持久化 |
| 实时 | SSE（会话级 + `Last-Event-ID`）| 单向推送足够，浏览器原生自动重连补发 |
| 容器 | `node:22-bookworm-slim` + Compose | 避开 Alpine/musl 原生模块问题 |
| 容器内工具链 | `git` `ripgrep` `jq` `python3` + `pandas` `openpyxl` `pypdf` `python-docx` `matplotlib` | 让 Agent 能直接处理 Excel/CSV/PDF/Word 并出图出报告 |

---

## 3. 总体架构

```
┌───────────────────────────────────────────────────────────────┐
│ 浏览器： 会话列表 │ 对话流 + 工具卡片（SSE 实时） │ 文件树 + 预览 │
└───────────────────────────────────────────────────────────────┘
            │ REST                         │ SSE  GET /api/sessions/:id/events
            ▼                              ▼
┌───────────────────────────────────────────────────────────────┐
│ Node 服务（Fastify，单进程，同时托管前端静态文件）             │
│  routes/sessions.ts   会话 / 消息 CRUD                         │
│  services/runner.ts ★ 会话锁、spawn、超时、取消、进程组         │
│  adapters/claude.ts   CLI 参数拼装 + 原始事件 → 归一化事件       │
│  services/bus.ts      先落库(seq) 再广播；断线补发               │
│  routes/files.ts      目录树、预览、上传、下载、zip              │
│  db.ts                SQLite：sessions/messages/runs/events     │
└───────────────────────────────────────────────────────────────┘
            │ spawn (USER node, detached)          │ 卷 ./data:/data
            ▼                                      ▼
  claude -p ... cwd=/data/workspaces/<id>     /data/db/  /data/workspaces/  /data/agent-home/
```

---

## 4. 关键设计决策

### 4.1 不自研 Agent 循环，CLI 当运行时
服务端不做工具调度、上下文管理，只负责「拉起进程 → 读事件 → 转 UI 语言 → 落库」。
代价：受 CLI 事件格式约束 → 锁定 CLI 版本 + 归一化层吸收变化。

### 4.2 每轮一个短生命周期进程，会话历史交给 CLI
每条用户消息拉起一个 `claude` 进程，跑完退出。
- 首轮：`--session-id <uuid>`；收到 `system/init` 事件后标记 `cli_session_ready=1`。
- 后续轮：**只传** `--resume <uuid>`。
- 首轮失败（如 401，CLI 未建会话）：下一轮仍按首轮处理，避免 `No conversation found`。

完整命令：
```bash
claude -p "<prompt>" \
  --output-format stream-json --verbose \
  --dangerously-skip-permissions \
  --model "$ANTHROPIC_MODEL" \
  [--session-id <uuid> | --resume <uuid>]
# cwd = /data/workspaces/<sessionId>,  HOME = /data/agent-home,  以 node 用户运行
```
代价：每轮约 1s 启动开销；`HOME` 必须是持久卷。收益：崩溃/超时只影响当前轮，故障隔离清晰。

### 4.3 会话即工作目录
`/data/workspaces/<sessionId>/` 为 CLI 的 cwd。上传材料放 `uploads/`，Agent 产出放其余位置。「成果」就是目录里的真实文件。代价：不能跨会话共享文件（单用户可接受，更安全）。

### 4.4 事件先落库再推送
CLI 每输出一行 → 归一化 → 写 `events` 拿自增 `seq` → 广播。SSE 重连带 `Last-Event-ID` 补发。**进程不随浏览器断开而中止。**

### 4.5 会话级互斥 + 全局并发上限
同会话同时只允许 1 个 run（再提交返回 409 并在 UI 提示）；不同会话并行，全局上限 `MAX_CONCURRENT_RUNS=3`，超出排队并显示「排队中」。

### 4.6 不自动重试付费请求
模型调用有成本，401/429/5xx 一律不自动重试，展示可读错误，重试权交给用户。

---

## 5. 数据与存储

### 5.1 目录（单卷 `./data:/data`）

```
/data/
├── db/workbench.db           # SQLite
├── agent-home/               # CLI 的 HOME（.claude/ 会话历史、.claude.json 预置配置）
└── workspaces/<sessionId>/
    ├── uploads/              # 用户上传材料
    └── ...                   # Agent 产出
```

### 5.2 表结构

```sql
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE sessions (
  id                TEXT PRIMARY KEY,
  title             TEXT NOT NULL,             -- 首条消息自动截取，可改名
  status            TEXT NOT NULL DEFAULT 'idle', -- idle | queued | running | error | interrupted
  cli_provider      TEXT NOT NULL DEFAULT 'claude-code',
  cli_session_id    TEXT NOT NULL,             -- 预生成 UUID
  cli_session_ready INTEGER NOT NULL DEFAULT 0,-- 1 = 可以 --resume
  last_preview      TEXT,
  archived          INTEGER NOT NULL DEFAULT 0,
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL
);

CREATE TABLE messages (                         -- 人看的对话快照
  id          TEXT PRIMARY KEY,
  session_id  TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  run_id      TEXT,
  role        TEXT NOT NULL,                    -- user | assistant | system
  content     TEXT NOT NULL,
  attachments TEXT,                             -- JSON：本轮附带的上传文件
  created_at  INTEGER NOT NULL
);
CREATE INDEX idx_msg_session ON messages(session_id, created_at);

CREATE TABLE runs (                             -- 每轮执行
  id            TEXT PRIMARY KEY,
  session_id    TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  status        TEXT NOT NULL,                  -- queued | running | completed | failed | cancelled | timeout | interrupted
  pid           INTEGER,
  exit_code     INTEGER,
  error         TEXT,
  changed_files TEXT,                           -- JSON：本轮新增/修改文件
  usage         TEXT,                           -- JSON：耗时 / tokens / cost
  started_at    INTEGER,
  finished_at   INTEGER,
  created_at    INTEGER NOT NULL
);
CREATE INDEX idx_runs_session ON runs(session_id, created_at);

CREATE TABLE events (                           -- 机器重放的事件
  seq        INTEGER PRIMARY KEY AUTOINCREMENT, -- SSE id
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  run_id     TEXT NOT NULL,
  type       TEXT NOT NULL,
  payload    TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_events_session ON events(session_id, seq);
```

职责划分：`messages` 用于快速渲染对话；`events` 按 `run_id` 分组还原每轮的工具卡片，并支撑 SSE 补发；`runs` 承载状态机、成果清单与重启恢复。

### 5.3 本轮成果识别
- 执行中：监听 `Write` / `Edit` / `NotebookEdit` 的 tool_use，推送 `file_change`，前端即时刷新文件树。
- 结束后：对比 run 前后工作区快照（路径 + mtime + size），写入 `runs.changed_files`，在回答底部显示成果芯片。

### 5.4 归一化事件

| 类型 | 来源 | UI |
|---|---|---|
| `run_status` | runner 状态机 | 顶部状态条 / 会话圆点 |
| `thinking` | assistant thinking block | 折叠灰块 |
| `text` | assistant text block | 正文 Markdown |
| `tool_use` | assistant tool_use | 工具卡片（工具名 + 参数摘要，运行中呼吸动画）|
| `tool_result` | user tool_result | 卡片展开内容（默认截断 20 行）|
| `file_change` | Write/Edit 推断 + 结束 diff | 文件树刷新 / 成果芯片 |
| `result` | result 事件 | 耗时、tokens、cost |
| `error` | is_error / 非零退出 / 超时 | 红色错误块 + 建议 + stderr 摘要 |

---

## 6. 接口设计

### 6.1 REST

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/health` | 服务状态、CLI 版本、模型名、凭据是否已配置（不返回 key）|
| GET | `/api/sessions` | 列表（状态、摘要、更新时间）|
| POST | `/api/sessions` | 新建会话 + 创建工作目录 |
| GET | `/api/sessions/:id` | 详情 + 消息 + runs + 各 run 事件 |
| PATCH | `/api/sessions/:id` | 改名 / 归档 |
| DELETE | `/api/sessions/:id` | 先终止进程，再删记录与目录 |
| POST | `/api/sessions/:id/messages` | 发送消息（可带附件名），返回 `{runId}`；忙时 409 |
| POST | `/api/sessions/:id/cancel` | 中断当前 run |
| GET | `/api/sessions/:id/files` | 文件树（过滤 `.git` `node_modules` `__pycache__`）|
| GET | `/api/sessions/:id/files/content?path=` | 文本预览（≤1MB）|
| GET | `/api/sessions/:id/files/raw?path=` | 原始流（图片、HTML 预览）|
| GET | `/api/sessions/:id/files/download?path=` | 单文件下载 |
| GET | `/api/sessions/:id/archive` | 整个工作区 zip |
| POST | `/api/sessions/:id/upload` | 多文件上传到 `uploads/` |

### 6.2 SSE

```
GET /api/sessions/:id/events     Header: Last-Event-ID: <seq>（或 ?after=<seq>）
```
1. 补发 `seq > Last-Event-ID` 的事件；2. 转入实时广播；3. 每 15s 心跳注释；4. 设置 `X-Accel-Buffering: no`。
前端只要打开某会话就保持一条连接，切走关闭、切回重连，天然实现「切换 / 关闭页面后回来」不丢过程。

---

## 7. 前端交互

```
┌──────────┬─────────────────────────────┬──────────────────────┐
│ + 新建    │ 用户：帮我写个番茄钟…  📎    │ 📁 uploads/          │
│ ● 会话A   │ ▸ 思考（折叠）               │ 📄 index.html  ✨新增 │
│ ○ 会话B   │ 🔧 Write index.html  ✓      │ ─────────────────── │
│ ⚠ 会话C   │ 🔧 Bash  node test.js  ✓    │ [预览] [源码] [下载]  │
│          │ 助手：已完成…                │  <iframe 沙箱预览>    │
│ 模型/健康 │ 成果：index.html  style.css  │                      │
│          │ [📎][输入框……]   [发送/停止]  │ [上传] [下载 zip]     │
└──────────┴─────────────────────────────┴──────────────────────┘
```

- **左栏**：会话列表 + 状态圆点（运行 / 排队 / 完成 / 异常 / 中断）、改名、删除；底部显示 CLI 版本、模型、健康状态。
- **中栏**：消息 + 按 run 分组的工具卡片时间轴；回答底部成果芯片（点击右侧预览）；输入框支持拖拽上传；运行中「发送」变「停止」。
- **右栏**：文件树（区分上传材料 / 产出）；预览器：Markdown 渲染/源码、HTML `iframe sandbox="allow-scripts"`（不给 `allow-same-origin`）、代码高亮、CSV 表格、图片；其它二进制只提供下载。

---

## 8. 异常处理

| # | 场景 | 检测 | 处理 | 用户看到 |
|---|---|---|---|---|
| 1 | 同会话重复提交 | 会话锁 | 409，不排队 | 「上一轮还在执行，可等待或停止」|
| 2 | 并发达上限 | 全局计数 | 进入 queued | 「排队中」|
| 3 | 页面关闭 / 断网 | SSE 断开 | 后台继续跑并落库 | 回来自动补发全过程 |
| 4 | 主动中断 | cancel 接口 | `detached` 进程组，`kill(-pid,SIGTERM)`，3s 后 `SIGKILL` | 「已中断，文件已保留，可继续提问」|
| 5 | 单轮超时 | 10 分钟定时器 + 3 分钟无输出 | 同中断，状态 timeout | 「本轮超时已终止」|
| 6 | 服务 / 容器重启 | 启动时扫描 | 残留 running/queued → interrupted，释放锁 | 「服务重启导致中断，可继续对话」|
| 7 | 鉴权失败 401 | result.is_error / stderr | 不重试 | 「检查 .env 中的凭据」|
| 8 | 限流 429 / 上游 5xx | 同上 | 不重试 | 「稍后重试」+ 重试按钮 |
| 9 | `--resume` 失败 | stderr 匹配 | 重置 `cli_session_ready=0`，以新会话 + 近期对话摘要重跑一次（此为本地故障，未产生上游计费）| 系统提示「上下文已重建」|
| 10 | 进程异常退出 | 非零 exit | 保留 stderr 末 50 行 | 错误块 + 可展开诊断 |
| 11 | CLI 缺失 / 凭据缺失 | 启动自检 `claude --version` + env 检查 | CLI 缺失拒绝启动；凭据缺失时 health 标红、禁止发送 | 顶部横幅提示 |
| 12 | 路径穿越 / 超大上传 | `path.resolve` 前缀校验；50MB 上限；文件名清洗 | 拒绝 | 明确错误提示 |

原则：**失败必须可见、不自动重试付费请求、除当前轮外所有状态持久化。**

---

## 9. 部署与交付

### 9.1 环境变量（`.env.example`，仅占位）

```env
PORT=3000
DATA_DIR=/data
ANTHROPIC_BASE_URL=
ANTHROPIC_AUTH_TOKEN=
ANTHROPIC_MODEL=
MAX_CONCURRENT_RUNS=3
RUN_TIMEOUT_MS=600000
MAX_UPLOAD_MB=50
```

### 9.2 Dockerfile 要点（多阶段）

1. **build**：`npm ci` → 构建前端（Vite）与后端（tsc）。
2. **runtime**：`node:22-bookworm-slim`
   - `apt` 安装 `git ripgrep jq python3 python3-pip`，`pip` 安装 `pandas openpyxl pypdf python-docx matplotlib`；
   - `npm i -g @anthropic-ai/claude-code@<锁定版本>`；
   - 拷贝产物，`mkdir -p /data && chown -R node:node /data`；
   - **`USER node`**（Claude Code 拒绝 root 下使用 `--dangerously-skip-permissions`）；
   - `ENV HOME=/data/agent-home`；入口脚本预置 `~/.claude.json`（跳过首次引导）→ `claude --version` 自检 → `node dist/server.js`。

### 9.3 docker-compose.yml

```yaml
services:
  app:
    build: .
    ports: ["3000:3000"]
    env_file: .env
    volumes:
      - ./data:/data        # DB + 工作区 + CLI 历史，一个卷全覆盖
    restart: unless-stopped
```

启动：`cp .env.example .env` → 填凭据 → `docker compose up --build` → 访问 http://localhost:3000。

### 9.4 凭据安全
`.env`、`data/` 写入 `.gitignore`；代码无默认值；服务端永不向前端返回 key；提交前 `git grep` 自检。

### 9.5 已知限制（写入 README）
1. 单用户无鉴权，勿暴露公网。
2. 以容器为执行边界，Agent 拥有容器内完整权限。
3. 会话文件不跨会话共享。
4. 需平台提供 Anthropic 兼容接口；否则依赖协议转换层。
5. 单轮最长 10 分钟；Office/PDF 不内置在线预览（可下载，Agent 可解析）。
6. 首次构建需下载镜像与依赖，约 3–5 分钟。

---

## 10. 风险与预案

| 风险 | 概率 | 影响 | 预案 |
|---|---|---|---|
| 平台 API 非 Anthropic 协议 | 中 | 高 | Claude Code Router；再不行切 OpenCode 适配器 |
| root 运行导致 CLI 拒启 | 高（若忽略）| 高 | `USER node` |
| `stream-json` 缺 `--verbose` 报错 | 高（若忽略）| 高 | 命令固定带 `--verbose` |
| CLI 升级改事件字段 | 低 | 中 | 锁版本 + 归一化层 |
| CLI 首次运行交互引导 | 中 | 高 | 预置 `.claude.json` + skip-permissions |
| SSE 被代理缓冲 | 低 | 中 | `X-Accel-Buffering: no` |

---

## 11. 实施计划（120 分钟，风险优先）

| 时段 | 内容 | 交付物 |
|---|---|---|
| 0–10 | 获取凭据，curl 确认协议；容器内跑通一次 `claude -p` + `--resume` | 协议结论、命令可用 |
| 10–40 | 骨架 + SQLite + runner/adapter + 事件落库 + SSE | CLI 事件能到浏览器 |
| 40–55 | 会话 CRUD、锁、取消、超时、重启恢复、文件 API | 后端完整 |
| 55–85 | 前端三栏、工具卡片、文件树与预览、上传、停止 | 完整交互 |
| 85–100 | Dockerfile / Compose 实测全流程 + 异常路径 | 一键启动 |
| 100–120 | 跑两个演示、截图录屏、README、凭据自检、push | 可交付 |

---

## 12. 演示与验证

**演示 A：代码开发 + 后续修改**
会话 1：「做一个番茄钟单页工具（含统计）」→ 观察工具卡片 → 右侧 HTML 预览 → 追问「加暗色模式和导出 CSV」→ 同会话增量修改 → 预览确认。

**演示 B：日常材料 + 多会话 + 恢复**
会话 1 运行时新建会话 2，上传 `demo-materials/sales.csv` 与 `meeting-notes.md` →「清洗数据、汇总指标、出图并写 Markdown 报告」→ 中途切回会话 1、关闭并重开页面 → 进度完整恢复 → 追问「补一页按区域的对比」。

**验证证据**
1. 截图/录屏：上述全流程。
2. 多会话：两个工作目录 `ls -R` 互不干扰。
3. 持久化：刷新页面、`docker compose restart` 后会话、事件、文件仍在。
4. 异常：409 提示、停止生效、错误 key 报错展示、重启后 interrupted 提示。
5. 命令行：`docker compose ps`、容器内 `claude --version`、`/api/health` 输出。
6. 冒烟脚本 `scripts/smoke.sh`：health → 建会话 → 上传 → 发消息 → 等待完成 → 查文件。

---

## 附录 · 题目要求对应

| 要求 | 对应 |
|---|---|
| 真实 Agent CLI | §2.1、§4.1–4.2 |
| Docker + 浏览器入口 | §9 |
| 代码开发 / 日常工作 | §12 演示 A / B；§2.2 工具链 |
| 执行过程可见 | §5.4、§7 |
| 查看获取成果 | §5.3、§6.1、§7 |
| 后续交流 | §4.2 `--resume` |
| 多会话 / 关闭后回来 | §4.3–4.5、§6.2、§8 #3 #6 |
| 异常处理 | §8 |
| 凭据不入库 | §9.4 |
