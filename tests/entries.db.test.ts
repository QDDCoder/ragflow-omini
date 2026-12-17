// 条目流程的数据库测试。需要 RUN_DB_TESTS=1，结束时清理本次前缀的数据。
// 注意：Entry 对用户与机构是 Restrict 删除，清理顺序为 条目 -> 用户 -> 机构。
import "dotenv/config";
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import type * as EntriesModule from "../src/server/entries";
import type * as AccountsModule from "../src/server/accounts";
import type * as DbModule from "../src/server/db";
import type { Principal } from "../src/server/principal";

const RUN = process.env.RUN_DB_TESTS === "1";
// 只含字母数字：Prisma startsWith 会把下划线当作通配符。
const PREFIX = `te${Date.now().toString(36)}x`;

let entries: typeof EntriesModule;
let errors: typeof AccountsModule;
let db: typeof DbModule.db;
let orgId: string;
let datasetId: string;
let editorP: Principal;
let reviewerP: Principal;
let selfReviewerP: Principal;
let entryId: string;
let withdrawId: string;

const pr = (id: string, email: string, tags: string[]): Principal => ({
  userId: id, email, role: "USER", orgIds: [orgId], mustChangePassword: false, permissionTags: tags,
});

// 模拟 RAGFlow 客户端：记录调用，返回固定文档 ID。
function fakeClient(docId: string, calls: string[]) {
  return {
    createDataset: async () => "ds-fake",
    uploadTextDocument: async () => { calls.push("upload"); return docId; },
    parseDocuments: async () => { calls.push("parse"); },
    deleteDocuments: async (_datasetId: string, ids: string[]) => { calls.push(`delete:${ids[0]}`); },
  };
}

before(async () => {
  if (!RUN) return;
  entries = await import("../src/server/entries");
  errors = await import("../src/server/accounts");
  db = (await import("../src/server/db")).db;

  const org = await db.organization.create({ data: { code: `${PREFIX}org`, name: "测试机构" } });
  orgId = org.id;
  // 本地知识库记录；ragflowDatasetId 为假值，任何真实同步调用都会失败而不会写入真实数据集
  const ds = await db.knowledgeDataset.create({
    data: { orgId, name: "测试知识库", ragflowDatasetId: `${PREFIX}ds` },
  });
  datasetId = ds.id;
  const mk = async (name: string, tags: string[]) => {
    const u = await db.user.create({
      data: {
        email: `${PREFIX}${name}@example.test`,
        passwordHash: await bcrypt.hash("x", 4),
        role: "USER",
        orgs: { create: [{ orgId }] },
      },
    });
    return pr(u.id, u.email, tags);
  };
  editorP = await mk("editor", ["entry_editor"]);
  reviewerP = await mk("reviewer", ["entry_reviewer"]);
  selfReviewerP = await mk("self", ["entry_editor", "entry_reviewer"]);
});

after(async () => {
  if (!RUN || !db) return;
  // 条目对知识库与用户为 Restrict：先删条目，再删知识库，最后删用户与机构
  await db.entry.deleteMany({ where: { orgId } });
  await db.knowledgeDataset.deleteMany({ where: { orgId } });
  await db.user.deleteMany({ where: { email: { startsWith: PREFIX } } });
  await db.organization.deleteMany({ where: { code: { startsWith: PREFIX } } });
  await db.$disconnect();
});

describe("数据库：条目流程", { skip: !RUN && "设置 RUN_DB_TESTS=1 才运行" }, () => {
  test("录入人创建草稿，版本为 1 并生成快照", async () => {
    entryId = await entries.createEntry(editorP, { datasetId, title: "标题一", body: "正文一" });
    const e = await db.entry.findUniqueOrThrow({ where: { id: entryId }, include: { versions: true } });
    assert.equal(e.status, "DRAFT");
    assert.equal(e.version, 1);
    assert.equal(e.versions.length, 1);
  });

  test("提交后待审核中不能修改", async () => {
    await entries.submitEntry(editorP, entryId);
    await assert.rejects(
      entries.updateEntry(editorP, entryId, { title: "新", body: "新" }),
      errors.ValidationError,
    );
  });

  test("驳回需要原因；驳回后可修改，版本递增并新增快照", async () => {
    await assert.rejects(
      entries.reviewEntry(reviewerP, entryId, { decision: "REJECTED", comment: "  " }),
      errors.ValidationError,
    );
    await entries.reviewEntry(reviewerP, entryId, { decision: "REJECTED", comment: "表述不清" });
    await entries.updateEntry(editorP, entryId, { title: "标题二", body: "正文二" });

    const e = await db.entry.findUniqueOrThrow({ where: { id: entryId }, include: { versions: true, reviews: true } });
    assert.equal(e.status, "DRAFT");
    assert.equal(e.version, 2);
    assert.equal(e.versions.length, 2);
    assert.equal(e.reviews.length, 1);
    assert.equal(e.reviews[0].autoApproved, false);
  });

  test("他人通过审核：状态为已通过，不标记为自动通过", async () => {
    await entries.submitEntry(editorP, entryId);
    await entries.reviewEntry(reviewerP, entryId, { decision: "APPROVED" });
    const e = await db.entry.findUniqueOrThrow({ where: { id: entryId }, include: { reviews: true } });
    assert.equal(e.status, "APPROVED");
    assert.equal(e.reviews.at(-1)?.autoApproved, false);
  });

  test("直通审核：提交人兼审核人通过时，标记为自动通过并写审计", async () => {
    const id = await entries.createEntry(selfReviewerP, { datasetId, title: "直通", body: "内容" });
    await entries.submitEntry(selfReviewerP, id);
    await entries.reviewEntry(selfReviewerP, id, { decision: "APPROVED" });

    const review = await db.entryReview.findFirstOrThrow({ where: { entryId: id } });
    assert.equal(review.autoApproved, true);
    const log = await db.auditLog.findFirst({ where: { action: "entry.auto_approve", target: id } });
    assert.ok(log, "应写入 entry.auto_approve 审计");
  });

  test("不能在范围外的知识库创建条目", async () => {
    const other = await db.organization.create({ data: { code: `${PREFIX}other`, name: "他机构" } });
    const otherDs = await db.knowledgeDataset.create({
      data: { orgId: other.id, name: "他库", ragflowDatasetId: `${PREFIX}other-ds` },
    });
    await assert.rejects(
      entries.createEntry(editorP, { datasetId: otherDs.id, title: "越权", body: "内容" }),
      errors.ForbiddenError,
    );
    await db.knowledgeDataset.delete({ where: { id: otherDs.id } });
    await db.organization.delete({ where: { id: other.id } });
  });

  test("审核通过后自动同步；未配置 RAGFlow 时记录为同步失败", async () => {
    const id = await entries.createEntry(editorP, { datasetId, title: "同步", body: "内容" });
    await entries.submitEntry(editorP, id);
    await entries.reviewEntry(reviewerP, id, { decision: "APPROVED" });
    const e = await db.entry.findUniqueOrThrow({ where: { id } });
    assert.equal(e.status, "APPROVED");
    assert.equal(e.syncStatus, "FAILED");
    assert.ok(e.syncError?.includes("RAGFLOW") || e.syncError?.includes("RAGFlow"));
  });

  test("同步成功后记录文档 ID 与版本，重复同步不重复上传", async () => {
    const id = await entries.createEntry(editorP, { datasetId, title: "同步2", body: "内容" });
    await entries.submitEntry(editorP, id);
    await entries.reviewEntry(reviewerP, id, { decision: "APPROVED" });

    const calls: string[] = [];
    const fake = {
      createDataset: async () => "x",
      uploadTextDocument: async () => { calls.push("upload"); return "doc-1"; },
      parseDocuments: async () => { calls.push("parse"); },
      deleteDocuments: async () => { calls.push("delete"); },
    };
    await entries.syncApprovedEntry(id, () => fake);
    await entries.syncApprovedEntry(id, () => fake);
    const e = await db.entry.findUniqueOrThrow({ where: { id } });
    assert.equal(e.syncStatus, "SYNCED");
    assert.equal(e.ragflowDocumentId, "doc-1");
    assert.equal(e.syncedVersion, e.version);
    assert.deepEqual(calls, ["upload", "parse"], "第二次应因已同步而跳过");
  });

  test("非创建人不能提交他人条目", async () => {
    const id = await entries.createEntry(editorP, { datasetId, title: "别人的", body: "内容" });
    await assert.rejects(entries.submitEntry(reviewerP, id), errors.ForbiddenError);
  });

  test("撤回已通过条目：状态为已撤回，保留历史版本；文档移除失败记为可重试", async () => {
    withdrawId = await entries.createEntry(editorP, { datasetId, title: "待撤回", body: "内容" });
    await entries.submitEntry(editorP, withdrawId);
    await entries.reviewEntry(reviewerP, withdrawId, { decision: "APPROVED" });

    // 先用模拟客户端同步成功，制造已发布的文档
    const calls: string[] = [];
    await entries.syncApprovedEntry(withdrawId, () => fakeClient("doc-w1", calls));
    assert.equal((await db.entry.findUniqueOrThrow({ where: { id: withdrawId } })).ragflowDocumentId, "doc-w1");

    // 撤回时未配置 RAGFlow，文档移除失败，但撤回结果不受影响
    await entries.withdrawEntry(reviewerP, withdrawId);
    const afterWithdraw = await db.entry.findUniqueOrThrow({ where: { id: withdrawId }, include: { versions: true } });
    assert.equal(afterWithdraw.status, "WITHDRAWN");
    assert.equal(afterWithdraw.syncStatus, "FAILED");
    assert.equal(afterWithdraw.ragflowDocumentId, "doc-w1");
    assert.equal(afterWithdraw.versions.length, 1, "撤回保留历史版本");

    // 注入模拟客户端重试移除文档
    await entries.unsyncEntryDocument(withdrawId, () => fakeClient("unused", calls));
    const afterUnsync = await db.entry.findUniqueOrThrow({ where: { id: withdrawId } });
    assert.equal(afterUnsync.ragflowDocumentId, null);
    assert.equal(afterUnsync.syncStatus, null);
    assert.ok(calls.includes("delete:doc-w1"), "应删除 RAGFlow 中的文档");
  });

  test("撤回后创建人可编辑并重新提交，版本递增", async () => {
    await entries.updateEntry(editorP, withdrawId, { title: "撤回后修改", body: "新内容" });
    let e = await db.entry.findUniqueOrThrow({ where: { id: withdrawId } });
    assert.equal(e.status, "DRAFT");
    assert.equal(e.version, 2);

    await entries.submitEntry(editorP, withdrawId);
    e = await db.entry.findUniqueOrThrow({ where: { id: withdrawId } });
    assert.equal(e.status, "PENDING_REVIEW");
  });

  test("软删除：写 deletedAt、列表不再返回、同步删除文档且保留历史", async () => {
    const id = await entries.createEntry(editorP, { datasetId, title: "待删除", body: "内容" });
    await entries.submitEntry(editorP, id);
    await entries.reviewEntry(reviewerP, id, { decision: "APPROVED" });

    const calls: string[] = [];
    await entries.syncApprovedEntry(id, () => fakeClient("doc-d1", calls));

    await entries.deleteEntry(reviewerP, id, () => fakeClient("unused", calls));
    const e = await db.entry.findUniqueOrThrow({ where: { id }, include: { versions: true } });
    assert.ok(e.deletedAt, "应写入 deletedAt");
    assert.equal(e.ragflowDocumentId, null);
    assert.ok(calls.includes("delete:doc-d1"), "删除应移除 RAGFlow 文档");
    assert.equal(e.versions.length, 1, "软删除保留历史版本");

    const list = await entries.listEntries(reviewerP);
    assert.ok(!list.some((x) => x.id === id), "已删除条目不应出现在列表");
  });

  test("删除时 RAGFlow 文档删除失败则中止，条目保留", async () => {
    const id = await entries.createEntry(editorP, { datasetId, title: "删除失败", body: "内容" });
    await entries.submitEntry(editorP, id);
    await entries.reviewEntry(reviewerP, id, { decision: "APPROVED" });
    await entries.syncApprovedEntry(id, () => fakeClient("doc-f1", []));

    const failing = {
      createDataset: async () => "x",
      uploadTextDocument: async () => "x",
      parseDocuments: async () => {},
      deleteDocuments: async () => { throw new Error("boom"); },
    };
    await assert.rejects(entries.deleteEntry(reviewerP, id, () => failing), errors.ValidationError);

    const e = await db.entry.findUniqueOrThrow({ where: { id } });
    assert.equal(e.deletedAt, null, "删除失败时条目应保留");
  });

  test("没有审核标签不能撤回或删除条目", async () => {
    const id = await entries.createEntry(editorP, { datasetId, title: "权限", body: "内容" });
    await assert.rejects(entries.withdrawEntry(editorP, id), errors.ForbiddenError);
    await assert.rejects(entries.deleteEntry(editorP, id, () => fakeClient("x", [])), errors.ForbiddenError);
  });
});
