# M2 前置证据：协议代理端到端验证

生成时间：2026-12-03T23:13:08+08:00

## 1. 代理单元测试

```
✓ proxy/test/translate.test.js (24 tests)
✓ server/test/db.test.js (21 tests)
Test Files  2 passed (2)
     Tests  45 passed (45)
```

## 2. 代理接口验证（直连 curl，绕过 CLI）

| 项 | 请求 | 结果 |
|---|---|---|
| 健康检查 | `GET /health` | ✅ 返回 upstream 与 credentialsConfigured=true |
| 非流式 | `POST /v1/messages` | ✅ 返回 Anthropic 格式 message，`stop_reason: end_turn` |
| count_tokens | `POST /v1/messages/count_tokens` | ✅ `{"input_tokens":4}`（本地估算，不打上游） |
| 流式 | `stream:true` | ✅ 事件序列正确：message_start → content_block_start → delta* → block_stop → message_delta → message_stop |
| 工具调用（非流式） | 带 `tools[]` | ✅ 返回 `tool_use` block，`input={"command":"ls -la"}`，`stop_reason: tool_use` |
| 工具调用（流式） | 带 `tools[]` + `stream:true` | ✅ `content_block_start(tool_use)` + 多个 `input_json_delta` 正确拼接 |

## 3. 真实 CLI 端到端

**任务**：创建 hello.txt 并验证内容

**结果**：✅ 成功

```
terminal_reason: completed
num_turns: 3
duration_ms: 15662
is_error: false
result: 已创建 hello.txt 并用 cat 确认内容为 "Hello from cloud agent"。
```

工具调用链实际发生：
1. `Write` → 创建 `hello.txt`（内容 `Hello from cloud agent`）
2. `Bash` → `cat` 读取确认
3. 文本总结

**文件系统验证**：
```
hello.txt  23 bytes
内容: Hello from cloud agent
```

## 4. ⚠️ 关键环境陷阱（必须在容器中规避）

本机 `~/.claude/settings.json` 中存在：

```json
{
  "env": {
    "ANTHROPIC_BASE_URL": "http://127.0.0.1:15721",
    "ANTHROPIC_AUTH_TOKEN": "PROXY_MANAGED"
  }
}
```

该文件由 CC Switch 工具写入，**其 `env` 优先级高于进程环境变量**，导致第一次运行时请求被劫持到 CC Switch 的 15721 端口，返回 503。

**解决方案**：使用 `CLAUDE_CONFIG_DIR` 指向独立目录，完全隔离全局配置。

```bash
CLAUDE_CONFIG_DIR=/data/agent-home/.claude-config
```

容器内必须设置此变量，否则 CLI 会读取宿主/镜像内残留的配置。

## 5. 对实现的结论

- [x] Anthropic→OpenAI 协议转换代理可用
- [x] 流式、工具调用、count_tokens 全部正确
- [x] 真实 CLI 能完成实际文件操作任务
- [x] 已识别并解决配置优先级陷阱
