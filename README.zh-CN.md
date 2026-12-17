[English](README.md) | 简体中文

# ragflow-omini

**为 RAGFlow 提供企业级的访问控制与治理。**

## 设计理念

- **RAGFlow 是引擎，业务层是闸门。** 检索能力留在 RAGFlow 中。谁能看到什么数据、哪些字段需要脱敏、什么行为需要记录，都在 ragflow-omini 统一决定。
- **默认拒绝。** 用户只能访问明确授权的机构范围。请求中只要混入未授权的范围，整体拒绝，不做部分返回。
- **身份只来自服务端。** 会话和令牌都在服务端解析。请求体、模型输出和提示词都无法声明调用者是谁。
- **固定操作，不开放任意访问。** 查询通过经过审阅的参数化模板执行。模型只选择业务参数，不生成 SQL，也不生成原始检索过滤条件。
- **每个决定都可审计。** 登录、管理操作和数据访问都会被记录。
- **开放且可配置。** 核心保持通用。部署相关的数据源、脱敏规则和字段映射通过适配器和配置接入。

## 功能

- **认证**：通过 Auth.js v5 使用本地账号（Credentials + JWT 会话）。企业统一登录（OIDC / SAML）已在规划中。
- **每次请求都检查账户状态**：账户被停用后立即失去访问权限，无需等待会话过期。
- **基于角色的访问**：`SUPER_ADMIN`、`ADMIN`、`USER`。
- **超级管理员初始化**：幂等脚本，不会覆盖已有账户。
- **审计日志**：记录登录尝试和管理操作。
- **规划中**：按机构范围管理知识库、条目审核流程、带脱敏的范围查询层、可吊销访问令牌的 MCP 端点，以及 Agent 工具。

## 截图

> 管理后台与知识库界面完成后，将在此添加截图。

<!-- ![管理后台](docs/images/admin-console.png) -->

设计详见 [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)，分期计划详见 [`docs/PLAN.md`](docs/PLAN.md)。

## 技术栈

| 层 | 技术 |
|---|---|
| 应用 | Next.js 16（App Router）、TypeScript |
| 界面 | Ant Design 6、Tailwind CSS 4（关闭 Tailwind 的 preflight，避免与 Ant Design 样式冲突） |
| 认证 | Auth.js v5（Credentials、JWT） |
| 数据库 | PostgreSQL 16，通过 Prisma 7 与 `@prisma/adapter-pg` 访问 |
| 密码 | bcryptjs |
| 知识库 | RAGFlow，作为外部服务通过 HTTP API 调用 |
| Agent（规划中） | LangChain 1.x、deepagents |

## 环境要求

- Node.js 20 或更高版本
- Docker 与 Docker Compose（用于运行 PostgreSQL）
- 运行中的 RAGFlow 实例（知识库功能需要；仅登录不需要）

## 快速开始

```bash
# 1. 安装依赖
npm install

# 2. 配置环境变量
cp .env.example .env
# 编辑 .env，为所有密钥设置强口令

# 3. 启动 PostgreSQL（默认只绑定 127.0.0.1）
docker compose --env-file .env up -d omini-db

# 4. 执行数据库迁移
npx prisma migrate deploy

# 5. 创建第一个超级管理员（仅需执行一次）
npx tsx scripts/bootstrap-admin.ts

# 6. 启动开发服务器
npm run dev
```

应用默认运行在 `http://localhost:3000`。使用刚创建的超管账号在 `/login` 登录。健康检查接口为 `GET /api/health`。

生产环境请执行 `npm run build`，再执行 `npm run start`。

## 配置

| 变量 | 是否必需 | 说明 |
|---|---|---|
| `OMINI_PG_DB`、`OMINI_PG_USER`、`OMINI_PG_PASSWORD`、`OMINI_PG_PORT` | 是 | PostgreSQL 容器使用的参数 |
| `OMINI_PG_URL` | 是 | Prisma 与应用使用的连接串，例如 `postgresql://USER:PASSWORD@127.0.0.1:PORT/DB` |
| `AUTH_SECRET` | 是 | 会话签名密钥，用 `npx auth secret` 生成 |
| `AUTH_TRUST_HOST` | 视情况 | 部署在反向代理之后时设为 `true` |
| `OMINI_INIT_ADMIN_EMAIL`、`OMINI_INIT_ADMIN_PASSWORD` | 仅初始化时 | 初始超管的账号和密码。密码至少 12 位。初始化完成后应从环境中移除 |

切勿提交 `.env`，它已被 `.gitignore` 排除。

## 安全

- PostgreSQL 端口只绑定 `127.0.0.1`，不对外暴露。
- 密码使用 bcrypt 哈希。无论账号是否存在，登录的耗时都相近。
- 登录失败统一返回同一条提示。
- 会话身份从服务端会话读取，请求体无法设置用户或角色。
- 安全问题请私下报告，不要公开提交 issue。

## 路线图

1. **基础**（当前）：认证、账户与机构管理、审计日志
2. **知识库**：分类、条目录入、审核流程、与 RAGFlow 同步
3. **查询**：按机构范围检索、字段脱敏、小群体保护
4. **集成**：MCP 端点、访问令牌、Agent 工具
5. **企业能力**：OIDC / SAML 登录、更细粒度的权限标签、运维工具

## 贡献

欢迎提交 issue 和 pull request。请保持改动聚焦，并确保提交内容和测试数据中不包含密钥、真实域名或个人信息。

## 许可证

首次公开发布前确定。
