import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { validateNewPassword } from "../src/server/password";

describe("密码策略", () => {
  test("长度不足 12 位被拒绝", () => {
    assert.ok(validateNewPassword("Abc-123xyz", "u@x.com"));
  });
  test("字符过于单一被拒绝", () => {
    assert.ok(validateNewPassword("aaaaaaaaaaaaaaaa"));
  });
  test("包含邮箱用户名被拒绝", () => {
    assert.ok(validateNewPassword("alice-2026-secret", "alice@x.com"));
  });
  test("合格密码通过", () => {
    assert.equal(validateNewPassword("correct-horse-42", "alice@x.com"), null);
  });
});
