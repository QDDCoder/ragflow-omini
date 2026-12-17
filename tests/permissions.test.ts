// 权限标签的前置规则测试（不访问数据库）。
import { test, describe, before } from "node:test";
import assert from "node:assert/strict";
import type * as PermissionsModule from "../src/server/permissions";
import type * as AccountsModule from "../src/server/accounts";
import type { Principal } from "../src/server/principal";

process.env.OMINI_PG_URL ??= "postgresql://test:test@127.0.0.1:1/test";

let permissions: typeof PermissionsModule;
let errors: typeof AccountsModule;
before(async () => {
  permissions = await import("../src/server/permissions");
  errors = await import("../src/server/accounts");
});

const SUPER: Principal = { userId: "s1", email: "s@x", role: "SUPER_ADMIN", orgIds: [], mustChangePassword: false, permissionTags: [] };
const ADMIN: Principal = { userId: "a1", email: "a@x", role: "ADMIN", orgIds: ["o"], mustChangePassword: false, permissionTags: [] };

describe("权限标签规则", () => {
  test("管理员不能新增或授予权限标签", async () => {
    await assert.rejects(
      permissions.createPermissionTag(ADMIN, { code: "sensitive_view", name: "敏感" }),
      errors.ForbiddenError,
    );
    await assert.rejects(permissions.setUserPermissionTags(ADMIN, "u", []), errors.ForbiddenError);
  });

  test("标签编码格式校验", async () => {
    for (const bad of ["Sensitive", "1abc", "a-b", "x", "has space"]) {
      await assert.rejects(
        permissions.createPermissionTag(SUPER, { code: bad, name: "n" }),
        errors.ValidationError,
        `应拒绝编码 ${bad}`,
      );
    }
  });

  test("标签名称不能为空", async () => {
    await assert.rejects(
      permissions.createPermissionTag(SUPER, { code: "valid_code", name: "   " }),
      errors.ValidationError,
    );
  });
});
