// 条目流程的前置规则测试（不访问数据库）。
import { test, describe, before } from "node:test";
import assert from "node:assert/strict";
import type * as EntriesModule from "../src/server/entries";
import type * as AccountsModule from "../src/server/accounts";
import type { Principal } from "../src/server/principal";

process.env.OMINI_PG_URL ??= "postgresql://test:test@127.0.0.1:1/test";

let entries: typeof EntriesModule;
let errors: typeof AccountsModule;
before(async () => {
  entries = await import("../src/server/entries");
  errors = await import("../src/server/accounts");
});

const plain: Principal = { userId: "u", email: "u@x", role: "USER", orgIds: ["o1"], mustChangePassword: false, permissionTags: [] };
const editor: Principal = { ...plain, permissionTags: ["entry_editor"] };
const reviewer: Principal = { ...plain, permissionTags: ["entry_reviewer"] };

describe("条目流程：前置规则", () => {
  test("没有录入标签不能创建条目", async () => {
    await assert.rejects(entries.createEntry(plain, { datasetId: "d1", title: "t", body: "b" }), errors.ForbiddenError);
  });

  test("标题与正文不能为空", async () => {
    await assert.rejects(entries.createEntry(editor, { datasetId: "d1", title: "  ", body: "b" }), errors.ValidationError);
    await assert.rejects(entries.createEntry(editor, { datasetId: "d1", title: "t", body: "" }), errors.ValidationError);
  });

  test("没有审核标签不能审核", async () => {
    await assert.rejects(
      entries.reviewEntry(editor, "e1", { decision: "APPROVED" }),
      errors.ForbiddenError,
    );
  });

  test("没有审核标签不能撤回或删除条目", async () => {
    await assert.rejects(entries.withdrawEntry(editor, "e1"), errors.ForbiddenError);
    await assert.rejects(entries.deleteEntry(editor, "e1"), errors.ForbiddenError);
  });
});
