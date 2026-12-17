// 依赖数据库的账户与机构测试。
// 警告：直接连接 OMINI_PG_URL 指向的库。
// - 只有设置 RUN_DB_TESTS=1 才会运行，`npm test` 默认跳过。
// - 所有测试数据使用本次运行专属的前缀（test-<时间戳>-），结束时（包括失败时）删除这些账户与机构。
// - 审计日志是只追加的，测试产生的审计记录会保留，且 detail/target 中带有该前缀，便于事后识别。
import "dotenv/config";
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import type * as AccountsModule from "../src/server/accounts";
import type * as DbModule from "../src/server/db";
import type { Principal } from "../src/server/principal";

const RUN = process.env.RUN_DB_TESTS === "1";
const PREFIX = `test-${Date.now().toString(36)}-`;

let accounts: typeof AccountsModule;
let db: typeof DbModule.db;
let orgA: string;
let orgB: string;
let superPrincipal: Principal;
let adminPrincipal: Principal;
let userInA: string;
let userOutside: string;

const email = (name: string) => `${PREFIX}${name}@example.test`;

before(async () => {
  if (!RUN) return;
  accounts = await import("../src/server/accounts");
  db = (await import("../src/server/db")).db;

  // 本次测试的机构
  const a = await db.organization.create({ data: { code: `${PREFIX}A`, name: "测试机构A" } });
  const b = await db.organization.create({ data: { code: `${PREFIX}B`, name: "测试机构B" } });
  orgA = a.id;
  orgB = b.id;

  // 测试超管（直接写库，不经过被测函数）
  const sup = await db.user.create({
    data: {
      email: email("super"),
      passwordHash: await bcrypt.hash("super-password-123", 4),
      role: "SUPER_ADMIN",
    },
  });
  superPrincipal = { userId: sup.id, email: sup.email, role: "SUPER_ADMIN", orgIds: [], mustChangePassword: false, permissionTags: [] };

  // 测试管理员，仅拥有机构 A
  const adm = await db.user.create({
    data: {
      email: email("admin"),
      passwordHash: await bcrypt.hash("admin-password-123", 4),
      role: "ADMIN",
      orgs: { create: [{ orgId: orgA }] },
    },
  });
  adminPrincipal = { userId: adm.id, email: adm.email, role: "ADMIN", orgIds: [orgA], mustChangePassword: false, permissionTags: [] };

  // 范围内 / 范围外的普通用户
  const inA = await db.user.create({
    data: { email: email("in-a"), passwordHash: await bcrypt.hash("x", 4), role: "USER", orgs: { create: [{ orgId: orgA }] } },
  });
  const out = await db.user.create({
    data: { email: email("outside"), passwordHash: await bcrypt.hash("x", 4), role: "USER", orgs: { create: [{ orgId: orgB }] } },
  });
  userInA = inA.id;
  userOutside = out.id;
});

after(async () => {
  if (!RUN || !db) return;
  // 先删用户（令牌、机构关联随级联删除），再删机构。审计日志保留。
  await db.user.deleteMany({ where: { email: { startsWith: PREFIX } } });
  await db.organization.deleteMany({ where: { code: { startsWith: PREFIX } } });
  await db.$disconnect();
});

describe("数据库：账户管理", { skip: !RUN && "设置 RUN_DB_TESTS=1 才运行" }, () => {
  test("超管新增账户：写入角色、机构范围与改密标记，并返回初始密码", async () => {
    const created = await accounts.createAccount(superPrincipal, {
      email: email("new-user"),
      role: "USER",
      orgIds: [orgA],
    });
    const row = await db.user.findUniqueOrThrow({
      where: { email: created.email },
      include: { orgs: true },
    });
    assert.equal(row.role, "USER");
    assert.equal(row.mustChangePassword, true);
    assert.deepEqual(row.orgs.map((o) => o.orgId), [orgA]);
    assert.ok(await bcrypt.compare(created.tempPassword, row.passwordHash));
  });

  test("管理员新增账户时不能授予范围外的机构", async () => {
    await assert.rejects(
      accounts.createAccount(adminPrincipal, { email: email("bad-scope"), role: "USER", orgIds: [orgB] }),
      accounts.ForbiddenError,
    );
    const exists = await db.user.findUnique({ where: { email: email("bad-scope") } });
    assert.equal(exists, null);
  });

  test("管理员不能管理范围外的普通用户", async () => {
    await assert.rejects(
      accounts.setAccountStatus(adminPrincipal, userOutside, "DISABLED"),
      accounts.ForbiddenError,
    );
    const row = await db.user.findUniqueOrThrow({ where: { id: userOutside } });
    assert.equal(row.status, "ACTIVE");
  });

  test("停用账户：状态变为 DISABLED，并吊销其全部未吊销令牌", async () => {
    const target = await db.user.create({
      data: { email: email("to-disable"), passwordHash: "x", role: "USER", orgs: { create: [{ orgId: orgA }] } },
    });
    await db.apiToken.create({
      data: { userId: target.id, name: "t1", tokenHash: `${PREFIX}h1` },
    });
    await accounts.setAccountStatus(adminPrincipal, target.id, "DISABLED");

    const row = await db.user.findUniqueOrThrow({ where: { id: target.id }, include: { tokens: true } });
    assert.equal(row.status, "DISABLED");
    assert.ok(row.tokens.every((t) => t.revokedAt !== null));
  });

  test("超管账户不能被停用，即使由超管操作", async () => {
    const otherSuper = await db.user.create({
      data: { email: email("super-2"), passwordHash: "x", role: "SUPER_ADMIN" },
    });
    await assert.rejects(
      accounts.setAccountStatus(superPrincipal, otherSuper.id, "DISABLED"),
      accounts.ForbiddenError,
    );
  });

  test("重置密码：生成新密码、强制改密、吊销令牌", async () => {
    const target = await db.user.create({
      data: { email: email("to-reset"), passwordHash: "x", role: "USER", orgs: { create: [{ orgId: orgA }] } },
    });
    await db.apiToken.create({ data: { userId: target.id, name: "t2", tokenHash: `${PREFIX}h2` } });

    const tempPassword = await accounts.resetAccountPassword(adminPrincipal, target.id);
    const row = await db.user.findUniqueOrThrow({ where: { id: target.id }, include: { tokens: true } });
    assert.equal(row.mustChangePassword, true);
    assert.ok(await bcrypt.compare(tempPassword, row.passwordHash));
    assert.ok(row.tokens.every((t) => t.revokedAt !== null));
  });

  test("修改自己的密码：校验旧密码，成功后清除改密标记", async () => {
    const me = await db.user.create({
      data: {
        email: email("self-change"),
        passwordHash: await bcrypt.hash("old-password-123", 4),
        role: "USER",
        mustChangePassword: true,
        orgs: { create: [{ orgId: orgA }] },
      },
    });
    const principal: Principal = { userId: me.id, email: me.email, role: "USER", orgIds: [orgA], mustChangePassword: true, permissionTags: [] };

    await assert.rejects(
      accounts.changeOwnPassword(principal, { currentPassword: "wrong-password-1", newPassword: "new-password-123" }),
      accounts.ValidationError,
    );
    await accounts.changeOwnPassword(principal, { currentPassword: "old-password-123", newPassword: "new-password-123" });

    const row = await db.user.findUniqueOrThrow({ where: { id: me.id } });
    assert.equal(row.mustChangePassword, false);
    assert.ok(await bcrypt.compare("new-password-123", row.passwordHash));
  });

  test("超管变更角色成功；管理员变更角色被拒绝", async () => {
    const target = await db.user.create({
      data: { email: email("to-promote"), passwordHash: "x", role: "USER", orgs: { create: [{ orgId: orgA }] } },
    });
    await assert.rejects(accounts.setAccountRole(adminPrincipal, target.id, "ADMIN"), accounts.ForbiddenError);

    await accounts.setAccountRole(superPrincipal, target.id, "ADMIN");
    const row = await db.user.findUniqueOrThrow({ where: { id: target.id } });
    assert.equal(row.role, "ADMIN");
  });

  test("替换机构范围：旧范围被移除，新范围生效", async () => {
    const target = await db.user.create({
      data: { email: email("scope"), passwordHash: "x", role: "USER", orgs: { create: [{ orgId: orgA }] } },
    });
    await accounts.setAccountOrgs(superPrincipal, target.id, [orgB]);
    const row = await db.user.findUniqueOrThrow({ where: { id: target.id }, include: { orgs: true } });
    assert.deepEqual(row.orgs.map((o) => o.orgId), [orgB]);
  });
});
