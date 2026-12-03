# 云端 Agent 助手工作台

> 把终端里的 Agent CLI 变成浏览器里可以随时打开、随时继续的云端工作台。
>
> TalkingData · AI Agent 研发岗 线上笔试

---

## 这是什么

一个单用户的云端 Agent 工作台。用户打开浏览器新建会话，把任务交给助手，实时查看每一步执行进展并获取成果；随后可以提出修改意见继续推进，或打开另一个会话上传工作材料进行分析与整理。关闭页面、刷新或重启容器后再回来，之前的会话、执行过程和文件都会完整保留。

底层接入的是**真实的 Agent CLI**（Claude Code `2.1.335`），不是自研循环或模拟。Agent 会在每个会话独立的磁盘工作目录中真实读写文件、执行 Shell / Python 命令，工作成果就是工作区里的真实文件。

**核心能力**

- **执行过程可见**：实时呈现思考过程（可折叠）、工具调用卡片（命令/参数/输出摘要与耗时）与本轮变更文件芯片
- **双场景覆盖**：支持代码开发小工具，容器内同时预装 Python 数据分析工具链（`pandas` / `openpyxl` / `pypdf` / `python-docx` / `matplotlib`）支撑文档与表格材料分析
- **成果预览与获取**：右侧面板支持文件树浏览、Markdown 渲染、HTML 沙箱实时预览（`iframe sandbox="allow-scripts"`）、CSV 表格预览、图片展示、代码等宽查看、单文件下载与工作区 ZIP 打包下载
- **多轮续接与多会话隔离**：每个会话拥有独立目录 `/data/workspaces/<sessionId>/` 与独立的 CLI 会话 ID（首轮 `--session-id`，后续自动 `--resume`）；同会话串行加锁，跨会话并发执行
- **持久化与断线续传**：SQLite（WAL）持久化会话、消息、Run 与事件流，配合会话级 SSE 与 `Last-Event-ID`，页面切换、刷新、断网重连及容器重启均不丢失工作状态

> 技术方案见 [docs/PLAN.md](./docs/PLAN.md)，SDD 开发规范见 [agents/README.md](./agents/README.md)。

---

## 快速开始

### 前置要求

| 项 | 版本 | 说明 |
|---|---|---|
| Docker | 24+ | 含 Docker Compose v2 |
| 内存 | 4GB+ | 首次构建镜像时需要 |

> Agent CLI、Python 数据分析工具链及协议转换代理全部封装在容器镜像内，宿主机无需额外安装 Node、Python 或 Claude Code。

### 启动步骤

```bash
# 1. 克隆仓库
git clone https://github.com/Jmac-sea/yunduanagent.git
cd yunduanagent

# 2. 准备环境变量（.env 已被 .gitignore 排除，不会提交到仓库）
cp .env.example .env
# 编辑 .env，填入 MODEL_API_BASE_URL、MODEL_API_KEY、MODEL_NAME 与 MODEL_PROTOCOL

# 3. Linux 宿主机建议预先确保数据目录对容器内 node 用户（uid 1000）可写
mkdir -p data && chmod 777 data

# 4. 构建并后台启动
docker compose up --build -d

# 5. 检查健康状态
docker compose ps
# 待 STATUS 显示 Up (healthy) 后，浏览器打开：http://localhost:3000
```

---

## 配置说明

所有配置均通过环境变量注入，**凭据绝不写入源码、不提交至仓库、不返回给前端，并在日志与错误落库前自动脱敏**。

| 变量 | 必填 | 默认值 | 说明 |
|---|---|---|---|
| `MODEL_API_BASE_URL` | **是** | — | 模型 API 调用地址（**不要带尾部斜杠**） |
| `MODEL_API_KEY` | **是** | — | 平台提供的模型 API 凭据 |
| `MODEL_NAME` | **是** | — | 指定使用的模型名称 |
| `MODEL_PROTOCOL` | **是** | `anthropic` | 协议类型二选一：`openai`（上游为 OpenAI `/chat/completions` 兼容接口，容器自动启动本地转换代理）或 `anthropic`（原生 Anthropic `/messages` 接口，CLI 直连） |
| `PORT` | 否 | `3000` | Web 服务监听端口 |
| `DATA_DIR` | 否 | `/data` | 容器内数据根目录，单卷挂载 `./data:/data` 持久化 DB、工作区与 CLI 历史 |
| `AGENT_PROVIDER` | 否 | `claude-code` | Agent 适配器标识 |
| `MAX_CONCURRENT_RUNS` | 否 | `3` | 全局跨会话最大并发执行数，超出自动排队 |
| `RUN_TIMEOUT_MS` | 否 | `600000` | 单轮执行总超时（默认 10 分钟） |
| `RUN_IDLE_TIMEOUT_MS` | 否 | `300000` | 无输出空闲超时（默认 5 分钟，兼顾推理模型首 token 较慢的情况） |
| `MAX_UPLOAD_BYTES` | 否 | `52428800` | 单文件上传大小上限（默认 50MB） |
| `LOG_LEVEL` | 否 | `info` | 服务端日志级别 |

完整模板见 [.env.example](./.env.example)。

---

## 使用方式

工作台采用 **左（会话列表）+ 中（对话与执行时间轴）+ 右（文件树与成果预览）** 三栏布局：

1. **新建与管理会话**：点击左上角 **「+ 新建会话」**；列表圆点实时反映会话状态（空闲 / 排队中 / 运行中 / 中断 / 异常），支持重命名与删除；左下角健康条展示 CLI 版本、当前模型及凭据状态。
2. **下达代码开发任务**：在输入框描述需求（如开发单页小工具），按 `Enter` 发送（`Shift+Enter` 换行）。执行期间中栏会实时展开思考过程与工具调用卡片，写入文件后右侧文件树自动刷新并高亮新增/修改项。
3. **预览与获取成果**：点击对话底部的「本轮成果」芯片或右侧文件树中的文件，即可在右侧预览：
   - `.html` 支持 **沙箱实时运行预览** 与源码切换；
   - `.md` 支持富文本排版渲染与源码切换；
   - `.csv` 支持表格化预览（前 200 行）；
   - 图片（`.png` / `.jpg` / `.svg` 等）直接展示；
   - 支持单文件下载，或点击右上角 **「zip」** 一键打包下载整个工作区。
4. **多轮修改与迭代**：直接在当前会话继续提出修改意见，后端自动携带 `--resume <cli_session_id>` 延续上下文，在原有文件基础上增量修改。
5. **上传材料与多会话并行**：新建第二个会话，通过输入框附件按钮、拖拽或右侧「上传」将 CSV / Markdown / 文档上传到 `uploads/` 目录并要求分析整理。一个会话运行期间可自由切到其他会话操作，互不阻塞。
6. **停止、刷新与恢复**：任务执行中发送按钮会切换为红色 **「停止」**，可随时中止；关闭页面或按 `F5` 刷新后重新打开，正在执行的任务会在后台继续运行并通过 `Last-Event-ID` 补发完整过程。

---

## 架构与关键取舍

详细架构见 [docs/PLAN.md](./docs/PLAN.md) 与 [agents/02-architecture.md](./agents/02-architecture.md)：

1. **编排真实 Agent CLI，不自研 Agent 循环**：后端只负责进程编排、事件归一化、持久化与并发控制，把文件操作、命令执行与上下文压缩交给 Claude Code CLI，同时保留 `server/adapters/` 适配层以便按需替换 CLI。
2. **内置 OpenAI ↔ Anthropic 轻量协议代理（`proxy/`）**：针对仅支持 OpenAI `/chat/completions` 协议的模型平台，容器入口 `scripts/entrypoint.sh` 自动拉起 `127.0.0.1:8787` 本地代理，将 Claude Code 的 Anthropic 流式与工具调用请求透明转换，无需外部网关服务。
3. **每轮短生命期子进程 + 独立 `HOME` 持久化**：每次提问拉起独立 `claude` 子进程（非 root `node` 用户运行，配合 `CLAUDE_CONFIG_DIR` 隔离配置），单轮异常不影响服务与其他会话；`HOME=/data/agent-home` 与 SQLite、工作目录同放于 `./data:/data` 单卷，容器重建后 `--resume` 上下文仍完整可用。
4. **事件先落库再推流**：CLI 原始输出归一化后先写入 SQLite `events` 表拿自增 `seq`，再通过会话级 SSE 广播；前端打开会话先拉历史再以 `after=lastSeq` / `Last-Event-ID` 订阅，做到刷新零丢帧、无重复。
5. **会话级互斥 + 全局并发池**：同一会话只允许一个活跃 Run（内存锁 + SQLite 部分唯一索引双重保证，避免 CLI 会话状态写坏），不同会话可并发执行，超出 `MAX_CONCURRENT_RUNS` 自动排队。
6. **不自动重试付费请求**：上游 401 / 429 / 5xx 错误直接分类透传，避免自动重试放大临时额度消耗。

---

## 异常处理一览

完整 17 类异常规范见 [agents/06-errors.md](./agents/06-errors.md)：

| 异常场景 | 处理策略 |
|---|---|
| **同会话重复提交** | 触发会话锁返回 `409 RUN_ACTIVE`，前端提示等待或停止，不清空草稿 |
| **页面关闭 / 网络断开** | 服务端继续跑完并落库；浏览器重连携带 `Last-Event-ID` 自动补发 |
| **主动停止 / 任务超时** | 子进程以 `detached: true` 启动，取消或超时后强杀整个进程组（`SIGTERM` → 3s 后 `SIGKILL`），不留孤儿进程 |
| **容器 / 服务异常重启** | 启动时自动将残留的 `queued` / `running` 标记为 `interrupted` 并释放锁，已生成文件保留，用户可继续提问 |
| **CLI `--resume` 失败** | 识别本地上下文缺失错误后，自动重置会话标记并附带近期对话摘要重建一次 |
| **凭据缺失 / 401 / 429 / 5xx** | 缺失凭据时健康条标红并拦截发送（`503`）；上游错误分类展示可读提示与脱敏诊断日志，不自动重试 |
| **路径穿越 / 大文件 / HTML 安全** | 文件访问统一经 `safeResolve` 前缀校验；上传限 50MB 并清洗文件名；HTML 预览禁用 `allow-same-origin` 并下发 CSP 沙箱头 |

---

## 已知限制

| # | 限制 | 说明 |
|---|---|---|
| 1 | 单用户、无鉴权 | 无登录与权限控制，仅面向本地或受控内网单用户使用，**请勿直接暴露公网** |
| 2 | 容器级隔离 | 以 Docker 容器作为安全边界，未做 Firecracker / gVisor 级多租户强沙箱 |
| 3 | 文件不跨会话共享 | 会话即工作目录，隔离为有意设计 |
| 4 | 单轮执行上限 | 默认总超时 10 分钟、空闲超时 5 分钟，可通过环境变量调整 |
| 5 | 预览范围 | Office（`.docx` / `.xlsx`）与 `.pdf` 不内置在线渲染（提供下载，但 Agent 可调用容器内 Python 库解析）；代码采用等宽展示，未接入语法高亮主题；CSV 预览前 200 行 |
| 6 | 桌面端优先 | 三栏布局面向桌面浏览器（≥1200px），窄屏下（<1024px）自动收起右侧面板 |
| 7 | 首次构建较慢 | 首次 `docker compose up --build` 需拉取基础镜像、Python 数据分析包及 Claude Code CLI，约需 2–5 分钟 |
| 8 | 单机持久化与事件保留 | 基于 SQLite 与本地挂载卷，不做分布式扩展；历史事件表不做自动清理 |

---

## 测试、演示与验证证据

### 常用验证命令

```bash
# 静态语法检查（全部源文件）
npm run lint

# 单元与集成测试（162 个用例，使用 fake CLI，不消耗模型额度）
npm test

# 凭据泄露自检
npm run check:secrets

# 真实端到端冒烟（需服务已运行且 .env 已配置真实凭据）
npm run smoke

# 真实多轮对话续接验证
npm run test:conversation
```

### 演示材料与验证证据

- **演示脚本与输入材料**：[demo-materials/DEMO-SCRIPT.md](./demo-materials/DEMO-SCRIPT.md)、[sales.csv](./demo-materials/sales.csv)、[meeting-notes.md](./demo-materials/meeting-notes.md)
- **最终交付验证汇总**：[docs/evidence/final-verification.md](./docs/evidence/final-verification.md)
- **分阶段实测证据**：
  - 协议探测：[docs/evidence/protocol.md](./docs/evidence/protocol.md)
  - 协议代理端到端：[docs/evidence/proxy-e2e.md](./docs/evidence/proxy-e2e.md)
  - Runner 核心与真实 CLI：[docs/evidence/m2-runner.md](./docs/evidence/m2-runner.md)
  - 前端三栏工作台验收：[docs/evidence/m5-frontend.md](./docs/evidence/m5-frontend.md)
  - Docker 镜像、重启持久化与中断恢复：[docs/evidence/docker-integration.md](./docs/evidence/docker-integration.md)
  - 真实模型四轮对话续接：[docs/evidence/real-conversation.md](./docs/evidence/real-conversation.md)

---

## 许可

本项目为求职笔试作答，仅作评估用途。
