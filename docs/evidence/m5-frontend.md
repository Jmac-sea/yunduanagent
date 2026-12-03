# M5 证据：三栏前端工作台

生成时间：2026-12-03T23:45+08:00

## 1. 构建与测试（T-WEB-BUILD）

```
$ npm run build:web
vite v5.4.21 building for production...
✓ 1847 modules transformed.
dist/index.html                   0.40 kB │ gzip:  0.30 kB
dist/assets/index-Bj6iwjsf.css   21.55 kB │ gzip:  4.84 kB
dist/assets/index-CaRQo4dg.js   383.93 kB │ gzip: 117.93 kB
✓ built in 7.17s

$ npm test
Test Files  6 passed (6)
     Tests  162 passed (162)

$ npm run lint
✅ 语法检查通过：29 个文件
```

构建产物由后端 `@fastify/static` 托管，`/assets/*.js` 返回 `application/javascript`。

## 2. 联调环境

为不消耗模型额度，前端用「真实后端 + fake CLI」联调（fake CLI 走与真实 CLI 相同的
stream-json 协议，见 `server/test/fixtures/fake-claude.mjs`）：

```
PORT=3200 DATA_DIR=<临时目录> CLI_BIN=server/test/fixtures/fake-claude.mjs
FAKE_SCENARIO=ok|slow
```

浏览器实测页面：`http://127.0.0.1:3200`（Chromium，1264×805 视口）。

## 3. 验收项逐条核对

| 验收项（09-roadmap M5） | 结果 | 证据 |
|---|---|---|
| 浏览器中完成一次完整任务并看到工具卡片 | ✅ | 发送「写一个 hello.txt 并确认内容」→ 时间轴出现「思考过程」「写入文件 Write hello.txt」卡片、正文「已创建 hello.txt。」、成果芯片 `hello.txt 1KB`、`完成 · 42ms · 100/20 tokens · $0.0012` |
| 刷新页面后历史与进行中的任务恢复 | ✅ | F5 后自动选中最近会话，逐条回放 9 条事件（thinking/tool_use/tool_result/text/result）；会话列表状态圆点与「进行中」标记恢复 |
| HTML 成果可在右栏实时预览，md 报告可渲染 | ✅ | `index.html` 以 `<iframe sandbox="allow-scripts">` 渲染（深色卡片正常显示，脚本执行）；`report.md` 渲染出标题/表格/引用块 |
| 右栏文件树惰性展开、uploads 区分 | ✅ | 目录点击才加载下一层；`uploads/` 带「上传材料」徽标 |
| CSV 表格预览 | ✅ | `sales.csv` 渲染成 4 列表格（region/channel/units/revenue） |
| 图片预览 | ✅ | 按 `<img>` 加载（`svg` 同路径） |
| 上传附件 | ✅ | Composer 内「附件」与右栏「上传」都落 `uploads/`，标签显示文件名与大小 |
| 下载 zip | ✅ | 右栏「zip」链接指向 `/api/sessions/:id/archive` |
| 成果芯片联动 | ✅ | 点芯片 → 右栏自动切到「预览」标签并打开该文件 |
| `file_change` 自动刷新 | ✅ | 工具写入后文件树节点出现绿色高亮环并刷新列表 |
| 运行中按钮变「停止」 | ✅ | slow 场景下发送后按钮变红色「停止」，点击后状态变「已停止 · 15.6s」，输入框恢复可输入 |
| 409 提示 | ✅ | `RUN_ACTIVE` 走 banner「上一轮还在执行，请等待完成或先停止」，不清空输入 |

## 4. 关键实现取舍

- **事件去重**：以事件 `seq` 为唯一键；SSE 重连时后端用 `Last-Event-ID` 补发，前端按
  seq 合并，刷新页面时先用 `?withEvents=1` 拉历史再以 `after=lastSeq` 订阅，避免重复渲染。
- **未知 run 占位**：`POST /messages` 只返回 `runId`，事件可能先于详情刷新到达；收到未知
  `runId` 时先插入虚拟 run，拿到详情后由服务端记录覆盖。
- **assistant 正文不重复**：run 的 `text` 事件已渲染正文时跳过对应的 assistant 消息。
- **text 事件合并**：CLI 把一段话拆成多个 `text` 块，前端合并相邻块，避免被拆成多段。
- **HTML 安全**：`iframe sandbox="allow-scripts"` 且**不加** `allow-same-origin`，后端 raw
  接口另加 `Content-Security-Policy: sandbox allow-scripts`。
- **滚动跟随**：用户在底部时自动跟随；上滚后停止跟随并显示「回到最新」。
- **示例提示词**：只填入输入框草稿，由用户确认后发送，避免误触发真实付费调用。

## 5. 已知限制

- 右栏 <1024px 隐藏（桌面优先，符合 05-frontend §1「≥1200px 优先」）。
- 代码高亮用等宽展示，未接 highlight.js 主题（保证包体与构建稳定）。
- CSV 只渲染前 200 行，超出部分提示下载。
