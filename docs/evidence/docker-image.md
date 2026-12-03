# M0 证据：容器环境验证

生成时间：2026-12-03T23:01:42+08:00
镜像：cloud-agent-workbench:m0

## docker build 结果

```
成功（多阶段构建，退出码 0）
  - web-build 阶段：vite 构建 web/dist
  - runtime 阶段：node:22-bookworm-slim + Claude Code 2.1.335 + Python 数据分析链
```

## 容器内环境

| 项 | 值 |
|---|---|
| 运行用户 | `uid=1000(node) gid=1000(node)`（非 root） |
| Node | v22.23.5 |
| Claude Code | 2.1.335 (Claude Code) |
| git | 2.39.5 |
| ripgrep | 13.0.0 |
| jq | 1.6 |
| unzip | 6.00 |
| Python | pandas 1.5.3 / openpyxl 3.0.9 / matplotlib 3.6.3 / pypdf / python-docx |
| HOME | /data/agent-home |
| DATA_DIR | /data |
| 目录属主 | /data、/app/web/dist 均为 `node:node` |

## 前端构建产物

```
/app/web/dist/index.html
/app/web/dist/assets/index-C6nYc7MS.css   6470 B
/app/web/dist/assets/index-*.js          331 KB
```

## 结论

M0 骨架修正全部完成：
- [x] 非 root 运行（USER node）
- [x] 多阶段构建（前端与运行时分层）
- [x] Python 数据分析工具链
- [x] 单卷持久化（./data:/data）
- [x] 环境变量统一为 MODEL_*
- [x] CLI 版本锁定并在构建期自检
