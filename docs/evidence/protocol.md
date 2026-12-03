# 协议探测结论

生成时间：2026-12-03T23:05+08:00
执行方式：`curl` 手工探测（符合 `agents/09-roadmap.md` M0 任务 1 要求）
接口地址：`https://showmevibecode.up.railway.app/api/model/v1`
模型：`linext-5.3-luna`

## 结论

> **该 API 仅提供 OpenAI 兼容协议，不提供 Anthropic 协议。**
> Claude Code 无法直连，**必须启用容器内协议转换代理**（`MODEL_PROTOCOL=openai`）。

## 探测结果

| # | 探测项 | 请求 | 结果 |
|---|---|---|---|
| A | Anthropic 格式 | `POST /messages` | ❌ **HTTP 404** `{"error":{"message":"此接口未开放","type":"model_api_error"}}` |
| B | OpenAI 格式（非流式） | `POST /chat/completions` | ✅ **HTTP 200**，返回 `pong`，`finish_reason: stop` |
| C | OpenAI 格式（流式） | `POST /chat/completions` + `stream: true` | ✅ SSE `data:` 分块正常，含 `delta.content` 与 `delta.reasoning_content` |
| D | 工具调用 | `POST /chat/completions` + `tools[]` | ✅ 返回 `finish_reason: tool_calls` 与结构化 `tool_calls` |

## 关键能力清单

| 能力 | 是否支持 | 说明 |
|---|---|---|
| OpenAI `/chat/completions` | ✅ | 唯一可用入口 |
| Anthropic `/messages` | ❌ | 明确返回「此接口未开放」 |
| SSE 流式 | ✅ | `data: {...}` 行，以 `data: [DONE]` 结束（需转换层处理） |
| 工具调用（function calling） | ✅ | 标准 `tools` / `tool_calls` 结构 |
| 推理内容 | ✅ | 流式 `delta.reasoning_content`；非流式在 usage 里体现 `reasoning_tokens` |
| 鉴权方式 | Bearer | `Authorization: Bearer <key>` |

## 对实现的影响

1. **必须实现 Anthropic → OpenAI 协议转换代理**（`proxy/`）。
   - Claude Code 以 `ANTHROPIC_BASE_URL` 指向本地代理
   - 代理把 `POST /v1/messages`（Anthropic）转成 `POST {BASE}/chat/completions`（OpenAI）
   - 再把 OpenAI 的响应/流式块转回 Anthropic 的 `message_start` / `content_block_delta` / `message_stop` 事件序列

2. **转换层要处理的能力映射**
   - `system` → `messages[0].role=system`
   - `tools[]`（Anthropic `input_schema`）→ `tools[].function.parameters`
   - `tool_use` / `tool_result` block → `tool_calls` / `role=tool` 消息
   - `delta.reasoning_content` → Anthropic `thinking` block（可选）
   - `stop_reason` 映射：`stop`→`end_turn`，`length`→`max_tokens`，`tool_calls`→`tool_use`

3. **额度注意**：每次真实调用都计费，总额度 \$10。探测已消耗少量额度（4 次短请求），后续开发全部使用 fake CLI，真实模型只留给 M2 验收与 M7 演示。

## 后续动作

- [x] 协议结论记录（本文件）
- [x] 路径选定：`openai` → 本地转换代理
- [ ] `proxy/` 实现（M2 前置，接入真实 CLI 前完成）
- [ ] 容器内以 `127.0.0.1:8787` 暴露代理，CLI 指向它
