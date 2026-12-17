// 权限标签的数据库测试。需要 RUN_DB_TESTS=1，结束时清理本次前缀的数据。
import "dotenv/config";
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import type * as PermissionsModule from "../src/server/permissions";
import type * as AccountsModule from "../src/server/accounts";
import type * as DbModule from "../src/server/db";
import type { Principal } from "../src/server/principal";

const RUN = process.env.RUN_DB_TESTS === "1";
// 只含小写字母和数字：Prisma 的 startsWith 会把下划线当作 LIKE 通配符，不能用于清理前缀。
const PREFIX = `tp${Date.now().toString(36)}x`;

let permissions: typeof PermissionsModule;
let errors: typeof AccountsModule;
let db: typeof DbModule.db;
let superP: Principal;
let userId: string;
let tagA: string;
let tagB: string;

before(async () => {
  if (!RUN) return;
  permissions = await import("../src/server/permissions");
  errors = await import("../src/server/accounts");
  db = (await import("../src/server/db")).db;
  const sup = await db.user.create({ data: { email: `${PREFIX}super@example.test`, passwordHash: "x", role: "SUPER_ADMIN" } });
  superP = { userId: sup.id, email: sup.email, role: "SUPER_ADMIN", orgIds: [], mustChangePassword: false, permissionTags: [] };
  const u = await db.user.create({ data: { email: `${PREFIX}u@example.test`, passwordHash: "x", role: "USER" } });
  userId = u.id;
  tagA = await permissions.createPermissionTag(superP, { code: `${PREFIX}a`, name: "A" });
  tagB = await permissions.createPermissionTag(superP, { code: `${PREFIX}b`, name: "B" });
});

after(async () => {
  if (!RUN || !db) return;
  await db.user.deleteMany({ where: { email: { startsWith: PREFIX } } });
  await db.permissionTag.deleteMany({ where: { code: { startsWith: PREFIX } } });
  await db.$disconnect();
});

describe("数据库：权限标签", { skip: !RUN && "设置 RUN_DB_TESTS=1 才运行" }, () => {
  test("超管授予标签，记录授予人", async () => {
    await permissions.setUserPermissionTags(superP, userId, [tagA]);
    const rows = await db.userPermissionTag.findMany({ where: { userId } });
    assert.deepEqual(rows.map((r) => r.tagId), [tagA]);
    assert.equal(rows[0].grantedById, superP.userId);
  });

  test("替换标签：撤销旧的、保留未变的、新增新的", async () => {
    await permissions.setUserPermissionTags(superP, userId, [tagB]);
    const rows = await db.userPermissionTag.findMany({ where: { userId } });
    assert.deepEqual(rows.map((r) => r.tagId), [tagB]);
  });

  test("标签变更写入审计，且包含标签编码", async () => {
    const logs = await db.auditLog.findMany({
      where: { action: "permission_tag.set", target: userId },
      orderBy: { createdAt: "desc" },
      take: 1,
    });
    assert.equal(logs.length, 1);
    const detail = logs[0].detail as { granted: string[]; revoked: string[] };
    assert.deepEqual(detail.granted, [`${PREFIX}b`]);
    assert.deepEqual(detail.revoked, [`${PREFIX}a`]);
  });

  test("不存在的标签被拒绝，且不产生部分写入", async () => {
    await assert.rejects(
      permissions.setUserPermissionTags(superP, userId, [tagA, "no-such-tag"]),
      errors.ValidationError,
    );
    const rows = await db.userPermissionTag.findMany({ where: { userId } });
    assert.deepEqual(rows.map((r) => r.tagId), [tagB]);
  });
});
