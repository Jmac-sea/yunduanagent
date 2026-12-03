# 06 · 异常处理规范

原则：**失败可见、不自动重试付费请求、除当前轮外状态持久化。**

| # | 场景 | 检测 | 处理 | 用户看到 | 测试 |
|---|---|---|---|---|---|
| 1 | 同会话重复提交 | 内存锁 + 唯一索引 | 409 `RUN_ACTIVE` | toast「上一轮还在执行，可等待或停止」| T-API-409 |
| 2 | 全局并发超限 | 计数器 | run 保持 queued，推 `run_status(position)` | 「排队中（第 n 位）」| T-RUN-QUEUE |
| 3 | 页面关闭/断网 | SSE close | run 继续；重连补发 | 回来后过程完整 | T-SSE-REPLAY |
| 4 | 主动取消 | `/cancel` | 杀进程组；status=cancelled；保留文件 | 「已中断，可继续提问」| T-RUN-CANCEL |
| 5 | 总超时/空闲超时 | 定时器 | 杀进程组；status=timeout；写 error | 「本轮超时已终止」| T-RUN-TIMEOUT |
| 6 | 服务/容器重启 | 启动 recovery | queued/running → interrupted；写 system 消息；释放锁 | 「服务重启导致中断，可继续对话」| T-RECOVERY |
| 7 | 鉴权失败 401 | stderr/result 文本匹配 | 不重试；`AUTH_FAILED` | 「模型凭据无效，请检查 .env」| 手动：错 key |
| 8 | 限流 429 / 上游 5xx | 同上 | 不重试；`RATE_LIMITED/UPSTREAM_ERROR` | 「模型服务繁忙，稍后重试」+ 重试按钮（重发上一条）| 手动 |
| 9 | `--resume` 失败 | `adapter.isResumeError(stderr)` | `cli_session_ready=0`；用新 session-id + 最近 N 轮对话摘要重跑一次（此为本地故障，未产生上游调用）；仍失败则 failed | 系统提示「上下文已重建」| T-RESUME-FALLBACK |
| 10 | 进程异常退出 | 非零 exit 且无 result | failed；保存 stderr 末 50 行 | 错误块 + 可展开诊断 | T-RUN-FAIL |
| 11 | CLI 不存在 | 启动自检 | 退出码 1，日志明确 | 容器启动失败日志 | 手动 |
| 12 | 凭据缺失 | 配置校验 | health `credentialsConfigured=false`；POST messages 返回 503 | 顶部红色横幅，发送禁用 | T-API-NOCRED |
| 13 | 路径穿越 | `safeResolve` | 400 `PATH_FORBIDDEN` | 「非法路径」| T-FILE-TRAVERSAL |
| 14 | 上传超限/非法名 | 大小限制、名称清洗 | 413 / 清洗后保存 | 明确提示 | T-UPLOAD-LIMIT |
| 15 | 文件不可预览/过大 | 类型/大小判断 | 415 / `truncated` | 「不支持预览，请下载」| T-FILE-PREVIEW |
| 16 | CLI 输出非 JSON 行 | parseLine 异常 | 忽略并 debug 日志 | 无 | T-ADAPTER-BADLINE |
| 17 | 删除运行中会话 | DELETE | 先 cancel 并等待退出，再删数据与目录 | 确认对话框 | T-SESSION-DELETE |

## 实现要点

- 所有错误统一经 `AppError(code, message, status)`，Fastify `setErrorHandler` 转换。
- run 级错误同时写 `events(type=error)` 与 `runs.error`，保证刷新后仍可见。
- 错误分类函数 `classifyError(stderr, resultText)`：匹配 `401|unauthorized|invalid api key` → AUTH_FAILED；`429|rate limit|quota` → RATE_LIMITED；`5\d\d|overloaded|ECONN|ETIMEDOUT` → UPSTREAM_ERROR。
- 日志脱敏：永不输出 `MODEL_API_KEY`；错误文本落库前替换 key 值为 `***`。
