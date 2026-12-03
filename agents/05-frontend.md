# 05 · 前端规范

## 1. 布局（桌面端，≥1200px 优先）

```
┌ 左栏 260px ───┬ 中栏 flex ─────────────────────┬ 右栏 ≥420px 可折叠 ─────┐
│ + 新建会话     │ 顶部：会话标题 / 状态徽章        │ 标签：文件 | 预览        │
│ 会话列表       │ 消息与 run 时间轴（滚动）        │ 文件树（uploads/ 区分）  │
│ （状态圆点）   │ 底部：输入区 + 附件 + 发送/停止  │ 预览器                  │
│ 底部：健康条   │                                 │ [上传] [下载 zip]       │
└───────────────┴─────────────────────────────────┴─────────────────────────┘
```

## 2. 组件清单

| 组件 | 职责 |
|---|---|
| `SessionList` | 列表、新建、重命名、删除确认、状态圆点（灰 idle / 蓝脉冲 running / 黄 queued / 红 error / 橙 interrupted）|
| `HealthBar` | CLI 版本、模型名、凭据状态（未配置时红色并禁用发送）|
| `ChatView` | 按时间渲染 user/assistant/system 消息与 `RunBlock` |
| `RunBlock` | 一个 run 的时间轴：thinking（折叠）、text、`ToolCard`、error、成果芯片、耗时 |
| `ToolCard` | 工具名 + summary；运行中呼吸动画；展开显示 input 与 result（默认 20 行，可展开全部）|
| `ChangedFiles` | 本轮成果芯片，点击右栏预览 |
| `Composer` | 多行输入、拖拽/选择上传、附件标签、Enter 发送 / Shift+Enter 换行；运行中按钮变「停止」|
| `FileTree` | 惰性展开；`uploads/` 标注「上传材料」；新增/修改项高亮；刷新按钮 |
| `Previewer` | 按扩展名分发（见下）|
| `Banner` | 全局错误/提示（凭据缺失、网络断开重连中）|

## 3. 预览规则

| 类型 | 展示 |
|---|---|
| `.md` | 渲染 / 源码切换（`react-markdown` + GFM）|
| `.html` | `<iframe sandbox="allow-scripts" src=raw>` / 源码切换；**不加** `allow-same-origin` |
| `.csv` | 前 200 行表格 / 源码切换 |
| 代码、`.json`、`.txt`、`.py` 等 | 高亮 + 复制按钮 |
| `.png .jpg .gif .svg .webp` | `<img>`（svg 同样以 img 加载）|
| 其它 | 元信息 + 下载按钮 |

## 4. 状态管理（Zustand）

```
sessions[], activeSessionId
byId[sessionId]: { messages[], runs[], events[], lastSeq, connection: 'open'|'reconnecting'|'closed' }
tree[sessionId][path]: FileNode[]
preview: { sessionId, path } | null
health
```

## 5. 实时同步规则

1. 切换会话：关闭上一个 EventSource → 拉取 `GET /sessions/:id?withEvents=1` → 以 `after=lastSeq` 建立新连接。
2. 收到事件：按 `seq` 去重追加；`run_status` 更新列表圆点；`file_change` 触发文件树刷新（节流 500ms）。
3. 断线：EventSource 自动重连并带 `Last-Event-ID`；UI 显示「重连中」徽章。
4. 非当前会话的状态变化：每 5s 轮询 `GET /sessions` 刷新列表状态（简单可靠，避免多连接）。
5. 发送遇到 409：toast「上一轮还在执行」，不清空输入。
6. 自动滚动：用户位于底部时跟随；上滚后停止跟随并显示「回到底部」。

## 6. 视觉与体验底线

- 空状态：无会话时引导「新建会话」并给出两个示例提示词；会话无消息时给示例。
- 所有异步操作有 loading/禁用态；所有错误有可读文案。
- 深浅色不强制，默认浅色，保证对比度可读。
- 长内容（工具输出、文件）不撑破布局：容器内滚动。
