// 账户与机构的权限规则测试。
// 只覆盖在访问数据库之前即可判定的分支（纯规则与参数校验），不需要真实数据库。
import { test, describe, before } from "node:test";
import assert from "node:assert/strict";
import type * as AccountsModule from "../src/server/accounts";
import type * as OrgsModule from "../src/server/organizations";
import type { Principal } from "../src/server/principal";

// db.ts 在导入时读取该变量；这里只需占位，不会真正连接。
process.env.OMINI_PG_URL ??= "postgresql://test:test@127.0.0.1:1/test";

let accounts: typeof AccountsModule;
let orgs: typeof OrgsModule;
before(async () => {
  accounts = await import("../src/server/accounts");
  orgs = await import("../src/server/organizations");
});

const SUPER: Principal = { userId: "s1", email: "s@x", role: "SUPER_ADMIN", orgIds: [], mustChangePassword: false, permissionTags: [] };
const ADMIN_A: Principal = { userId: "a1", email: "a@x", role: "ADMIN", orgIds: ["orgA"], mustChangePassword: false, permissionTags: [] };
const USER_A: Principal = { userId: "u1", email: "u@x", role: "USER", orgIds: ["orgA"], mustChangePassword: false, permissionTags: [] };

describe("canManageAccount", () => {
  test("超管可管理普通用户与管理员，但不能管理超管", () => {
    assert.equal(accounts.canManageAccount(SUPER, { role: "USER", orgIds: ["orgZ"] }), true);
    assert.equal(accounts.canManageAccount(SUPER, { role: "ADMIN", orgIds: [] }), true);
    assert.equal(accounts.canManageAccount(SUPER, { role: "SUPER_ADMIN", orgIds: [] }), false);
  });

  test("管理员只能管理范围内的普通用户", () => {
    assert.equal(accounts.canManageAccount(ADMIN_A, { role: "USER", orgIds: ["orgA"] }), true);
    assert.equal(accounts.canManageAccount(ADMIN_A, { role: "USER", orgIds: [] }), true);
    assert.equal(accounts.canManageAccount(ADMIN_A, { role: "USER", orgIds: ["orgA", "orgB"] }), false);
    assert.equal(accounts.canManageAccount(ADMIN_A, { role: "USER", orgIds: ["orgB"] }), false);
  });

  test("管理员不能管理管理员或超管", () => {
    assert.equal(accounts.canManageAccount(ADMIN_A, { role: "ADMIN", orgIds: ["orgA"] }), false);
    assert.equal(accounts.canManageAccount(ADMIN_A, { role: "SUPER_ADMIN", orgIds: [] }), false);
  });

  test("普通用户不能管理任何账户", () => {
    assert.equal(accounts.canManageAccount(USER_A, { role: "USER", orgIds: ["orgA"] }), false);
  });
});

describe("账户写操作的前置拒绝", () => {
  test("管理员不能新增管理员或超管", async () => {
    await assert.rejects(
      accounts.createAccount(ADMIN_A, { email: "n@x.com", role: "ADMIN", orgIds: [] }),
      accounts.ForbiddenError,
    );
    await assert.rejects(
      accounts.createAccount(ADMIN_A, { email: "n@x.com", role: "SUPER_ADMIN", orgIds: [] }),
      accounts.ForbiddenError,
    );
  });

  test("普通用户不能新增账户", async () => {
    await assert.rejects(
      accounts.createAccount(USER_A, { email: "n@x.com", role: "USER", orgIds: [] }),
      accounts.ForbiddenError,
    );
  });

  test("管理员不能变更角色", async () => {
    await assert.rejects(accounts.setAccountRole(ADMIN_A, "x", "ADMIN"), accounts.ForbiddenError);
  });

  test("邮箱格式不正确被拒绝", async () => {
    await assert.rejects(
      accounts.createAccount(SUPER, { email: "not-an-email", role: "USER", orgIds: [] }),
      accounts.ValidationError,
    );
  });

  test("改密：新密码过短被拒绝", async () => {
    await assert.rejects(
      accounts.changeOwnPassword(USER_A, { currentPassword: "old-password-1", newPassword: "short" }),
      accounts.ValidationError,
    );
  });

  test("改密：新密码与旧密码相同被拒绝", async () => {
    const same = "same-password-123";
    await assert.rejects(
      accounts.changeOwnPassword(USER_A, { currentPassword: same, newPassword: same }),
      accounts.ValidationError,
    );
  });
});

describe("机构写操作的前置拒绝", () => {
  test("只有超管可以新增机构", async () => {
    await assert.rejects(
      orgs.createOrganization(ADMIN_A, { code: "orgX", name: "X" }),
      accounts.ForbiddenError,
    );
  });

  test("机构编码格式校验", async () => {
    await assert.rejects(
      orgs.createOrganization(SUPER, { code: "a b!", name: "X" }),
      accounts.ValidationError,
    );
    await assert.rejects(
      orgs.createOrganization(SUPER, { code: "orgX", name: "   " }),
      accounts.ValidationError,
    );
  });
});
