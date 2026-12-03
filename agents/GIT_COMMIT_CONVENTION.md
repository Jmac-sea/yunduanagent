# Git 提交规范

> 本文件位于 `agents/GIT_COMMIT_CONVENTION.md`，供人与 AI Agent 共同遵守。  
> 适用范围：本仓库全部分支、全部提交。

---

## 1. 基本原则

1. **一次提交只做一件事**。修 bug 就只修 bug，不要顺手重构、不要顺手改格式。评审时能一眼看懂改了什么是底线。
2. **提交必须可独立回滚**。任何一条提交单独 `git revert` 后，仓库都应处于可构建、可运行的状态。
3. **不提交半成品到 `main`**。`main` 始终保持可演示。
4. **不在提交里夹带无关文件**。提交前必看 `git status`，逐个确认。

---

## 2. 提交信息格式

采用 **Conventional Commits**：

```
<type>(<scope>): <subject>

<body>

<footer>
```

### 2.1 type（必填）

| type | 含义 | 示例场景 |
|---|---|---|
| `feat` | 新功能 | 新增 SSE 事件流、新增文件下载 |
| `fix` | 修复缺陷 | 修复会话锁未释放、修复预览截断 |
| `refactor` | 重构（不改行为） | 抽取事件归一化函数 |
| `perf` | 性能优化 | 减少 SQLite 写入、优化事件补发 |
| `docs` | 文档 | 更新 README、补充方案文档 |
| `style` | 格式（不影响逻辑） | 格式化、调整缩进 |
| `test` | 测试 | 增加 runner 单测 |
| `build` | 构建/依赖 | 修改 Dockerfile、升级依赖 |
| `ci` | CI 配置 | 新增 GitHub Actions |
| `chore` | 杂项 | 调整 .gitignore、初始化仓库 |

> **只允许以上 10 种 type**。不要自创（避免 `update`、`change`、`modify` 这类无信息量的词）。

### 2.2 scope（可选但推荐）

本项目建议的 scope 取值：

```
server, web, runner, db, sse, files, session, docker, docs, deps
```

### 2.3 subject（必填）

- 用**中文**或英文均可，但**同一提交内保持单一语言**
- 不超过 **50 个字符**
- **动词开头，祈使句**，描述"做了什么"而非"我做了什么"
- **结尾不加句号**
- 首字母不大写（英文时小写）

✅ 好：
```
feat(runner): 支持 stream-json 事件归一化
fix(sse): 修复断线重连后重复补发事件
```

❌ 差：
```
update code                 # 无信息量
修复了一些问题。             # 含糊、带句号
Added the new feature for handling SSE events properly   # 太长、过去式
```

### 2.4 body（可选）

满足任一情况时**必须**写 body：

- 修复的 bug 原因不直观
- 做了技术选型的取舍
- 有影响用户的副作用
- 改动超过 3 个文件

body 格式：
- 每行不超过 **72 字符**
- 说明**为什么改**，而不是重复 subject 的"改了什么"
- 可用列表

### 2.5 footer（可选）

| 用途 | 写法 |
|---|---|
| 关联 Issue | `Closes #12` / `Refs #34` |
| 破坏性变更 | `BREAKING CHANGE: 说明影响与迁移方式` |
| 协助者 | `Co-authored-by: Name <email>` |

---

## 3. 分支规范（Git Flow 精简版）

### 3.1 长期分支

```
feat/* ─┐
fix/*  ─┼─► develop ──► main ──► release
chore/*─┘      ▲          │
hotfix/* ──────┴── main ◄─┘（紧急修复从 main 切出，合回 main 与 develop）
```

| 分支 | 用途 | 谁能进来 | 禁止 |
|---|---|---|---|
| `develop` | **唯一的开发分支**，日常开发与集成都在这里 | 直接小步提交；`feat/* fix/* chore/* docs/* test/*` 合入 | 提交半成品导致无法构建 |
| `main` | 稳定主线，随时可演示 | **只接受**来自 `develop`（或 `hotfix/*`）的合并 | **禁止直接提交、禁止在其上开发** |
| `release` | **发布分支**，交付给评审的版本 | **只接受**来自 `main` 的合并（`--ff-only`）| **禁止直接提交、禁止开发、禁止从其他分支合入** |

### 3.2 短期分支

| 分支 | 切出点 | 合回 | 用途 | 示例 |
|---|---|---|---|---|
| `feat/<简述>` | `develop` | `develop` | 独立的较大功能 | `feat/sse-reconnect` |
| `fix/<简述>` | `develop` | `develop` | 开发期缺陷修复 | `fix/session-lock` |
| `hotfix/<简述>` | `main` | `main`，再回合 `develop` | `main`/`release` 上发现的紧急缺陷 | `hotfix/health-check` |
| `chore/<简述>` `docs/<简述>` `test/<简述>` | `develop` | `develop` | 杂项/文档/测试 | `docs/readme` |

### 3.3 合并规则

1. **开发 → 集成**：在 `develop` 完成并通过 DoD（`npm test && npm run lint`）→ `git merge --no-ff develop` 到 `main`。
2. **集成 → 发布**：`main` 验证通过（Docker 能起、冒烟通过）→ 在 `release` 上执行 `git merge --ff-only main`，**release 只能与 main 完全一致，不产生独立提交**。
3. **紧急修复**：`hotfix/*` 从 `main` 切出 → 修复并测试 → 合入 `main` → 回合 `develop`（避免丢修复）→ 再 `main → release`。
4. **永不反向**：禁止 `release → main`、`main → develop`（hotfix 回合除外）之外的逆向合并；禁止向 `release` 直接 `commit` 或 `cherry-pick`。
5. 短期分支合并后立即删除；禁止 `git push --force` 到长期分支。
6. 版本标签：只在 `release` 上打（如 `v1.0.0`）。

### 3.4 命名与节奏

- 分支名**全小写、连字符分隔**，不超过 4 个单词。
- 开发节奏：每个里程碑（M0–M8）在 `develop` 完成 → 通过验收后合入 `main`；**仅最终交付（M8）及可演示的关键节点**才 `main → release`。
- 提交前执行 `git branch --show-current` 确认**不在 `main` / `release`** 上（见 §6）。

### 3.5 GitHub 保护设置（手动配置）

| 分支 | 设置 |
|---|---|
| `main` | Require a pull request before merging；禁止 force push；禁止删除 |
| `release` | Restrict who can push；Require PR 且来源仅 `main`；禁止 force push；禁止删除 |
| `develop` | 禁止 force push；禁止删除 |

### 3.6 推送节奏（完成即推送）

**每完成一个里程碑，或一个可验证的小节点（一个端点、一个组件、一个模块、一次配置变更、一个缺陷修复），立即 `commit` 并 `push` 到远端，不攒着。**

1. 节点完成 → 自测通过（该节点的测试 / `npm run lint`）→ `commit` → **立刻 `git push`**。
2. 推送目标：当前所在的 `develop`（或 `feat/* fix/* hotfix/*` 等短期分支，首次用 `git push -u origin <分支>`）。
3. 里程碑验收通过后：`develop` 推送 → 合入 `main` 并推送；`release` 仍仅在发布节点由 `main --ff-only` 合入后推送。
4. 推送失败（网络/远端领先）：先 `git pull --rebase`（短期分支）或报告冲突，**不得 `--force`**。
5. 推送前仍须完成 §6 自查（含不在 `main`/`release` 上、无凭据）。
6. 该条为**长期授权**：人已明确授权 Agent 在上述范围内自动推送，无需每次再问；推送到 `main`/`release` 的合并操作仍须遵守 §3.3。

---
## 4. 提交粒度

### 4.1 推荐的提交拆分

按"可验证的完成单元"拆，典型的一次提交对应：

- 一个端点的完整实现（路由 + 逻辑 + 基础错误处理）
- 一个组件从无到有
- 一个 bug 的根因修复
- 一次配置变更

### 4.2 反例

| 反模式 | 问题 |
|---|---|
| 一个大 commit 提交 40 个文件 | 无法评审、无法回滚 |
| 每改一个字符提交一次 | 噪音，污染 `git log` |
| 把 `docs/PLAN.md` 和业务代码混在一起 | 职责不清 |
| 提交了 `data/` 里的运行时数据 | 可能含敏感材料 |

---

## 5. 提交前必做

```bash
# 1. 查看改了哪些文件（最重要的一步）
git status

# 2. 逐行审查自己的 diff
git diff

# 3. 确认没有敏感信息
git diff --cached | grep -iE 'sk-|api[_-]?key|token|password|secret'

# 4. 确认没有大文件 / 二进制误入
git diff --cached --stat

# 5. 确认能构建（如适用）
npm run build
```

**禁止使用的命令：**

| 命令 | 原因 |
|---|---|
| `git add -A` / `git add .` | 容易夹带无关文件，必须逐个指定或先审查 |
| `git commit -am` | 跳过暂存审查，同上 |
| `git push --force` | 覆盖他人/历史，除非你确认这分支只有你在用且已说明 |
| `git commit --no-verify` | 绕过检查，除非明确知道自己在做什么 |
| `git reset --hard` | 不可逆地丢弃工作区 |

---

## 6. 提交前自查清单

复制一份，每次提交逐条打勾：

```
[ ] 当前分支不是 main / release（git branch --show-current）
[ ] 提交信息符合 <type>(<scope>): <subject> 格式
[ ] subject 不超过 50 字符、动词开头、无句号
[ ] 本次提交只做了一件事
[ ] git status 中的无关文件已排除
[ ] 没有 .env / 密钥 / 凭据
[ ] 没有 data/ 下的运行时数据
[ ] 没有 node_modules / 构建产物
[ ] 没有超过 1MB 的二进制文件
[ ] 如含技术取舍，body 已说明原因
```

---

## 7. Agent 专用约束

> 本节针对 AI Agent 在本仓库的操作，优先级高于通用约定。

### 7.1 必做

1. **提交前必须运行 `git status` 并逐项确认**，不得盲信"应该没问题"。
2. **提交信息由 Agent 撰写时，必须体现真实的改动内容**，不得使用模板化套话。
3. **涉及多步骤任务时，每个可验证的完成点各提交一次**，不要攒到最后一次性提交。
4. **提交后必须报告 commit hash 与变更摘要**，供人核对。
5. **完成里程碑或小节点后立即 `git push`**（长期授权，见 §3.6），并在报告中给出推送结果。

### 7.2 严禁

| 禁止项 | 说明 |
|---|---|
| **提交凭据** | `.env`、API key、token 一律不入库。用环境变量注入。 |
| **提交运行时数据** | `data/`、`workspaces/`、`*.db` 已被 `.gitignore` 排除，不要用 `-f` 强推。 |
| **伪造提交历史** | 不得修改已有提交的作者、时间、内容。 |
| **无描述的大提交** | 超过 10 个文件的提交必须有 body 说明。 |
| **在提交信息中中英文混排** | 保持单语言，便于检索。 |
| **向 `main` / `release` 直接提交或推送** | `main` 只接受 `develop`/`hotfix/*` 的合并，`release` 只接受 `main` 的 `--ff-only` 合并，见 §3。 |
| **攒着不推送** | 完成里程碑或小节点后必须立即 push（见 §3.6）；禁止把多个节点攒成一次推送。 |
| **`--force` / `--hard` 类操作** | 一律先说明风险并取得确认。 |

### 7.3 遇到冲突时

- **不自行解决**语义不明的合并冲突，先报告给人。
- 冲突解决后，**单独提交一次**，信息中注明 `fix: 解决合并冲突` 及涉及文件。

---

## 8. 示例

### 示例 1 · 新功能

```
feat(runner): 支持 stream-json 事件归一化

Claude Code 的 --output-format stream-json 会输出 system/assistant/
user/result 四类事件，字段结构随 CLI 版本可能变化。

本提交引入归一化层，将其收敛为 thinking/text/tool_use/
tool_result/result/error 六种前端关心的类型：

- 前端不再依赖 CLI 原始字段，降低版本耦合
- 更换 CLI 时只需重写此层，前端零改动
- 长文本与工具输出做截断，避免事件体过大

Refs #3
```

### 示例 2 · 修复

```
fix(sse): 修复断线重连后重复补发事件

原因：重连时未读取 Last-Event-ID 请求头，导致每次都从 seq=0
开始补发，用户看到重复的工具调用记录。

修复：优先使用 Last-Event-ID，缺省时才回退到查询参数。

Closes #7
```

### 示例 3 · 构建

```
build: 在 Dockerfile 中锁定 claude-code 版本

CLI 版本变化可能改动 stream-json 事件字段，导致归一化层失效。
锁定为 2.1.335，升级时需同步回归归一化逻辑。
```

### 示例 4 · 文档

```
docs: 补充方案文档与已知限制

新增 docs/PLAN.md，说明架构选型、关键设计决策与取舍、
异常处理设计与验证方案。
```

---

## 9. 快速参考

```bash
# 规范提交（推荐交互式，能看到所有改动）
git add <specific-files>
git status
git commit          # 在编辑器中写完整信息

# 一行式（仅限简单提交）
git commit -m "feat(web): 新增文件树惰性加载"

# 查看本仓库的提交风格
git log --oneline -20
```

---

## 10. 变更记录

| 日期 | 变更 | 负责人 |
|---|---|---|
| 2026-12-03 | 初版，定义 type/scope/粒度/Agent 约束 | — |

> 后续补充的规则请追加到本节，并同步更新正文对应章节。
