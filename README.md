English | [简体中文](README.zh-CN.md)

# ragflow-omini

**Enterprise access control and governance for RAGFlow.**

## Philosophy

- **RAGFlow is the engine, the business layer is the gate.** Retrieval stays in RAGFlow. Who may see what, which fields are masked, and what gets logged is decided in one place: ragflow-omini.
- **Deny by default.** A user sees an organization's data only when that scope is explicitly granted. A request that mixes allowed and disallowed scopes is rejected as a whole, not partially answered.
- **Identity comes from the server, never the request.** Sessions and tokens are resolved on the server. Request bodies, model output, and prompts cannot assert who the caller is.
- **Fixed operations, no free-form access.** Queries run through reviewed, parameterized templates. Models choose business parameters, not SQL or raw retrieval filters.
- **Every decision is auditable.** Sign-ins, administrative changes, and data access are recorded.
- **Open and configurable.** The core stays generic. Deployment-specific data sources, masking rules, and field mappings are added through adapters and configuration.

## Features

- **Authentication**: local accounts through Auth.js v5 (Credentials with JWT sessions). Enterprise SSO (OIDC / SAML) is planned.
- **Account status enforced on every request**: a disabled account loses access immediately, not when its session expires.
- **Role-based access**: `SUPER_ADMIN`, `ADMIN`, and `USER`.
- **Super administrator bootstrap**: an idempotent script that never overwrites an existing account.
- **Audit log**: records sign-in attempts and administrative actions.
- **Planned**: organization-scoped knowledge base management, a review workflow for entries, a scoped query layer with masking, MCP endpoints with revocable access tokens, and agent tools.

## Screenshots

> Screenshots will be added once the admin console and the knowledge base views are in place.

<!-- ![Admin console](docs/images/admin-console.png) -->

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for the design and [`docs/PLAN.md`](docs/PLAN.md) for the phased plan.

## Tech stack

| Layer | Technology |
|---|---|
| Application | Next.js 16 (App Router), TypeScript |
| UI | Ant Design 6, Tailwind CSS 4 (Tailwind preflight disabled to avoid conflicts with Ant Design) |
| Authentication | Auth.js v5 (Credentials, JWT) |
| Database | PostgreSQL 16, accessed through Prisma 7 with `@prisma/adapter-pg` |
| Passwords | bcryptjs |
| Knowledge base | RAGFlow, used as an external service through its HTTP API |
| Agents (planned) | LangChain 1.x and deepagents |

## Requirements

- Node.js 20 or later
- Docker and Docker Compose (for PostgreSQL)
- A running RAGFlow instance (required for knowledge base features, not for sign-in)

## Quick start

```bash
# 1. Install dependencies
npm install

# 2. Configure the environment
cp .env.example .env
# Edit .env and set strong values for every secret

# 3. Start PostgreSQL (bound to 127.0.0.1 by default)
docker compose --env-file .env up -d omini-db

# 4. Apply database migrations
npx prisma migrate deploy

# 5. Create the first super administrator (run once)
npx tsx scripts/bootstrap-admin.ts

# 6. Start the development server
npm run dev
```

The app is available at `http://localhost:3000`. Sign in at `/login` with the super administrator account you created. The health endpoint is `GET /api/health`.

For production, run `npm run build` followed by `npm run start`.

## Configuration

| Variable | Required | Description |
|---|---|---|
| `OMINI_PG_DB`, `OMINI_PG_USER`, `OMINI_PG_PASSWORD`, `OMINI_PG_PORT` | Yes | Values used by the PostgreSQL container |
| `OMINI_PG_URL` | Yes | Connection string for Prisma and the app, for example `postgresql://USER:PASSWORD@127.0.0.1:PORT/DB` |
| `AUTH_SECRET` | Yes | Secret for signing sessions. Generate with `npx auth secret` |
| `AUTH_TRUST_HOST` | Depends | Set to `true` when running behind a reverse proxy |
| `OMINI_INIT_ADMIN_EMAIL`, `OMINI_INIT_ADMIN_PASSWORD` | Bootstrap only | Initial super administrator credentials. The password must be at least 12 characters. Remove them from the environment after bootstrap |

Never commit `.env`. It is excluded by `.gitignore`.

## Security

- The PostgreSQL port is bound to `127.0.0.1` and is not exposed publicly.
- Passwords are hashed with bcrypt. Sign-in takes similar time whether or not the account exists.
- Sign-in failures return one generic message.
- Session identity is read from the server-side session. Request bodies cannot set a user or role.
- Please report security issues privately rather than in a public issue.

## Roadmap

1. **Foundation** (current): authentication, account and organization administration, audit log
2. **Knowledge base**: categories, entry authoring, review workflow, RAGFlow synchronization
3. **Query**: organization-scoped retrieval, field masking, small-group protection
4. **Integrations**: MCP endpoint, access tokens, agent tools
5. **Enterprise**: OIDC / SAML sign-in, finer-grained permission labels, operations tooling

## Contributing

Issues and pull requests are welcome. Please keep changes focused, and do not include secrets, real hostnames, or personal data in commits or test fixtures.

## License

To be determined before the first public release.
