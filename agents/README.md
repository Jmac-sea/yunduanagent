# agents/

本目录存放**协作规则与 Agent 操作约定**，供人和 AI Agent 共同遵守。

## 文件索引

| 文件 | 说明 |
|---|---|
| [`GIT_COMMIT_CONVENTION.md`](./GIT_COMMIT_CONVENTION.md) | Git 提交规范：type/scope 约定、提交粒度、分支策略、提交前检查清单、Agent 专用约束 |

## 定位说明

这个目录不是业务代码，也不是文档（`docs/` 放的是方案、演示、验证记录这类**交付物**）。

`agents/` 放的是**约束**——回答"应该怎么做"而不是"做了什么"。它有两个用途：

1. **给自己看的检查表**：提交前对照 `GIT_COMMIT_CONVENTION.md` §6 逐条过一遍。
2. **给 AI Agent 的指令**：Agent 在本仓库动手前，应先读这里的规则，避免写出不合规的提交、把凭据推上去、或者攒一个几十个文件的大 commit。

## 补充约定

后续如有新规则（如代码风格、目录组织、依赖引入策略），按同样形式新增 md 文件，并更新本索引。

命名建议：

```
agents/
├── README.md                    # 本文件（索引入口）
├── GIT_COMMIT_CONVENTION.md     # Git 提交规范
├── CODE_STYLE.md                # 代码风格（待补充）
├── PROJECT_STRUCTURE.md         # 目录组织约定（待补充）
└── DEPENDENCY_POLICY.md         # 依赖引入策略（待补充）
```
