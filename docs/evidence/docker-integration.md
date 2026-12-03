# M6 证据：Docker 与集成验证

生成时间：2026-12-03T23:35+08:00
镜像：`cloud-agent-workbench:m6`

## 1. 镜像构建

```
docker build -t cloud-agent-workbench:m6 .
退出码 0
```

多阶段构建：
- `web-build` 阶段：`node:22-bookworm-slim` + vite 构建 `web/dist`
- `runtime` 阶段：`node:22-bookworm-slim` + Claude Code 2.1.335 + Python 数据分析链

## 2. 容器内环境

```
user: 1000:1000            # 非 root，Claude Code 要求
HOME=/data/agent-home
claude: 2.1.335 (Claude Code)
node: v22.23.5
python3: import pandas, openpyxl, matplotlib → OK
```

## 3. 启动日志

```
[entrypoint] 启动协议转换代理 127.0.0.1:8787 -> https://showmevibecode.up.railway.app/api/model/v1
[proxy] listening on http://127.0.0.1:8787
[proxy] upstream: ... model: linext-5.3-luna
[entrypoint] 代理已就绪
{"schemaVersion":1,"recovered":{"runs":0,"sessions":0},"cli":"2.1.335 (Claude Code)",
 "credentialsConfigured":true,"protocol":"openai","runnerAvailable":true,
 "msg":"starting cloud-agent-workbench"}
```

`docker ps` → `Up 12 seconds (healthy)` ✅

## 4. T-E2E-SMOKE：宿主机 → 容器 全链路

`BASE_URL=http://127.0.0.1:3100 node scripts/smoke.mjs`

| 步骤 | 结果 | 耗时 |
|---|---|---|
| 健康检查 | ✅ | 26ms |
| 新建会话 | ✅ | 30ms |
| 发送消息 | ✅ | 41ms |
| **等待执行完成（真实模型）** | ✅ | **13691ms** |
| 目录树 | ✅ | 22ms |
| 读取文件内容 | ✅ | 16ms |
| 打包下载 | ✅ | 50ms |
| 多会话隔离 | ✅ | 27ms |

```
冒烟通过 ✅  共 8 步，总耗时 13.9s
终态: completed
事件数: 9
变更文件: hello.txt
内容: Hello smoke test
zip 大小: 150 字节
```

## 5. T-PERSIST：重启后持久化

```
docker restart wb-m6
```

| 检查项 | 重启前 | 重启后 |
|---|---|---|
| 容器状态 | healthy | healthy ✅ |
| 会话数 | 2 | **2** ✅ |
| 会话标题与状态 | 冒烟测试/隔离测试 idle | 完全一致 ✅ |
| `hello.txt` | 16 字节 | **仍在，内容一致** ✅ |

`HOME=/data/agent-home` 与 `DATA_DIR=/data` 同处单卷 `./data`，
SQLite、工作目录、CLI 历史一起持久化。

## 6. T-RECOVERY：运行中重启

**场景**：发一个长任务，执行中直接 `docker restart`。

```
重启前：run 状态 running
重启后：session.status = interrupted
        run.status     = interrupted
        run.error      = 服务重启导致中断
        system 消息    = 「服务重启导致正在执行的任务中断。可以继续对话，让助手接着做。」
```

**可恢复性验证**（关键）：

```
POST /api/sessions/<id>/messages  → 202，runId 正常返回
等待完成后：run.status = completed ✅
```

即：重启打断的任务被明确标记，且会话**可以继续对话并成功完成新任务**，
不会卡在「永远转圈」的状态。

## 7. 已知问题与处理

### 7.1 推理模型首 token 延迟很长

实测同一任务耗时从 **12 秒到 195 秒**不等，差异来自模型推理耗时。
单次 `input_tokens` 约 18000（CLI 的 system prompt + 工具定义占大头）。

**处理**：
- `RUN_IDLE_TIMEOUT_MS` 默认从 180s 调整为 **300s**，避免把正常长推理误判为卡死
- `RUN_TIMEOUT_MS` 保持 600s
- smoke 脚本默认超时调整为 300s

### 7.2 Windows 上 CLI 探测

`claude` 在 Windows 由 npm 装成 `claude.ps1` / `claude.cmd`，`execFile` 无法直接执行。
已改为按 `[bin, bin.cmd, bin.exe, bin.ps1]` 依次尝试，容器内（真二进制）第一次即命中。

### 7.3 全局配置劫持

宿主 `~/.claude/settings.json` 的 `env` 优先级高于进程环境变量，
会覆盖 `ANTHROPIC_BASE_URL`。`entrypoint.sh` 已用 `CLAUDE_CONFIG_DIR`
指向独立目录隔离，容器内不会读到宿主配置。

## 8. 待办

- [ ] `docker compose up --build` 从零 clone 的完整验证（需 M5 前端产物）
- [ ] M5 前端并入后的浏览器端到端验收
