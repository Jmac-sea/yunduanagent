# M2 证据：真实 CLI 一轮任务

生成时间：2026-12-03T23:26+08:00
执行方式：容器内 `node scripts/verify-real-cli.mjs`（镜像 `cloud-agent-workbench:m0`）
模型：`linext-5.3-luna`（`MODEL_PROTOCOL=openai`，经本地转换代理 `127.0.0.1:8787`）
CLI：Claude Code 2.1.335 / Node v22.23.5

> 本节验证的是**应用内 Agent 运行时**的主链路，不是辅助编程。
> 只跑了两次极短请求，用于确认「CLI → 归一化事件 → 落库 → changed_files」真实可用。

## 结论

| 验收项 | 结果 |
|---|---|
| 真实 CLI 跑通一轮任务 | ✅ `completed`，exit 0，耗时 10.8s |
| 事件完整落库 | ✅ 9 条事件，类型涵盖 `run_status / text / tool_use / file_change / tool_result / result` |
| `changed_files` 正确 | ✅ `[{"path":"hello.txt","change":"added","size":3}]` |
| 首轮 `--session-id`、就绪后 `--resume` | ✅ `cli_session_ready=true`，第二轮续接上下文成功 |
| 用量统计 | ✅ `input 17595 / output 95 tokens`，`costUsd 0.0723` |

## 原始输出

```
[verify] provider=claude-code protocol=openai
[verify] model=linext-5.3-luna cli=claude
[verify] 第一轮：创建 hello.txt
[verify] 第一轮结果：completed exit=0 耗时=10817ms
[verify] changed_files=[{"path":"hello.txt","change":"added","size":3}]
[verify] cli_session_ready=true
[verify] 事件数=9
[verify] 事件类型=run_status,text,tool_use,file_change,tool_result,result
[verify] 第二轮：问它刚才写了什么（验证 --resume）
[verify] 第二轮结果：completed 回答=hello.txt

=== SUMMARY ===
{
  "status": "completed",
  "changedFiles": [{ "path": "hello.txt", "change": "added", "size": 3 }],
  "eventCount": 9,
  "eventTypes": ["run_status", "text", "tool_use", "file_change", "tool_result", "result"],
  "cliSessionReady": true,
  "usage": { "durationMs": 10072, "inputTokens": 17595, "outputTokens": 95, "costUsd": 0.07228 },
  "secondStatus": "completed",
  "secondText": "hello.txt"
}
```

## 说明

1. 第二轮回答 `hello.txt` 证明 `--resume` 真的接上了同一段 CLI 会话（首轮的任务内容被记住了）。
2. `file_change` 来自两处：`Write` 的 tool_use 触发的非终态预告，以及结束后快照 diff 的终态清单。
   两者路径一致说明「按 tool_use 预警」与「按快照兜底」的口径是统一的。
3. 事件里没有出现 `thinking`：该模型的流式响应未返回 `reasoning_content`，
   归一化层照常工作（无内容就不下发），不影响其它事件。
4. 脚本启动时另有一个代理实例已占用 8787（`EADDRINUSE` 打印在 stderr），
   不影响本次验证；正式运行时由 `scripts/entrypoint.sh` 统一拉起唯一实例。
5. 额度：本次两轮共消耗约 \$0.07，后续开发仍只使用 fake CLI。
