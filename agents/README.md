# agents/ · 规范目录（SDD）

本目录是项目的**唯一规范来源（Spec）**，同时供人和 AI Agent 共同遵守。动手前先读本目录。

**SDD 流程**：读规范 → 按里程碑实现 → 按规范测试 → 勾选验收。规范与代码冲突时，**先改规范再改代码**，并在 [00-principles.md](00-principles.md) 的变更记录里登记。

## 文件索引

| 文件 | 内容 | 何时读 |
|---|---|---|
| [00-principles.md](00-principles.md) | SDD 工作流、设计原则、编码约定、完成定义（DoD）| 每个里程碑开始前 |
| [01-tech-stack.md](01-tech-stack.md) | 技术栈、CLI 与模型接入、目录结构、环境变量、**骨架待修正项** | M0 |
| [02-architecture.md](02-architecture.md) | 模块职责、Run 时序、并发与进程管理、SSE、启动流程 | M2–M3 |
| [03-database.md](03-database.md) | SQLite 表结构、状态机、迁移、JSON 字段约定 | M1 |
| [04-api.md](04-api.md) | REST、SSE、归一化事件 schema、Claude 事件映射、错误码 | M2–M5 |
| [05-frontend.md](05-frontend.md) | 布局、组件、预览规则、状态管理、实时同步 | M5 |
| [06-errors.md](06-errors.md) | 17 类异常的检测、处理与测试对应 | M2–M3 |
| [07-testing.md](07-testing.md) | 测试分层、fake CLI、用例清单、手工验收 | 每个里程碑 |
| [08-delivery.md](08-delivery.md) | Docker、README、演示脚本、证据清单、GitHub 提交流程 | M6–M8 |
| [09-roadmap.md](09-roadmap.md) | **里程碑 M0–M8：先做什么、后做什么、怎么测、怎么交付** | 全程 |
| [GIT_COMMIT_CONVENTION.md](GIT_COMMIT_CONVENTION.md) | Git 提交规范（type/scope、粒度、检查清单）| 每次提交 |

## 规范优先级

`AGENT.md（题目要求）` > `agents/ 规范` > `docs/PLAN.md（设计背景）` > 代码注释

## 开发顺序速览

```
M0 环境&协议 → M1 数据层 → M2 Runner核心 → M3 会话API+SSE+异常 → M4 文件API
→ M5 前端 → M6 Docker+集成 → M7 演示+证据 → M8 README+提交
```
每个里程碑在 [09-roadmap.md](09-roadmap.md) 中有任务、测试、验收与提交约定，完成后勾选进度看板。

## 给 AI Agent 的指令

1. 先读 `AGENT.md`、本文件，再读当前里程碑对应的规范文件。
2. 只实现当前里程碑范围，不抢跑、不顺手重构。
3. 不得调用模型 API 辅助编程；该 API 仅供应用内 Agent 运行与测试。
4. 不得把凭据写入任何受版本控制的文件；提交前执行 `git grep -nE "exam_"`。
5. 提交遵循 `GIT_COMMIT_CONVENTION.md`，一次一件事。
