# M7 最终验证与交付证据汇总

> 采集时间：2026-12-03 23:59 (UTC+8)

## 1. 容器与运行时健康检查

- `docker compose ps`：`cloud-agent-workbench` 状态 `Up (healthy)`，端口 `0.0.0.0:3000->3000/tcp`。
- 容器内 CLI：`docker compose exec -T app claude --version` → `2.1.335 (Claude Code)`。
- 容器内 Python 数据分析工具链：`pandas`、`openpyxl`、`pypdf`、`python-docx`、`matplotlib` 全部导入通过（`python-ok`）。
- `GET http://127.0.0.1:3000/api/health`：返回 `ok: true`，`credentialsConfigured: true`，`protocol: "openai"`，`model: "linext-5.3-luna"`。

## 2. 语法与静态检查

- `npm run lint`（`node scripts/lint.mjs`）：`30 个文件` 语法检查全部通过。

## 3. 演示材料

已准备就绪，位于 `demo-materials/`：
- `demo-materials/DEMO-SCRIPT.md`：场景 A（代码开发 + 迭代）、场景 B（日常材料分析 + 多会话并发 + 刷新恢复）与异常场景演示脚本。
- `demo-materials/sales.csv`：201 行模拟销售数据（含重复订单、缺失值、日期格式混用、区域简称混用）。
- `demo-materials/meeting-notes.md`：2026 Q1 区域销售复盘会议纪要。

## 4. 专项证据索引

- 协议探测：`docs/evidence/protocol.md`
- 协议转换代理端到端：`docs/evidence/proxy-e2e.md`
- Runner 核心验证：`docs/evidence/m2-runner.md`
- 前端构建与交互：`docs/evidence/m5-frontend.md`
- Docker 镜像与集成：`docs/evidence/docker-image.md`、`docs/evidence/docker-integration.md`
- 真实对话实测：`docs/evidence/real-conversation.md`
