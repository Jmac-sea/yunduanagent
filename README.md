# 云端 Agent 助手工作台

> 把终端里的 Agent CLI 变成浏览器里可以随时打开、随时继续的云端工作台。
>
> TalkingData · AI Agent 研发岗 线上笔试

---

## 这是什么

一个单用户的云端 Agent 工作台。用户打开浏览器新建会话，把任务交给助手，看着它一步步执行，拿到产出；之后继续提修改意见，或者切到另一个会话上传材料进行分析。关掉页面、刷新或重启容器后再回来，之前的会话、执行过程和文件都在。

底层接入的是**真实的 Agent CLI**（Claude Code `2.1.335`），不是模拟。Agent 真的在工作目录里读写文件、执行命令与 Python 脚本，产出就是磁盘上真实存在的文件。

**核心能力**

- 新建会话，下达任务，实时看到 Agent 的思考、工具调用卡片与结果
- 会话之间文件隔离，各有独立工作目录（`/data/workspaces/<sessionId>/`）
- 上传材料（CSV / Markdown / 文档等）给 Agent 分析，产物支持 Markdown 渲染、HTML 沙箱预览、代码高亮、图片展示与 ZIP 打包下载
- 多轮续接：提修改意见，Agent 基于 `--resume` 接着上一轮上下文继续
- 关闭页面 / 刷新 / 容器重启后，会话、事件流与文件均持久化保留，支持 `Last-Event-ID` 断线补发

**技术方案**见 [docs/PLAN.md](./docs/PLAN.md)，**SDD 规范**见 [agents/README.md](./agents/README.md)。

---

## 快速开始

```bash
# 1. 准备环境变量
cp .env.example .env
# 编辑 .env，填入 MODEL_API_BASE_URL、MODEL_API_KEY、MODEL_NAME

# 2. 构建并启动
docker compose up --build -d

# 3. 打开浏览器
# http://localhost:3000
```

### 前置要求

| 项 | 版本 | 说明 |
|---|---|---|
| Docker | 24+ | 含 Docker Compose v2 |
| 内存 | 4GB+ | 构建镜像时需要 |

> Agent CLI、Python 数据分析工具链（`pandas` / `openpyxl` / `pypdf` / `python-docx` / `matplotlib`）及协议转换代理全部封装在容器内，宿主机无需额外安装。

---

## 配置

所有配置通过环境变量注入，**凭据不写入代码、不提交到仓库**。

| 变量 | 必填 | 默认值 | 说明 |
|---|---|---|---|
| `MODEL_API_BASE_URL` | 是 | — | 模型 API 调用地址（不带尾部斜杠） |
| `MODEL_API_KEY` | 是 | — | 模型 API 凭据 |
| `MODEL_NAME` | 是 | — | 指定模型名称 |
| `PORT` | 否 | `3000` | 服务端口 |
| `DATA_DIR` | 否 | `/data` | 数据根目录（DB、工作区、CLI 历史） |
| `MAX_CONCURRENT_RUNS` | 否 | `3` | 全局并发 run 上限 |
| `RUN_TIMEOUT_MS` | 否 | `600000` | 单轮执行超时（10 分钟） |
| `RUN_IDLE_TIMEOUT_MS` | 否 | `180000` | 无输出超时（3 分钟） |
| `MAX_UPLOAD_BYTES` | 否 | `52428800` | 单文件上传上限（50MB） |

完整模板见 [.env.example](./.env.example)。

---

## 架构与关键取舍

完整论述见 [docs/PLAN.md](./docs/PLAN.md) 与 [agents/](./agents/README.md)：

1. **不自研 Agent 循环，把 CLI 当运行时编排**：服务端只负责拉起 `claude` 子进程、读取 `stream-json` 并归一化为统一事件。
2. **协议转换代理（`proxy/`）**：由于平台模型端点为 OpenAI `/chat/completions` 协议，容器入口自动启动本地轻量代理（`127.0.0.1:8787`），将 Claude Code 的 Anthropic 请求透明转换为 OpenAI 格式。
3. **短生命期子进程 + CLI 持久化**：每轮对话拉起独立进程，跑完退出；通过 `--session-id` / `--resume` 续接，`$HOME` 挂载在 `/data/agent-home` 确保持久化。
4. **事件先落库再推送**：所有归一化事件先写入 SQLite `events` 表获取自增 `seq`，再通过会话级 SSE 广播，配合 `Last-Event-ID` 实现刷新零丢帧。
5. **单会话串行 + 跨会话并发**：同一会话同时只允许 1 个活跃 run（重复提交返回 409），不同会话可并行处理。
6. **不自动重试付费请求**：401 / 429 / 5xx 错误直接透传给用户，避免消耗额外额度。

---

## 已知限制

| # | 限制 | 说明 |
|---|---|---|
| 1 | 单用户，无鉴权 | 任何能访问端口的人都能操作，仅限本地/内网单用户使用 |
| 2 | 容器级隔离 | 以 Docker 容器为执行边界，未做 Firecracker/gVisor 级多租户沙箱 |
| 3 | 文件不跨会话共享 | 会话即工作目录，隔离是有意设计 |
| 4 | 单轮最长 10 分钟 | 超时自动终止进程组，可通过 `RUN_TIMEOUT_MS` 调整 |
| 5 | Office/PDF 不内置在线预览 | 提供下载，可由 Agent 调用容器内 Python 工具链解析 |
| 6 | 首次构建较慢 | 需拉取镜像、安装 Python 库与 CLI，约 2–5 分钟 |

---

## 测试、演示与验证证据

- **语法检查**：`npm run lint`（检查全部 30 个源文件）
- **端到端冒烟**：`npm run smoke`（需服务已启动且 `.env` 配有真实凭据）
- **演示材料与脚本**：见 [demo-materials/DEMO-SCRIPT.md](./demo-materials/DEMO-SCRIPT.md)（含 `sales.csv` 与 `meeting-notes.md`）
- **验证证据**：见 [docs/evidence/final-verification.md](./docs/evidence/final-verification.md) 及 `docs/evidence/` 下各阶段记录

---

## 许可

本项目为求职笔试作答，仅作评估用途。
