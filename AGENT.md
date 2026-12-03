# AGENT.md · 题目要求

> 本文件是项目的**题目要求 + 规范入口**。本项目采用 SDD（规范驱动开发）：先读规范，再按里程碑开发。

## 规范目录（必读）

所有开发规范位于 [agents/](agents/README.md)，**必须按其执行**：

| 规范 | 说明 |
|---|---|
| [agents/README.md](agents/README.md) | 规范总索引与 AI Agent 指令 |
| [agents/00-principles.md](agents/00-principles.md) | SDD 工作流、原则、编码约定、完成定义 |
| [agents/01-tech-stack.md](agents/01-tech-stack.md) | 技术栈、CLI/模型接入、目录结构、环境变量 |
| [agents/02-architecture.md](agents/02-architecture.md) | 架构、Run 时序、并发、SSE |
| [agents/03-database.md](agents/03-database.md) | 数据库表结构与状态机 |
| [agents/04-api.md](agents/04-api.md) | REST / SSE / 事件 schema |
| [agents/05-frontend.md](agents/05-frontend.md) | 前端布局与交互 |
| [agents/06-errors.md](agents/06-errors.md) | 异常处理规范 |
| [agents/07-testing.md](agents/07-testing.md) | 测试规范与用例清单 |
| [agents/08-delivery.md](agents/08-delivery.md) | Docker、README、演示、证据、提交 |
| [agents/09-roadmap.md](agents/09-roadmap.md) | **里程碑计划 M0–M8（开发顺序、测试、交付）** |
| [agents/GIT_COMMIT_CONVENTION.md](agents/GIT_COMMIT_CONVENTION.md) | Git 提交规范 |

设计背景见 [docs/PLAN.md](docs/PLAN.md)。优先级：本文件题目要求 > `agents/` 规范 > `docs/PLAN.md`。

## 云端 Agent 助手工作台

我们希望把 Agent CLI 的能力带到浏览器中，让用户随时打开一个云端工作台，交给助手一些工作，并在之后继续推进。

请自行选择 Codex、Claude Code 或其他同类 Agent CLI，实现一个可运行的云端助手应用。它能够帮助用户开发代码，也能够处理文件、分析材料、整理报告等日常工作。

## 设想中的使用场景

用户打开工作台，新建一个会话，请助手开发一个小工具。助手执行任务时，用户能够了解进展，并查看和获取它完成的成果。用户随后提出修改意见，助手能够继续完成这项工作。

与此同时，用户还可以打开另一个会话，上传一些工作材料，请助手进行分析和整理。在不同工作之间切换，或关闭页面后再次回来，用户仍然能够找到之前的工作并继续交流。

具体如何组织会话、执行过程、文件和工作成果，如何处理使用中的异常情况，由你设计。请通过实际可用的应用展示你的理解和取舍。

## 运行与交付

- 接入一种真实的 Agent CLI，并通过 Docker 构建和启动，提供浏览器访问入口。
- 提交公开 GitHub 仓库，提供完整源码和 README，说明配置、启动、使用方式以及已知限制。
- 自行准备演示材料，展示一次代码开发任务和一次日常工作任务，以及后续交流和多会话使用过程。
- 提供实际运行结果及必要的验证证据。
- 单用户使用即可，无需部署到公网。

## 模型 API

开考后可在考试页面获取平台提供的临时凭据、调用地址和可用模型。该 API 仅用于所开发应用中 Agent 的运行、联调和测试，不用于辅助编程答题。

Agent CLI 自行选择，服务接入、协议兼容和必要适配由你处理。凭据通过环境变量或受控服务端配置使用，不得提交至公开仓库。

### 本项目的模型配置

| 项 | 值 |
|---|---|
| 调用地址 | `https://showmevibecode.up.railway.app/api/model/v1` |
| 可用模型 | `linext-5.3-luna` |
| 凭据 | 环境变量 `MODEL_API_KEY`（真实值仅存于本地 `.env`，已被 `.gitignore` 忽略）|
| 总费用额度 | \$10.00 |

**API 使用范围**：本 API 仅用于运行、联调和测试所开发的平台或应用，包括平台内 Agent 的运行。**不得将其用于辅助编程答题、生成或修改答题代码。**

开发约束：
- 严禁把 key 写进源码、文档、提交记录或返回给前端。
- 不自动重试付费请求，注意额度消耗。
- 开发工具（AI 编程助手）不得调用该 API。

## 时限与 AI 使用

考试时长为 120 分钟，允许使用 AI 编程工具。你需要理解并能够解释自己的交付内容与关键取舍。
