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

## 技术栈

- Next.js 16（App Router，TypeScript）：界面、API、MCP 服务
- PostgreSQL 16：权限、机构映射、审计、案例元数据（本机回环端口 5433）
- RAGFlow（外部服务，通过 HTTP API 调用，不修改其源码）
- 规划中：deepagents（Agent 编排）、Redis、RabbitMQ（按需使用）

## 当前状态

- 已完成：项目初始化、业务数据库部署、健康检查接口。
- 已验证（原型，模拟数据）：机构范围过滤、字段脱敏、小群体保护、只读数据库账号。
- 未完成：迁移策略层到 TypeScript、MCP 服务、豆包接入、审计、案例录入审核流程。

## 注意

- 业务数据库只绑定 127.0.0.1，不对外暴露。
- `.env` 含数据库密码，不要提交到版本库。
