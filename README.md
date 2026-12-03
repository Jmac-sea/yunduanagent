# 云端 Agent 助手工作台

> 把终端里的 Agent CLI 变成浏览器里可以随时打开、随时继续的云端工作台。
>
> TalkingData · AI Agent 研发岗 线上笔试

---

## 这是什么

一个单用户的云端 Agent 工作台。用户打开浏览器新建会话，把任务交给助手，看着它一步步执行，拿到产出；之后继续提修改意见，或者切到另一个会话处理别的事情。关掉页面再回来，之前的工作都在。

底层接入的是**真实的 Agent CLI**（Claude Code），不是模拟。Agent 真的在工作目录里读写文件、执行命令，产出就是磁盘上真实存在的文件。

**核心能力**

- 新建会话，下任务，实时看到 Agent 的思考、工具调用与结果
- 会话之间文件隔离，各有独立工作目录
- 上传材料给 Agent 分析，产物可预览、可打包下载
- 多轮续接：提修改意见，Agent 接着上一轮的上下文继续
- 关闭页面 / 刷新 / 容器重启后，会话与文件都还在

**技术方案**见 [docs/PLAN.md](./docs/PLAN.md)。

---

## 快速开始

> ⏳ 实施中，构建与启动步骤将随代码落地补全。

```bash
# 1. 准备环境变量
cp .env.example .env
# 编辑 .env，填入模型 API 的地址与凭据

# 2. 构建并启动
docker compose up --build

# 3. 打开浏览器
# http://localhost:3000
```

### 前置要求

| 项 | 版本 | 说明 |
|---|---|---|
| Docker | 24+ | 含 Docker Compose v2 |
| 内存 | 4GB+ | 构建镜像时需要 |

> Agent CLI 与运行时依赖全部装在容器内，宿主机无需单独安装 Node、Claude Code。

---

## 配置

所有配置通过环境变量注入，**凭据不写入代码、不提交到仓库**。

| 变量 | 必填 | 说明 |
|---|---|---|
| `ANTHROPIC_BASE_URL` | 是 | 模型 API 调用地址 |
| `ANTHROPIC_AUTH_TOKEN` | 是 | 模型 API 凭据 |
| `ANTHROPIC_MODEL` | 否 | 指定模型，缺省用 CLI 默认 |
| `PORT` | 否 | 服务端口，默认 `3000` |
| `RUN_TIMEOUT_MS` | 否 | 单轮执行超时，默认 `600000`（10 分钟） |

完整模板见 [.env.example](./.env.example)。

---

## 目录结构

```
.
├── agents/                  # 协作规则（给人和 AI Agent 看的约束）
│   ├── README.md
│   └── GIT_COMMIT_CONVENTION.md
├── data/                    # 运行时数据（Docker 卷挂载，不入库）
│   ├── workspaces/          #   各会话的工作目录
│   └── claude-home/         #   CLI 自管的会话历史
├── docs/                    # 交付文档
│   └── PLAN.md              #   技术方案
├── server/                  # 后端服务
│   ├── index.js             #   入口 + 启动自检
│   ├── db.js                #   SQLite 数据层
│   ├── runner.js            #   spawn CLI + 事件归一化
│   ├── sessions.js          #   会话与消息
│   ├── stream.js            #   SSE 广播与补发
│   └── files.js             #   文件树 / 预览 / 打包
├── web/                     # 前端
│   └── src/
├── Dockerfile
├── docker-compose.yml
├── .env.example
└── README.md
```

> ⏳ 标注为实施中的部分将在代码落地后补齐。

---

## 设计要点

完整论述见 [docs/PLAN.md](./docs/PLAN.md) §4。这里只列五条最关键的：

**1. 不自研 Agent 循环，把 CLI 当运行时编排**

服务端不做工具调度、不做上下文管理。只负责拉起 `claude` 子进程、读取它的结构化事件、翻译成 UI 语言。CLI 已经把难的部分解决了，我们要解决的是产品层问题。

**2. 子进程短生命期，会话交给 CLI 持久化**

每条消息拉起一个进程，跑完退出。会话靠 `--session-id` 固定、`--resume` 续接。好处是故障隔离——一轮崩了不影响服务；代价是每轮约 1 秒启动开销，且 `~/.claude` 必须挂持久卷。

**3. 会话即工作目录**

`/data/workspaces/<sessionId>/`。文件隔离天然成立，"成果"不需要额外定义——它就是目录里的真实文件。

**4. 事件归一化**

CLI 的原始事件收敛成 6 种前端关心的类型（`thinking` / `text` / `tool_use` / `tool_result` / `result` / `error`）。前端不感知 CLI 细节，换 CLI 只需重写这一层。

**5. 会话级锁，而非全局队列**

同一会话串行（避免 CLI 会话文件状态错乱），不同会话并行（用户要能同时干两件事）。

---

## 已知限制

| # | 限制 | 说明 |
|---|---|---|
| 1 | 单用户，无鉴权 | 任何能访问端口的人都能操作。题目明确单用户本地使用。 |
| 2 | 文件不跨会话共享 | 会话即目录，隔离是有意设计 |
| 3 | 首次构建较慢 | 需拉镜像 + 装 CLI，约 2–5 分钟 |
| 4 | 需 Anthropic 兼容协议 | 若模型端点为 OpenAI 兼容格式，需增加协议转换层 |
| 5 | 单轮最长 10 分钟 | 超时自动终止，可配置 |
| 6 | 不支持多模态输入 | 图片需由 Agent 通过文件路径读取 |
| 7 | 不自动重试失败请求 | 模型调用有成本，重试权交给用户 |

---

## 开发

```bash
# 安装依赖
npm install

# 开发模式（前后端同时）
npm run dev

# 构建
npm run build
```

提交前请阅读 [agents/GIT_COMMIT_CONVENTION.md](./agents/GIT_COMMIT_CONVENTION.md)。

---

## 文档索引

| 文档 | 内容 |
|---|---|
| [docs/PLAN.md](./docs/PLAN.md) | 技术方案：架构、选型、设计决策与取舍、异常处理 |
| [agents/GIT_COMMIT_CONVENTION.md](./agents/GIT_COMMIT_CONVENTION.md) | Git 提交规范 |

---

## 许可

本项目为求职笔试作答，仅作评估用途。
