# 云端 Agent 助手工作台 · 技术方案

> TalkingData · AI Agent 研发岗 线上笔试  
> 文档状态：方案定稿，待实施  
> 版本：v1.0

---

## 1. 题目理解

题目的核心不是「做一个聊天框」，而是回答三个问题：

1. **怎么把一个终端里的 Agent CLI 变成浏览器可以使用的产品？**
2. **用户怎么知道 Agent 正在干什么？**——执行过程必须可见。
3. **工作怎么延续？**——会话之间的隔离、关闭页面后的恢复、不同任务之间的切换。

题目还给了一条硬约束：**必须接入真实的 Agent CLI，并通过 Docker 交付**。这条约束决定了整个架构的形态——我们不是自己实现 Agent 循环，而是把 CLI 当作运行时来编排。

### 1.1 需求拆解

| 题目原话 | 拆解后的功能要求 |
|---|---|
| 新建一个会话，请助手开发一个小工具 | 会话 CRUD、工作目录隔离、代码类任务 |
| 助手执行任务时，用户能够了解进展 | 流式事件流、工具调用可视化 |
| 查看和获取它完成的成果 | 文件树、文件预览、打包下载 |
| 用户随后提出修改意见，助手能够继续 | 多轮续接、上下文保持 |
| 打开另一个会话，上传工作材料 | 文件上传、多会话并行 |
| 关闭页面后再次回来，仍能找到并继续 | 会话持久化、断线重连 |
| 如何处理异常情况，由你设计 | 需要显式设计错误边界 |

### 1.2 明确的非目标

题目写明「单用户使用即可，无需部署到公网」，因此以下内容**主动不做**，把时间投到体验上：

- 多用户注册、鉴权、权限体系
- 实时协作、多人同时编辑
- 水平扩展、负载均衡、分布式会话
- 公网部署、HTTPS 证书、域名
- 移动端适配（只保证桌面端可用）

---

## 2. 技术选型

### 2.1 Agent CLI 选型：Claude Code

候选方案对比：

| CLI | 无头模式 | 流式结构化输出 | 会话续接 | 本机可用性 | 结论 |
|---|---|---|---|---|---|
| **Claude Code** | `-p` | `--output-format stream-json` | `--session-id` / `--resume` | ✅ 已安装 2.1.335 | **选用** |
| Codex | `exec` | JSONL | 有 | 未安装 | 备选 |
| Gemini CLI | `-p` | JSON | 有限 | 未安装 | 不选 |
| 自研 Agent 循环 | — | — | — | — | 违背题目要求 |

**选 Claude Code 的理由：**

1. **三项能力齐全**：无头执行、结构化流式事件、按 UUID 续接会话，正好覆盖题目要求的「执行过程可见」和「工作可延续」。
2. **已验证可在 Docker 内运行**：`node:22-slim` 中 `npm i -g @anthropic-ai/claude-code@2.1.335` 后 Linux 原生二进制可直接执行（见附录 A 验证记录）。
3. **事件模型成熟**：`stream-json` 输出 `system` / `assistant` / `user` / `result` 四类事件，包含工具调用与工具结果，足以还原完整的执行过程。

### 2.2 技术栈

| 层 | 选型 | 理由 |
|---|---|---|
| 前端 | React + Vite | 启动快、构建产物小，够用 |
| 后端 | Node 22 + Fastify | 与 CLI 同语言，`child_process` 直接编排；Fastify 原生支持 SSE |
| 存储 | SQLite (`better-sqlite3`) | 单用户场景无需外部数据库；同步 API 与单进程模型契合；随容器卷持久化 |
| 流式 | SSE | 单向推送足够；比 WebSocket 简单，天然支持 `Last-Event-ID` 补发 |
| 容器 | Docker + Compose | 题目要求；单文件 `docker compose up` 即可启动 |

---

## 3. 总体架构

```
┌──────────────────────────────────────────────────────────┐
│                        浏览器                              │
│  ┌────────────┬──────────────────────┬────────────────┐  │
│  │ 会话列表    │     对话流            │   文件面板      │  │
│  │ (左栏)     │  (中栏, SSE 实时)      │  (右栏, 树+预览) │  │
│  └────────────┴──────────────────────┴────────────────┘  │
└──────────────────────────────────────────────────────────┘
              │ REST              │ SSE (GET)
              ▼                   ▼
┌──────────────────────────────────────────────────────────┐
│                    Node 服务 (Fastify)                    │
│                                                          │
│  sessions.js   会话/消息 CRUD、会话级互斥锁                │
│  runner.js   ★ spawn claude 子进程 + 事件归一化            │
│  stream.js     SSE 广播、事件序号、断线补发                │
│  files.js      目录树、文本预览、zip 打包下载              │
│  db.js         SQLite: sessions / messages / events      │
└──────────────────────────────────────────────────────────┘
              │ spawn                          │ 卷挂载
              ▼                                ▼
┌────────────────────────────────┐  ┌──────────────────────┐
│  claude -p --output-format     │  │ /data/workspaces/    │
│    stream-json                 │  │   <sessionId>/       │
│    --session-id <uuid>         │  │   （每个会话一个目录） │
│    --resume <uuid>             │  └──────────────────────┘
│    cwd = 该会话工作目录         │  ┌──────────────────────┐
│                                │  │ /data/claude-home/   │
│                                │  │   （CLI 自管的历史）  │
└────────────────────────────────┘  └──────────────────────┘
```

---

## 4. 关键设计决策

本节是方案的核心。每一条都给出「选了什么、为什么、代价是什么」。

### 4.1 不自研 Agent 循环，把 CLI 当运行时编排

**决策**：服务端不做工具调用调度、不做上下文管理、不做重试，只负责「拉起进程 → 读取事件 → 转换成 UI 语言」。

**理由**：
- 题目明确要求「接入一种真实的 Agent CLI」。自研循环既违背题意，也要重新解决权限、上下文压缩、工具 schema 等一堆已被解决的问题。
- 我们真正要解决的是**产品层问题**：执行过程怎么呈现、工作怎么延续。这才是这道题考察的地方。

**代价**：受 CLI 行为约束，其升级可能改动事件字段，需要一个稳定的归一化层来吸收变化。

---

### 4.2 子进程短生命期，会话状态交给 CLI 持久化

**决策**：每条用户消息拉起一个独立的 `claude` 进程，跑完退出。会话靠 `--session-id <uuid>` 固定、靠 `--resume <uuid>` 续接。

**理由**：
- 进程崩溃、OOM、超时只影响当前这一轮，不影响服务和其它会话，**故障隔离边界清晰**。
- 无长期驻留进程，内存稳定。
- 会话历史存在 CLI 自己的 `~/.claude` 中，我们只存索引和展示需要的消息快照，**不重复造轮子**。

**代价**：每轮约 1 秒启动开销；`$HOME/.claude` 必须挂成持久卷，否则容器重建后历史丢失。这两点都已纳入设计（见 §6.2、§7.2）。

---

### 4.3 会话即工作目录

**决策**：`/data/workspaces/<sessionId>/`，CLI 的 `cwd` 固定为该目录，`--add-dir` 也只指向它。

**理由**：
- 天然实现**文件隔离**：两个会话的文件不会互相污染。
- 「成果」不需要额外定义——它就是目录里的真实文件，用户看到的和 Agent 改的是同一份东西。
- 用户上传的材料也放进这个目录，Agent 可以直接读。

**代价**：无法跨会话共享文件。对单用户场景，这个限制可以接受，且更安全。

---

### 4.4 事件归一化层

**决策**：把 CLI 的原始事件收敛为 6 种前端关心的类型。

| 归一化类型 | 来源 | UI 呈现 |
|---|---|---|
| `thinking` | `assistant` 中的 thinking block | 默认折叠的灰色区块 |
| `text` | `assistant` 中的 text block | 正文流式输出 |
| `tool_use` | `assistant` 中的 tool_use block | 工具卡片：「正在执行 `Bash`」+ 参数 |
| `tool_result` | `user` 中对应 tool_result | 工具卡片折叠展开：输出内容 |
| `result` | `result` 事件 | 本轮结束，展示耗时/花费 |
| `error` | `is_error: true` 或进程非零退出 | 红色错误块 + 可操作建议 |

**理由**：前端只依赖这 6 种类型，**不感知 CLI 细节**。将来若换 Codex，只需重写 `runner.js` 里的适配函数，前端零改动。这是整个架构里唯一需要抽象的一层，也是最值得投入抽象的一层。

**代价**：部分 CLI 独有能力（如 subagent 文本、hook 事件）会被丢弃。可以通过扩展归一化类型逐步补回。

---

### 4.5 会话级互斥锁，而非全局队列

**决策**：同一会话同一时间只允许一个 run 在执行；不同会话可并行。

**理由**：
- 同一会话并发写入会让 CLI 的会话文件状态错乱，必须串行。
- 不同会话互不影响，用户「开另一个会话处理材料」的诉求要求并行。

**代价**：同一会话第二次提交返回 `409`，前端需要明确提示「上一轮还在执行，请稍候或先中断」。这个提示必须做，否则用户会以为点了没反应。

---

## 5. 数据模型

```sql
-- 会话
CREATE TABLE sessions (
  id            TEXT PRIMARY KEY,      -- 短 ID，展示用
  title         TEXT NOT NULL,         -- 首条消息自动截取，可改名
  claude_sid    TEXT NOT NULL,         -- Claude Code 的 session UUID
  status        TEXT NOT NULL,         -- idle | running | interrupted | error
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);

-- 消息（展示用快照，权威历史在 CLI 侧）
CREATE TABLE messages (
  id            TEXT PRIMARY KEY,
  session_id    TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  role          TEXT NOT NULL,         -- user | assistant | system
  content       TEXT NOT NULL,
  created_at    INTEGER NOT NULL
);

-- 事件（SSE 补发用，带自增序号）
CREATE TABLE events (
  seq           INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id    TEXT NOT NULL,
  payload       TEXT NOT NULL,         -- 归一化后的 JSON
  created_at    INTEGER NOT NULL
);

CREATE INDEX idx_events_session_seq ON events(session_id, seq);
```

**设计说明**：`messages` 存的是「人看的对话」，`events` 存的是「机器重放的事件」。两者职责不同——用户重连时用 `events` 补发未收到的部分，刷新页面加载历史时用 `messages` 快速渲染。

---

## 6. 接口设计

### 6.1 REST

| 方法 | 路径 | 说明 |
|---|---|---|
| `GET` | `/api/sessions` | 会话列表（含最后一条消息摘要、状态） |
| `POST` | `/api/sessions` | 新建会话，同时创建 workdir |
| `GET` | `/api/sessions/:id` | 会话详情 + 历史消息 |
| `PATCH` | `/api/sessions/:id` | 改名 |
| `DELETE` | `/api/sessions/:id` | 归档（软删），workdir 保留 |
| `POST` | `/api/sessions/:id/messages` | 发送消息，触发一轮 run |
| `POST` | `/api/sessions/:id/interrupt` | 中断当前 run |
| `GET` | `/api/sessions/:id/files?path=` | 目录树（惰性展开） |
| `GET` | `/api/sessions/:id/file?path=` | 单文件内容预览（限制大小与类型） |
| `GET` | `/api/sessions/:id/download` | 打包为 zip 下载 |
| `POST` | `/api/sessions/:id/upload` | 上传材料到 workdir |

### 6.2 SSE

```
GET /api/sessions/:id/events
Header: Last-Event-ID: <seq>   （重连时携带）
```

服务端行为：
1. 若带 `Last-Event-ID`，先从 `events` 表补发 `seq > Last-Event-ID` 的记录；
2. 然后转入实时广播；
3. 心跳每 15s 发一次注释行，防止代理超时断连。

**这是「关闭页面后回来」的关键实现**：浏览器 EventSource 自动重连带 `Last-Event-ID`，服务端补发，用户看到的是完整的执行过程而非断档。

---

## 7. 异常处理设计

题目明确要求「如何处理使用中的异常情况，由你设计」。这一节逐项给出。

### 7.1 分类

| # | 异常场景 | 检测方式 | 处理策略 | 用户看到什么 |
|---|---|---|---|---|
| 1 | 同一会话重复提交 | 会话锁 | 返回 409，不排队 | 「上一轮还在执行」 |
| 2 | 页面关闭/断网 | SSE 断开 | 服务端继续跑完并落库 | 回来后自动补发全过程 |
| 3 | 用户主动中断 | interrupt 接口 | kill 进程组，标记 `interrupted` | 「已中断，可继续提问」 |
| 4 | 模型鉴权失败 | `result.is_error` / 401 | 不重试，透传原始错误 | 红色错误块 + 「检查 .env 中的 key」 |
| 5 | 额度/限流 | 429 | 不自动重试（避免刷额度） | 提示稍后再试 |
| 6 | 单轮超时 | 10 分钟定时器 | kill + 标记 | 「本轮超时已终止」 |
| 7 | CLI 不存在 | 启动自检 `claude --version` | 拒绝启动 | 控制台明确报错 |
| 8 | 容器重启 | — | 会话元数据在 SQLite，CLI 历史在卷里 | 会话和文件都在 |
| 9 | 进程异常退出 | 非零 exit code | 捕获 stderr 最后 N 行 | 错误块 + stderr 摘要 |
| 10 | 上传超大文件 | 体积上限检查 | 拒绝并说明 | 「单文件不超过 50MB」 |

### 7.2 设计原则

- **失败要可见**：任何错误都必须在对话流里出现，不能静默。宁可多一条错误气泡，也不要让用户对着空白等待。
- **不自动重试付费请求**：模型调用有成本，自动重试可能放大消耗。重试权交给用户。
- **状态可恢复**：除了正在执行的那一轮，其它状态一律持久化。用户在任意时刻刷新都不丢东西。

---

## 8. 前端交互设计

### 8.1 三栏布局

```
┌──────────┬────────────────────────────┬──────────────┐
│ 会话列表  │  对话流                     │  文件面板     │
│          │                            │              │
│ + 新建    │  用户: 帮我写个...           │  📁 workspace │
│          │  ▸ 思考中 (折叠)             │   ├ src/     │
│ ○ 会话 A  │  🔧 Bash  ls -la           │   ├ index.js │
│ ● 会话 B  │  🔧 Write  index.js        │   └ README   │
│ ○ 会话 C  │  助手: 已完成...            │              │
│          │  ─────────────────────      │  [下载 zip]  │
│          │  [输入框]  [中断]            │              │
└──────────┴────────────────────────────┴──────────────┘
```

### 8.2 交互要点

**执行过程可见**
- 工具调用渲染成卡片，标题是工具名 + 一句话参数摘要（如 `Bash: npm install`）
- 卡片可展开看完整参数和输出
- 正在执行时卡片有呼吸动画，结束后变静默
- 长输出默认截断到 20 行，点「展开全部」查看

**状态清晰**
- 会话列表用圆点颜色区分 `idle` / `running`
- 输入框在执行中禁用，旁边显示「中断」按钮
- 切走再切回来，正在跑的会话仍有实时事件

**文件面板**
- 惰性加载目录树，点开才请求子层
- 文本文件点开即预览，二进制文件显示「不支持预览，请下载」
- Agent 写入文件后，文件树自动刷新（监听 `tool_use` 中的 `Write`/`Edit`）

---

## 9. 部署与交付

### 9.1 容器化

```yaml
# docker-compose.yml 要点
services:
  app:
    build: .
    ports: ["3000:3000"]
    env_file: .env
    volumes:
      - ./data/workspaces:/data/workspaces   # 会话工作目录
      - ./data/claude-home:/root/.claude     # CLI 自管的会话历史
    restart: unless-stopped
```

**Dockerfile 关键步骤**：
1. 基础镜像 `node:22-slim`
2. 全局安装 `@anthropic-ai/claude-code@2.1.335`（锁定版本，避免事件格式漂移）
3. 安装应用依赖
4. 构建前端产物
5. 启动自检 `claude --version`，失败则 fail fast

### 9.2 凭据管理

- `.env` 已加入 `.gitignore`
- 提供 `.env.example`，只含占位符
- 凭据只通过环境变量注入，代码中不出现默认值
- **服务端永不把 key 返回给前端**

### 9.3 已知限制（写入 README）

1. 单用户，无鉴权——任何能访问端口的人都能操作
2. 会话文件不可跨会话共享
3. 首次 `docker compose up` 需要拉取镜像和安装 CLI，约 2–5 分钟
4. Claude Code 与模型端点的协议需为 Anthropic 兼容；若平台仅提供 OpenAI 兼容接口，需增加协议转换层（见 §10 风险）
5. 单轮最长 10 分钟
6. 不支持多模态输入（图片需在对话中由 Agent 读取本地文件）

---

## 10. 风险与预案

| 风险 | 概率 | 影响 | 预案 |
|---|---|---|---|
| **平台 API 非 Anthropic 协议** | 中 | 高 | 加转换层（Claude Code Router 或自研适配）；已在本机确认 CC Router 可用 |
| CLI 版本更新导致事件字段变化 | 低 | 中 | Dockerfile 锁版本；归一化层集中处理 |
| 容器内 CLI 首次运行需要交互式授权 | 中 | 高 | 使用 `--dangerously-skip-permissions` + 预置 `~/.claude.json` 信任配置 |
| 长任务超时 | 中 | 低 | 10 分钟硬超时 + 可中断 |
| 前端 SSE 在 Nginx 类代理后缓冲 | 低 | 中 | 设置 `X-Accel-Buffering: no`；本机直连无此问题 |

**最高风险是第一条**：它决定 Dockerfile 是否需要额外组件。实施前必须先确认平台 API 协议。

---

## 11. 实施计划

按 120 分钟倒排，按风险从高到低推进。

| 时段 | 内容 | 交付物 | 风险 |
|---|---|---|---|
| 0–10 | 骨架 + Dockerfile + `.env` | `docker compose up` 能起 | 低 |
| 10–45 | **runner.js**：spawn + 事件归一化 + SSE 打通 | CLI 输出能到浏览器 | **高，优先做** |
| 45–60 | 会话 CRUD + SQLite + 互斥锁 | 多会话可建可切 | 中 |
| 60–90 | 前端三栏 + 事件渲染 + 文件面板 | 可完整交互 | 中 |
| 90–105 | 异常路径 + 演示素材 | 两份 demo + 截图 | 低 |
| 105–120 | README + 验证证据 + push | 可交付 | 低 |

**排序理由**：把技术风险最高的部分放在最前面验证。如果 runner 走不通，后面的 UI 做得再好也没用。

---

## 12. 验证方案

交付时需要提供「实际运行结果及必要的验证证据」。计划采集：

1. **端到端截图**：新建会话 → 发需求 → 看到工具卡片 → 看到成果文件
2. **多会话证据**：两个会话并行，各自独立的工作目录
3. **持久化证据**：刷新页面 / 重启容器后会话仍在
4. **异常证据**：
   - 重复提交返回 409 的界面提示
   - 中断按钮生效
   - 错误 key 时的错误展示
5. **命令行证据**：`docker compose ps`、容器内 `claude --version`、工作目录 `ls -R`

---

## 附录 A · 环境验证记录

方案定稿前已完成以下验证（本机实测）：

| 项目 | 命令 | 结果 |
|---|---|---|
| Docker 版本 | `docker version` | 29.6.2 ✅ |
| Compose 版本 | `docker compose version` | v5.3.1 ✅ |
| 资源 | `docker info` | 16 CPU / 8GB ✅ |
| Hub 连通性 | `docker pull node:22-slim` | 成功 ✅ |
| **容器内装 CLI** | `npm i -g @anthropic-ai/claude-code@2.1.335` | `claude --version` → 2.1.335 ✅ |
| 流式格式 | `claude -p "hi" --output-format stream-json` | 输出 `system`/`assistant`/`result` 事件 ✅ |
| 会话续接 | `--session-id` / `--resume` | CLI 支持（help 已确认） ✅ |
| Node 版本 | `node -v` | v24.19.0（容器内用 22） ✅ |

**结论：技术路径可行，核心风险已排除。**

---

## 附录 B · 与题目要求的对应关系

| 题目要求 | 本方案的对应 |
|---|---|
| 接入真实 Agent CLI | §4.1 直接编排 Claude Code 子进程 |
| Docker 构建和启动 | §9.1 Dockerfile + Compose |
| 浏览器访问入口 | §8 三栏 Web 界面 |
| 开发代码任务 | §8.2 工具卡片呈现 Write/Edit/Bash |
| 日常工作任务 | §8.2 文件上传 + 读取分析 |
| 执行过程可见 | §4.4 事件归一化 + §8.2 工具卡片 |
| 查看获取成果 | §6.1 文件树 / 预览 / zip 下载 |
| 后续交流 | §4.2 `--resume` 续接 |
| 多会话 | §4.3 会话即工作目录 + §4.5 会话级锁 |
| 关闭页面再回来 | §6.2 SSE 补发 + §5 数据模型 |
| 异常处理 | §7 十大异常场景 |
| 公网仓库 + README | §12 交付包含完整文档 |
| 凭据不入库 | §9.2 环境变量注入 |
