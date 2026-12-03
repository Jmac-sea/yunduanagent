# 04 · 接口规范

通用：JSON；错误统一 `{ "error": { "code": "STRING", "message": "人类可读" } }`；时间为毫秒数。

## 1. REST

| 方法 | 路径 | 请求 | 响应 | 错误 |
|---|---|---|---|---|
| GET | `/api/health` | — | `{ ok, cli:{name,version}, model, credentialsConfigured, activeRuns }` | — |
| GET | `/api/sessions` | `?archived=0` | `Session[]` | — |
| POST | `/api/sessions` | `{ title? }` | `Session` | — |
| GET | `/api/sessions/:id` | — | `{ session, messages, runs, lastSeq }` | 404 |
| PATCH | `/api/sessions/:id` | `{ title?, archived? }` | `Session` | 404 |
| DELETE | `/api/sessions/:id` | — | `{ ok:true }` | 404 |
| POST | `/api/sessions/:id/messages` | `{ content, attachments?: string[] }` | `{ runId, message }` | 400 / 404 / **409 RUN_ACTIVE** / 503 NO_CREDENTIALS |
| POST | `/api/sessions/:id/cancel` | — | `{ ok:true }` | 404 / 409 NO_ACTIVE_RUN |
| GET | `/api/sessions/:id/files` | `?path=` | `FileNode[]`（惰性一层）| 400 / 404 |
| GET | `/api/sessions/:id/files/content` | `?path=` | `{ path, size, content, truncated }` | 400 / 404 / 415 |
| GET | `/api/sessions/:id/files/raw` | `?path=` | 原始流（带 Content-Type）| 400 / 404 |
| GET | `/api/sessions/:id/files/download` | `?path=` | attachment 流 | 400 / 404 |
| GET | `/api/sessions/:id/archive` | — | zip 流 | 404 |
| POST | `/api/sessions/:id/upload` | multipart `files[]` | `{ files:[{name,path,size}] }` | 400 / 413 |

`Session` = 表字段（不含 `cli_session_id`）。`FileNode` = `{ name, path, type:'file'|'dir', size, mtime }`。

## 2. SSE

```
GET /api/sessions/:id/events
Last-Event-ID: <seq>   或   ?after=<seq>
```
每条：
```
id: <seq>
event: message
data: {"seq":123,"runId":"...","type":"tool_use","ts":1733200000000, ...payload}
```
- 先补发后实时；15s 心跳；会话不存在返回 404。
- 前端打开会话时：先 `GET /sessions/:id` 取 `lastSeq` 与历史，再以 `after=lastSeq` 订阅，避免重复。
- 历史渲染：前端从 `GET /sessions/:id` 额外获取各 run 的事件（接口提供 `?withEvents=1`，返回 `events` 数组），按 `runId` 分组渲染工具卡片。

## 3. 归一化事件（`shared/events.js`（JSDoc typedef））

```ts
// 仅为 schema 表示法；实现中以 JSDoc typedef 写在 shared/events.js
type NormalizedEvent =
 | { type:'run_status'; status:'queued'|'running'|'completed'|'failed'|'cancelled'|'timeout'|'interrupted'; position?:number }
 | { type:'thinking';   text:string }
 | { type:'text';       text:string }                         // 完整文本块
 | { type:'tool_use';   toolId:string; name:string; input:unknown; summary:string }
 | { type:'tool_result';toolId:string; isError:boolean; content:string; truncated:boolean }
 | { type:'file_change';paths:string[]; final:boolean }
 | { type:'result';     durationMs?:number; inputTokens?:number; outputTokens?:number; costUsd?:number }
 | { type:'error';      code:string; message:string; stderrTail?:string };
```

`summary` 生成规则：`Bash`→`command` 首行；`Write/Edit/Read`→文件路径；`Glob/Grep`→pattern；其它→`name`。

## 4. Claude Code 原始事件映射

| 原始 | 映射 |
|---|---|
| `{type:'system',subtype:'init',session_id}` | 触发 `cli_session_ready=1`，不下发或下发 run_status |
| `assistant.message.content[]` `type:'thinking'` | `thinking` |
| 同上 `type:'text'` | `text` |
| 同上 `type:'tool_use'` | `tool_use`（Write/Edit/NotebookEdit 额外 `file_change(final:false)`）|
| `user.message.content[]` `type:'tool_result'` | `tool_result`（内容截断 50KB）|
| `{type:'result',is_error,...}` | `result`；`is_error` 则追加 `error` |
| 无法解析的行 | 记录 debug 日志并忽略，不中断 run |

## 5. 错误码

`BAD_REQUEST` `NOT_FOUND` `RUN_ACTIVE` `NO_ACTIVE_RUN` `NO_CREDENTIALS` `PATH_FORBIDDEN` `FILE_TOO_LARGE` `UNSUPPORTED_TYPE` `AUTH_FAILED` `RATE_LIMITED` `UPSTREAM_ERROR` `TIMEOUT` `CLI_EXIT` `INTERNAL`
