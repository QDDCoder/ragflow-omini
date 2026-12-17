# ragflow-omini

业务层项目：基于 RAGFlow（底层知识检索）之上的企业封装，负责身份、机构权限、字段脱敏、MCP 接入和审计。

## 目录结构

```
src/app/            Next.js 应用（界面与 API 路由）
src/app/api/health/ 健康检查
docker-compose.yaml 业务数据库（PostgreSQL 16）的部署编排
prototype/          早期策略层原型（Python），已通过端到端测试，待迁移到 TypeScript
```

## 快速开始

```bash
cp .env.example .env          # 填写真实密码（.env 不提交到 git）
docker compose --env-file .env up -d omini-db
npm install
npm run dev                   # 开发模式，默认 http://localhost:3000
```

健康检查：`GET /api/health`

## 技术选型（暂定）

| 层 | 选型 | 说明 |
|---|---|---|
| 语言 | TypeScript | 全栈统一语言 |
| 应用框架 | Next.js（App Router） | 页面、API、MCP 服务 |
| UI 组件 | Ant Design | 管理后台、审核与录入表单 |
| 样式 | Tailwind CSS | 与 Ant Design 并用时需关闭 Tailwind 的 preflight，避免样式冲突 |
| ORM | Prisma | 管理业务数据库（PostgreSQL）的结构与迁移 |
| Agent | LangChain 生态 + deepagents | 工具调用编排；模型为自部署的 Qwen4-35B |
| 可视化 | Three.js | 待确认使用场景 |
| 知识库 | RAGFlow（外部服务，API 调用） | 不修改其源码 |
| 数据库 | PostgreSQL 16（业务库）；MySQL（源系统只读） | 源系统通过只读连接访问，不经过 Prisma |

## 当前状态

- 已完成：项目初始化、业务数据库部署、健康检查接口。
- 已验证（原型，模拟数据）：机构范围过滤、字段脱敏、小群体保护、只读数据库账号。
- 未完成：迁移策略层到 TypeScript、MCP 服务、豆包接入、审计、案例录入审核流程。

## 注意

- 业务数据库只绑定 127.0.0.1，不对外暴露。
- `.env` 含数据库密码，不要提交到版本库。
