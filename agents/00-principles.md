# 00 · 原则与工作流

## 1. SDD 工作流（每个里程碑循环）

1. **读规范**：读 09-roadmap 中当前里程碑 + 相关规范文件。
2. **定验收**：把里程碑的验收标准当作测试用例先写（或先列清单）。
3. **实现**：只实现当前里程碑范围，不抢跑。
4. **验证**：运行该里程碑的测试，全部通过。
5. **提交**：在 `develop` 上，一个里程碑一个（或几个）commit，格式见 GIT_COMMIT_CONVENTION（如 `feat(runner): ...`），里程碑编号写在 body。**每完成一个里程碑或小节点，提交后立即 push**（见 GIT_COMMIT_CONVENTION §3.6）。
6. **勾选**：在 09-roadmap 把验收项打勾；若偏离规范，先更新规范。

## 2. 设计原则

1. **真 CLI，不自研 Agent 循环**：服务端只做编排，不做工具调度。
2. **失败必须可见**：任何错误都要出现在对话流，禁止静默失败。
3. **不自动重试付费请求**：401/429/5xx 不重试。
4. **先落库再推送**：事件先写 `events` 拿 seq，再广播。
5. **状态可恢复**：除正在执行的一轮外，状态全部持久化；启动时回收残留状态。
6. **凭据零泄露**：只走环境变量；不进仓库、日志、前端响应。
7. **够用即止**：单用户，不做鉴权、多租户、分布式。

## 3. 编码约定

- 语言：JavaScript（ESM）+ JSDoc，不引入 TypeScript；共享事件定义放 `shared/events.js`。
- 后端：Fastify 路由放 `server/routes/`，业务逻辑在 `server/*.js` 模块，路由只做参数校验与转发。
- 日志：`pino`；禁止打印环境变量与 Authorization。
- 时间：统一毫秒时间戳（整数）。
- ID：会话/消息/run 用 `crypto.randomUUID()`。
- 路径：所有文件访问必须经过 `safeResolve(sessionRoot, userPath)`，前缀校验。
- 命名：文件 kebab-case，类型 PascalCase，函数 camelCase。
- Commit：严格遵循 [GIT_COMMIT_CONVENTION.md](GIT_COMMIT_CONVENTION.md)（10 种 type，subject ≤50 字符，一次提交一件事）。

## 4. 完成定义（DoD）

一个里程碑「完成」当且仅当：

- [ ] 功能满足规范与验收标准
- [ ] 对应测试通过（`npm test` 与该里程碑冒烟）
- [ ] `npm run lint`（`node --check` 全部源文件）通过
- [ ] 无硬编码凭据（`git grep -n "exam_"` 为空）
- [ ] 规范与实现一致（或已更新规范）
- [ ] 已 commit

## 5. 变更记录

| 日期 | 变更 | 原因 |
|---|---|---|
| 2026-12-03 | 初版规范 | 基于 docs/PLAN.md v2.0 |
| 2026-12-03 | 新增分支策略：develop → main → release；release 只读合并 | 明确发布流程，禁止在 main/release 开发 |
