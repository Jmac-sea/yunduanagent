# 08 · 交付规范

## 1. 交付物清单

| # | 交付物 | 位置 | 要求 |
|---|---|---|---|
| 1 | 公开 GitHub 仓库 | 远端 | 完整源码；无凭据；提交历史清晰 |
| 2 | README | `README.md` | 简介、快速开始、配置、使用、架构要点、已知限制、演示与证据入口 |
| 3 | Docker 交付 | `Dockerfile` `docker-compose.yml` | `docker compose up --build` 一键起，端口 3000 |
| 4 | 配置模板 | `.env.example` | 只含占位符与说明 |
| 5 | 演示材料 | `demo-materials/` | 输入材料 + 提示词脚本 `DEMO-SCRIPT.md` |
| 6 | 验证证据 | `docs/evidence/` | 截图、录屏链接/文件、命令输出、测试报告 |
| 7 | 方案/规范 | `docs/PLAN.md` `agents/` | 与实现一致 |

## 2. Docker 规范

**Dockerfile（多阶段）**
1. `web-build`：`node:22-bookworm-slim` → `npm ci` → `vite build` → 产出 `web/dist`。
2. `runtime`：`node:22-bookworm-slim`
   - apt：`ca-certificates curl git ripgrep jq unzip python3 python3-pip`
   - pip：`pandas openpyxl pypdf python-docx matplotlib`（使用 `--break-system-packages` 或 venv）
   - `npm i -g @anthropic-ai/claude-code@2.1.335`；构建期 `claude --version` 自检
   - 生产依赖 `npm ci --omit=dev`；拷贝 `server/ shared/ scripts/ web/dist`
   - `mkdir -p /data && chown -R node:node /data /app`；`USER node`；`ENV HOME=/data/agent-home`
   - `HEALTHCHECK` 调 `/api/health`
   - `ENTRYPOINT ["scripts/entrypoint.sh"]`：创建 `HOME`、写入 `~/.claude.json`（跳过首次引导/信任提示）、映射 `MODEL_*`→`ANTHROPIC_*`、`exec node server/index.js`

**docker-compose.yml**
```yaml
services:
  app:
    build: .
    ports: ["${PORT:-3000}:3000"]
    env_file: .env
    volumes: ["./data:/data"]
    restart: unless-stopped
```
宿主 `./data` 需对 uid 1000 可写（README 说明 `mkdir -p data && chmod 777 data` 或首次启动入口脚本自动 chown）。

## 3. README 必备章节

1. 项目是什么（一段话 + 截图）
2. 快速开始（3 步）
3. 配置表（环境变量）
4. 使用说明（新建会话、上传、预览、停止、续聊、关闭页面回来）
5. 架构与关键取舍（5–8 条，链接 `docs/PLAN.md`）
6. 异常处理一览（摘要，链接 `agents/06-errors.md`）
7. 测试方法（`npm test`、`npm run smoke`）
8. **已知限制**
9. 演示与验证证据索引

## 4. 已知限制（README 必须如实写）

单用户无鉴权；容器即沙箱，Agent 在容器内权限完整；会话文件不跨会话共享；协议依赖/转换层说明；单轮最长 10 分钟；Office/PDF 不内置预览；首次构建耗时；SQLite 单机；事件不自动清理。

## 5. 演示脚本（`demo-materials/DEMO-SCRIPT.md`）

**A 代码开发**：
1. 新建会话「番茄钟」→ 发：`用单个 index.html 做一个番茄钟，含开始/暂停/重置和今日完成数统计`
2. 观察工具卡片 → 右栏预览 HTML、操作验证
3. 追问：`增加暗色模式切换，并支持导出今日记录为 CSV` → 预览更新

**B 日常工作**（与 A 同时进行至少一段）：
1. 新建会话「销售分析」→ 上传 `sales.csv`、`meeting-notes.md`
2. 发：`清洗数据，按区域和月份汇总销售额，画一张趋势图，结合会议纪要写一份 report.md`
3. 运行中刷新页面 → 进度恢复
4. 追问：`再补充一节：各区域同比对比` → 报告更新；下载 zip

材料要求：`sales.csv` 约 200 行含少量脏数据（空值、重复、格式不一）；`meeting-notes.md` 约 1 页。

## 6. 证据清单（`docs/evidence/`）

| 编号 | 证据 | 形式 |
|---|---|---|
| E1 | `docker compose up --build` 成功与 `docker compose ps` healthy | 终端截图/文本 |
| E2 | 容器内 `claude --version`、`/api/health` 输出 | 文本 |
| E3 | 场景 A 全流程（含追问）| 截图序列或录屏 |
| E4 | 场景 B 全流程（含追问、下载）| 截图序列或录屏 |
| E5 | 多会话切换、并行状态 | 截图 |
| E6 | 刷新/关闭页面后恢复 | 前后对比截图 |
| E7 | `docker compose restart` 后持久化、interrupted 提示 | 截图+命令输出 |
| E8 | 异常：409 提示、停止、错 key | 截图 |
| E9 | `npm test` 与 `npm run smoke` 输出 | 文本 |
| E10 | 凭据自检：`git grep -n "exam_"` 与历史扫描为空 | 文本 |

## 7. GitHub 提交流程

1. 提交前：`npm test && npm run lint`；`git status` 逐个确认；`git grep -nE "exam_|MODEL_API_KEY=.+"` 必须为空。
2. 提交遵循 [GIT_COMMIT_CONVENTION.md](GIT_COMMIT_CONVENTION.md)；**分支流转 `develop → main → release`**：开发只在 `develop`，`main` 只接受 develop 合并，`release` 只接受 `main` 的 `--ff-only` 合并并在其上打标签。
3. 创建**公开**仓库（名称如 `cloud-agent-workbench`），推送 `develop`、`main`、`release` 三个分支；**评审交付以 `release` 分支为准**（可在 GitHub 将默认分支设为 `release` 或在 README 注明）。
4. 推送后在无痕窗口/另一目录 `git clone` 验证：按 README 从零 `docker compose up --build` 能跑通。
5. 若曾误提交凭据：立即在平台作废该 key，并用 `git filter-repo`/重建历史清除后再推送。
