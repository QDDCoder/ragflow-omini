# 开发进度记录

更新时间：2026-12-17。本文件用于在不同开发工具之间交接。长期设计见 [`ARCHITECTURE.md`](ARCHITECTURE.md)，分期规划与待决策事项见 [`PLAN.md`](PLAN.md)。

> 注意：`ARCHITECTURE.md` 的分期编号与 `PLAN.md` 不一致（前者把知识库放在第二期，后者放在第三期）。本记录按 `PLAN.md` 编号。

## 当前状态

- 所有改动**尚未提交到 git**（工作区约 19 处改动，包括新增的 migration 与 `tests/`）。
- 测试：`npm test` 通过 29 项（纯规则测试，不访问数据库）。
- 类型检查 `npx tsc --noEmit` 通过；`npx next build` 通过。
- 数据库：`.env` 中的 `OMINI_PG_URL` 指向本机 `127.0.0.1:5433/omini`，即 `docker-compose.yaml` 中的 `omini-db` 服务。以下 migration 已应用到该库。

## 已完成

### 第一期：认证、账户与机构

- Auth.js Credentials 登录，JWT 会话，每次请求重新查库确认账户状态。
- 登录失败锁定：连续失败 5 次锁定 15 分钟（`failedLoginCount`、`lockedUntil`）。
- 统一密码策略 `src/server/password.ts`：至少 12 位、字符不过于单一、不含邮箱用户名。
- 首次登录或被重置后强制改密（`mustChangePassword`），由 `requirePrincipal` 跳转到 `/change-password`。
- 账户管理（`src/server/accounts.ts`）：新增、启用/停用、变更角色、设置机构范围、管理员重置密码。停用或重置时吊销全部访问令牌。
- 机构管理（`src/server/organizations.ts`）：超管新增机构。
- 超管初始化脚本 `scripts/bootstrap-admin.ts`。

### 第二期：业务表与管理界面

- 权限标签（`src/server/permissions.ts`）：`PermissionTag` 与 `UserPermissionTag`。仅超管可新增、授予、撤销。`Principal` 携带 `permissionTags`。
- 管理后台 `/admin`：账户、机构、权限标签、知识库四个区块。

### 第三期（部分）：条目录入与审核

- 条目（`src/server/entries.ts`）：`Entry`、`EntryVersion`（版本快照）、`EntryReview`（审核记录）。
- 录入需要标签 `entry_editor`，审核需要 `entry_reviewer`，都只作用于机构范围内的条目。
- 草稿或被驳回的条目可修改（生成新版本）；待审核中不可修改；只有创建人可修改和提交。
- 驳回必须填写原因。
- 直通审核：审核人即提交人且通过时，记为 `autoApproved`，写入 `entry.auto_approve` 审计。
- 状态变更使用条件更新，防止并发覆盖。
- 页面 `/entries`。

### 第三期（部分）：撤回与删除同步

- 撤回（`withdrawEntry`）：已通过的条目由审核人撤回，状态改为 `WITHDRAWN`，随后从 RAGFlow 移除文档与切片。撤回后条目可再次编辑并提交，历史版本保留。
- 移除文档（`unsyncEntryDocument`）：对应发布流程的反向操作。成功则清空 `ragflowDocumentId`/`syncedVersion`/`syncStatus` 并写 `entry.unsync` 审计；失败记 `FAILED` 并保存错误，不影响撤回结果，可重试。
- 删除（`deleteEntry`）：审核人软删除条目，写入 `deletedAt`，条目不再出现在列表，版本与审核历史保留。删除前先移除 RAGFlow 中的文档与切片；移除失败则中止删除（抛 `ValidationError`），条目保持可见以便重试。
- 重试同步（`retryEntrySync`）：按状态分派——`APPROVED` 重试发布，`WITHDRAWN` 重试移除文档。
- `listEntries` 过滤 `deletedAt: null`。
- 页面 `/entries` 增加审核人的「撤回」「删除」按钮，以及已撤回条目的「重试同步」。

### RAGFlow 同步（代码完成，未联调）

- 适配器 `src/server/adapters/ragflow.ts`：创建数据集、上传文档（multipart）、触发切片、删除文档。接口依据 RAGFlow 官方 HTTP API 文档。API Key 仅服务端使用。
- 知识库（`src/server/knowledge.ts`）：`KnowledgeDataset` 对应一个 RAGFlow 数据集，归属机构。仅超管创建，创建时先调用 RAGFlow。
- 条目录入必须选择知识库，机构由知识库推导。
- 审核通过后自动同步（`syncApprovedEntry`）：删除旧文档（如有）→ 上传当前版本 → 触发切片。幂等：已同步到当前版本则跳过。
- 同步失败不影响审核结果，状态记为 `FAILED` 并保存错误信息；审核人可在页面点"重试同步"。

## 数据模型（Prisma）

迁移顺序：

1. `init`：User、Organization、UserOrganization、ApiToken、AuditLog
2. `login_lockout`：User 增加 failedLoginCount、lockedUntil
3. `phase2_business_tables`：PermissionTag、UserPermissionTag、Entry（初版）
4. `entry_workflow`：Entry 增加 version；新增 EntryVersion、EntryReview
5. `ragflow_sync`：新增 KnowledgeDataset、SyncStatus 枚举；Entry 增加 datasetId、ragflowDocumentId、syncedVersion、syncStatus、syncError
6. `entry_withdraw_delete`：EntryStatus 增加 WITHDRAWN；Entry 增加 deletedAt（软删除）

新增 schema 变更时使用 `npx prisma migrate dev --name <名称>`，之后执行 `npx prisma generate`（否则类型会过期）。

## 测试

| 命令 | 内容 | 是否访问数据库 |
|---|---|---|
| `npm test` | 全部纯规则与模拟测试（29 项） | 否 |
| `RUN_DB_TESTS=1 node --import tsx --test tests/accounts.db.test.ts` | 账户管理（9 项） | 是，写入后清理 |
| `RUN_DB_TESTS=1 node --import tsx --test tests/permissions.db.test.ts` | 权限标签（4 项） | 是，写入后清理 |
| `RUN_DB_TESTS=1 node --import tsx --test tests/entries.db.test.ts` | 条目流程、撤回与软删除（14 项） | 是，写入后清理 |

数据库测试的约定：

- 只有设置 `RUN_DB_TESTS=1` 才会运行。
- 测试数据使用本次运行专属的前缀，结束时删除。
- **前缀不能包含下划线**：Prisma 的 `startsWith` 把 `_` 当作 LIKE 通配符。`accounts.db.test.ts` 用 `test-<ts>-`，`permissions.db.test.ts` 和 `entries.db.test.ts` 用纯字母数字前缀。
- 审计日志是只追加的，测试产生的审计记录会保留。

## 已知问题与待办

### 需要确认

1. **RAGFlow 配置**：`.env` 中还没有 `RAGFLOW_BASE_URL`、`RAGFLOW_API_KEY`。本机 RAGFlow 在 `127.0.0.1:9380`，`/api/v1/datasets` 返回 401，说明接口可达、需要 Key。配置后需要做真实联调。
2. **数据集解析方式**：创建数据集固定使用 `parse_type: 1`、`parser_id: "general"`。是否需要其他默认配置待确认。
3. **默认决策**（PLAN 第 10 节"待决策"，我按合理默认实现）：
   - 录入标签 `entry_editor`、审核标签 `entry_reviewer` 需要超管在后台先创建并授予。
   - 超管不自动拥有录入或审核权限。
   - 超管账户不能被停用、降权或重置密码。
   - 权限标签只能由超管授予。

### 未完成

- **检索**：PLAN 要求检索使用当前有效版本，目前没有检索接口。
- **敏感信息检测**：PLAN 第 4 节要求录入时提示敏感信息，未实现。
- **知识库分类与访问范围**：目前只有"知识库属于机构"，没有更细的分类。
- **版本历史查看**：数据已保存，没有界面。
- **MCP 与 Agent**（第四期）：未开始。
- **OIDC/SAML、TOTP**（第五期）：未开始。
- **会话版本号**：改密或停用后，已签发的 JWT 网页会话仍有效直到 8 小时过期，只有停用和重置时才会通过每次请求查库生效（停用即时生效，改密不影响会话）。
- **锁定的自动化测试**：登录锁定逻辑在 NextAuth 的 `authorize` 中，尚无自动化测试。
- **条目与知识库的端到端测试**：RAGFlow 同步只测了适配器和模拟客户端，未与真实 RAGFlow 联调。

### 遗留数据

- 数据库中有一条非本次测试产生的用户：`test-admin@local.test`（创建于本地时间 13:46），未删除，需要确认是否保留。

### 工具与环境

- Context7 MCP 在当前会话中不可用，查询 RAGFlow 文档时改用了 WebFetch。
- `next lint` 未配置，未运行。

## 建议的下一步

1. 配置 RAGFlow 的 `RAGFLOW_BASE_URL` 与 `RAGFLOW_API_KEY`，做一次真实同步联调（创建知识库 → 录入 → 审核 → 同步 → 撤回 → 删除）。
2. 实现检索接口（只检索当前有效版本，使用 `document_ids` 过滤，结果经脱敏与小群体保护后返回）。
3. 提交当前改动（建议按第一期、第二期、第三期分提交）。
