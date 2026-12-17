import { db } from "./db";
import { ForbiddenError, ValidationError } from "./accounts";
import type { Principal } from "./principal";
import type { EntryStatus } from "@/generated/prisma/client";
import { ragflowFromEnv, type RagflowClient } from "./adapters/ragflow";

// 条目录入与审核流程。
//
// 规则：
// - 录入需要标签 entry_editor；审核需要标签 entry_reviewer。二者都只作用于主体机构范围内的条目。
// - 草稿或被驳回的条目可修改，每次修改生成新版本快照；待审核中的条目不可修改。
// - 只有创建人可以修改与提交。
// - 直通审核（PLAN 2.3）：审核人与提交人为同一人时可直接通过，记录 autoApproved=true。
// - 状态变更与版本、审核记录、审计在同一事务中完成，并用条件更新防止并发覆盖。
// - 撤回（APPROVED → WITHDRAWN）：审核人执行，撤回后从 RAGFlow 移除已发布文档；条目可再次编辑并提交，历史版本保留。
// - 删除：审核人执行，软删除（写 deletedAt），条目不再出现在列表，版本与审核历史保留；删除前先移除 RAGFlow 中的文档与切片。

export const EDITOR_TAG = "entry_editor";
export const REVIEWER_TAG = "entry_reviewer";

const TITLE_MAX = 200;
const BODY_MAX = 50_000;

function hasTag(actor: Principal, code: string) {
  return actor.permissionTags.includes(code);
}

function inScope(actor: Principal, orgId: string) {
  return actor.orgIds.includes(orgId);
}

// 允许创建人修改与提交的状态：草稿、被驳回、已撤回。
function isEditableStatus(status: EntryStatus) {
  return status === "DRAFT" || status === "REJECTED" || status === "WITHDRAWN";
}

function validateContent(input: { title: string; body: string }) {
  const title = input.title.trim();
  const body = input.body.trim();
  if (!title) throw new ValidationError("标题不能为空");
  if (title.length > TITLE_MAX) throw new ValidationError(`标题不超过 ${TITLE_MAX} 字`);
  if (!body) throw new ValidationError("正文不能为空");
  if (body.length > BODY_MAX) throw new ValidationError(`正文不超过 ${BODY_MAX} 字`);
  return { title, body };
}

// 审计写入：同步相关的审计与业务状态同属一次更新，这里统一使用 auditOp。
import { auditOp } from "./audit";

export async function listEntries(actor: Principal, status?: "DRAFT" | "PENDING_REVIEW" | "APPROVED" | "REJECTED") {
  if (actor.orgIds.length === 0) return [];
  return db.entry.findMany({
    where: { orgId: { in: actor.orgIds }, deletedAt: null, ...(status ? { status } : {}) },
    select: {
      id: true, title: true, body: true, status: true, version: true, updatedAt: true,
      orgId: true, createdById: true, syncStatus: true, syncError: true,
      org: { select: { code: true } },
      createdBy: { select: { email: true } },
    },
    orderBy: { updatedAt: "desc" },
    take: 200,
  });
}

export async function createEntry(
  actor: Principal,
  input: { datasetId: string; title: string; body: string },
): Promise<string> {
  if (!hasTag(actor, EDITOR_TAG)) throw new ForbiddenError("你没有录入权限");
  const { title, body } = validateContent(input);
  // 机构由知识库决定，不接受单独传入，避免"知识库与机构不一致"
  const dataset = await db.knowledgeDataset.findUnique({
    where: { id: input.datasetId },
    select: { orgId: true },
  });
  if (!dataset) throw new ValidationError("知识库不存在");
  if (!inScope(actor, dataset.orgId)) throw new ForbiddenError("该知识库不在你的范围内");
  const orgId = dataset.orgId;

  return db.$transaction(async (tx) => {
    const entry = await tx.entry.create({
      data: {
        orgId, datasetId: input.datasetId, title, body,
        createdById: actor.userId, version: 1, syncStatus: null,
      },
      select: { id: true },
    });
    await tx.entryVersion.create({
      data: { entryId: entry.id, version: 1, title, body, createdById: actor.userId },
    });
    await tx.auditLog.create({
      data: { actorId: actor.userId, action: "entry.create", target: entry.id, detail: { orgId, datasetId: input.datasetId } },
    });
    return entry.id;
  });
}

async function loadEditable(actor: Principal, entryId: string) {
  const entry = await db.entry.findUnique({
    where: { id: entryId },
    select: { id: true, orgId: true, status: true, version: true, createdById: true, deletedAt: true },
  });
  if (!entry || entry.deletedAt) throw new ValidationError("条目不存在");
  if (!inScope(actor, entry.orgId)) throw new ForbiddenError("该条目不在你的范围内");
  if (entry.createdById !== actor.userId) throw new ForbiddenError("只有创建人可以修改或提交");
  return entry;
}

export async function updateEntry(
  actor: Principal,
  entryId: string,
  input: { title: string; body: string },
) {
  if (!hasTag(actor, EDITOR_TAG)) throw new ForbiddenError("你没有录入权限");
  const entry = await loadEditable(actor, entryId);
  if (!isEditableStatus(entry.status)) {
    throw new ValidationError("待审核或已通过的条目不能直接修改");
  }
  const { title, body } = validateContent(input);
  const nextVersion = entry.version + 1;

  await db.$transaction(async (tx) => {
    // 条件更新：版本号必须与读取时一致，否则说明已被他人修改
    const res = await tx.entry.updateMany({
      where: { id: entryId, version: entry.version, status: entry.status },
      data: { title, body, version: nextVersion, status: "DRAFT" },
    });
    if (res.count !== 1) throw new ValidationError("条目已被修改，请刷新后重试");
    await tx.entryVersion.create({
      data: { entryId, version: nextVersion, title, body, createdById: actor.userId },
    });
    await tx.auditLog.create({
      data: { actorId: actor.userId, action: "entry.update", target: entryId, detail: { version: nextVersion } },
    });
  });
}

export async function submitEntry(actor: Principal, entryId: string) {
  if (!hasTag(actor, EDITOR_TAG)) throw new ForbiddenError("你没有录入权限");
  const entry = await loadEditable(actor, entryId);
  if (!isEditableStatus(entry.status)) {
    throw new ValidationError("只有草稿、被驳回或已撤回的条目可以提交");
  }

  await db.$transaction(async (tx) => {
    const res = await tx.entry.updateMany({
      where: { id: entryId, version: entry.version, status: entry.status },
      data: { status: "PENDING_REVIEW" },
    });
    if (res.count !== 1) throw new ValidationError("条目状态已变化，请刷新后重试");
    await tx.auditLog.create({
      data: { actorId: actor.userId, action: "entry.submit", target: entryId, detail: { version: entry.version } },
    });
  });
}

export async function reviewEntry(
  actor: Principal,
  entryId: string,
  input: { decision: "APPROVED" | "REJECTED"; comment?: string },
) {
  if (!hasTag(actor, REVIEWER_TAG)) throw new ForbiddenError("你没有审核权限");
  const entry = await db.entry.findUnique({
    where: { id: entryId },
    select: { id: true, orgId: true, status: true, version: true, createdById: true },
  });
  if (!entry) throw new ValidationError("条目不存在");
  if (!inScope(actor, entry.orgId)) throw new ForbiddenError("该条目不在你的范围内");
  if (entry.status !== "PENDING_REVIEW") throw new ValidationError("只有待审核的条目可以审核");

  const comment = input.comment?.trim() || null;
  if (input.decision === "REJECTED" && !comment) throw new ValidationError("驳回时需填写原因");
  // 直通：审核人即提交人，且为通过时，记为自动通过
  const autoApproved = input.decision === "APPROVED" && actor.userId === entry.createdById;
  const nextStatus = input.decision;

  await db.$transaction(async (tx) => {
    const res = await tx.entry.updateMany({
      where: { id: entryId, version: entry.version, status: "PENDING_REVIEW" },
      data: { status: nextStatus },
    });
    if (res.count !== 1) throw new ValidationError("条目状态已变化，请刷新后重试");
    await tx.entryReview.create({
      data: {
        entryId,
        version: entry.version,
        reviewerId: actor.userId,
        decision: input.decision,
        autoApproved,
        comment,
      },
    });
    await tx.auditLog.create({
      data: {
        actorId: actor.userId,
        action: autoApproved ? "entry.auto_approve" : `entry.review_${input.decision.toLowerCase()}`,
        target: entryId,
        detail: { version: entry.version, comment },
      },
    });
  });

  // 通过后同步到 RAGFlow。放在事务之外：外部调用失败不影响审核结果，状态记录为 FAILED 供重试。
  if (input.decision === "APPROVED") {
    await syncApprovedEntry(entryId);
  }
}

// 把已通过的条目发布到 RAGFlow：删除旧文档（如有）→ 上传当前版本 → 触发切片。
// 幂等：若 syncedVersion 已等于当前版本且已同步，则直接返回。
export async function syncApprovedEntry(
  entryId: string,
  makeClient: () => RagflowClient = ragflowFromEnv,
): Promise<void> {
  const entry = await db.entry.findUnique({
    where: { id: entryId },
    select: {
      id: true, title: true, body: true, status: true, version: true, orgId: true,
      ragflowDocumentId: true, syncedVersion: true, syncStatus: true,
      dataset: { select: { ragflowDatasetId: true } },
    },
  });
  if (!entry || entry.status !== "APPROVED") throw new ValidationError("只有已通过的条目可以同步");
  if (!entry.dataset) throw new ValidationError("条目未关联知识库");
  if (entry.syncStatus === "SYNCED" && entry.syncedVersion === entry.version) return;

  const datasetId = entry.dataset.ragflowDatasetId;
  await db.entry.updateMany({
    where: { id: entryId, version: entry.version, status: "APPROVED" },
    data: { syncStatus: "PENDING", syncError: null },
  });

  try {
    const client = makeClient();
    if (entry.ragflowDocumentId) {
      // 删除旧文档，避免同一条目在知识库中出现多份内容
      await client.deleteDocuments(datasetId, [entry.ragflowDocumentId]);
    }
    const docId = await client.uploadTextDocument(
      datasetId,
      `${entry.id}-v${entry.version}.md`,
      `# ${entry.title}\n\n${entry.body}\n`,
    );
    await client.parseDocuments(datasetId, [docId]);

    await db.$transaction([
      db.entry.update({
        where: { id: entryId },
        data: { ragflowDocumentId: docId, syncedVersion: entry.version, syncStatus: "SYNCED", syncError: null },
      }),
      auditOp({ action: "entry.sync", target: entryId, detail: { version: entry.version, documentId: docId } }),
    ]);
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 300) : "未知错误";
    await db.$transaction([
      db.entry.update({ where: { id: entryId }, data: { syncStatus: "FAILED", syncError: message } }),
      auditOp({ action: "entry.sync_failed", target: entryId, detail: { version: entry.version, error: message } }),
    ]);
  }
}

// 审核人手动重试失败的同步：已通过条目重试发布，已撤回条目重试移除文档。
export async function retryEntrySync(actor: Principal, entryId: string) {
  if (!hasTag(actor, REVIEWER_TAG)) throw new ForbiddenError("你没有审核权限");
  const entry = await db.entry.findUnique({
    where: { id: entryId },
    select: { orgId: true, status: true, syncStatus: true, deletedAt: true },
  });
  if (!entry || entry.deletedAt) throw new ValidationError("条目不存在");
  if (!inScope(actor, entry.orgId)) throw new ForbiddenError("该条目不在你的范围内");
  if (entry.syncStatus !== "FAILED") throw new ValidationError("只有同步失败的条目可以重试");
  if (entry.status === "APPROVED") await syncApprovedEntry(entryId);
  else if (entry.status === "WITHDRAWN") await unsyncEntryDocument(entryId);
  else throw new ValidationError("当前状态不支持重试同步");
}

// 撤回已通过的条目：状态改为 WITHDRAWN，并从 RAGFlow 移除文档与切片。
// 撤回后条目可再次编辑并提交，历史版本保留。
export async function withdrawEntry(actor: Principal, entryId: string) {
  if (!hasTag(actor, REVIEWER_TAG)) throw new ForbiddenError("你没有审核权限");
  const entry = await db.entry.findUnique({
    where: { id: entryId },
    select: { id: true, orgId: true, status: true, version: true, deletedAt: true },
  });
  if (!entry || entry.deletedAt) throw new ValidationError("条目不存在");
  if (!inScope(actor, entry.orgId)) throw new ForbiddenError("该条目不在你的范围内");
  if (entry.status !== "APPROVED") throw new ValidationError("只有已通过的条目可以撤回");

  await db.$transaction(async (tx) => {
    const res = await tx.entry.updateMany({
      where: { id: entryId, status: "APPROVED", version: entry.version },
      data: { status: "WITHDRAWN" },
    });
    if (res.count !== 1) throw new ValidationError("条目状态已变化，请刷新后重试");
    await tx.auditLog.create({
      data: { actorId: actor.userId, action: "entry.withdraw", target: entryId, detail: { version: entry.version } },
    });
  });

  // 撤回后移除 RAGFlow 中的文档。放在事务之外：外部调用失败不影响撤回结果，状态记录为 FAILED 供重试。
  await unsyncEntryDocument(entryId);
}

// 从 RAGFlow 移除已撤回条目的文档与切片。幂等：没有已发布文档时仅清空同步状态。
export async function unsyncEntryDocument(
  entryId: string,
  makeClient: () => RagflowClient = ragflowFromEnv,
): Promise<void> {
  const entry = await db.entry.findUnique({
    where: { id: entryId },
    select: {
      id: true, status: true, deletedAt: true, ragflowDocumentId: true,
      dataset: { select: { ragflowDatasetId: true } },
    },
  });
  if (!entry || entry.deletedAt) throw new ValidationError("条目不存在");
  if (entry.status !== "WITHDRAWN") throw new ValidationError("只有已撤回的条目可以移除文档");

  // 没有已发布的文档：直接清空同步状态
  if (!entry.ragflowDocumentId) {
    await db.entry.update({
      where: { id: entryId },
      data: { syncedVersion: null, syncStatus: null, syncError: null },
    });
    return;
  }
  if (!entry.dataset) throw new ValidationError("条目未关联知识库");

  await db.entry.updateMany({
    where: { id: entryId, status: "WITHDRAWN" },
    data: { syncStatus: "PENDING", syncError: null },
  });

  try {
    await makeClient().deleteDocuments(entry.dataset.ragflowDatasetId, [entry.ragflowDocumentId]);
    await db.$transaction([
      db.entry.update({
        where: { id: entryId },
        data: { ragflowDocumentId: null, syncedVersion: null, syncStatus: null, syncError: null },
      }),
      auditOp({ action: "entry.unsync", target: entryId, detail: { documentId: entry.ragflowDocumentId } }),
    ]);
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 300) : "未知错误";
    await db.$transaction([
      db.entry.update({ where: { id: entryId }, data: { syncStatus: "FAILED", syncError: message } }),
      auditOp({ action: "entry.unsync_failed", target: entryId, detail: { error: message } }),
    ]);
  }
}

// 软删除条目：写 deletedAt，条目不再出现在列表，版本与审核历史保留。
// 删除前先移除 RAGFlow 中的文档与切片；移除失败则中止删除，条目保持可见以便重试。
export async function deleteEntry(
  actor: Principal,
  entryId: string,
  makeClient: () => RagflowClient = ragflowFromEnv,
) {
  if (!hasTag(actor, REVIEWER_TAG)) throw new ForbiddenError("你没有审核权限");
  const entry = await db.entry.findUnique({
    where: { id: entryId },
    select: {
      id: true, orgId: true, deletedAt: true, ragflowDocumentId: true,
      dataset: { select: { ragflowDatasetId: true } },
    },
  });
  if (!entry || entry.deletedAt) throw new ValidationError("条目不存在");
  if (!inScope(actor, entry.orgId)) throw new ForbiddenError("该条目不在你的范围内");

  if (entry.ragflowDocumentId) {
    if (!entry.dataset) throw new ValidationError("条目未关联知识库");
    try {
      await makeClient().deleteDocuments(entry.dataset.ragflowDatasetId, [entry.ragflowDocumentId]);
    } catch (error) {
      const message = error instanceof Error ? error.message.slice(0, 300) : "未知错误";
      throw new ValidationError(`RAGFlow 中的文档删除失败，条目未删除：${message}`);
    }
  }

  await db.$transaction(async (tx) => {
    const res = await tx.entry.updateMany({
      where: { id: entryId, deletedAt: null },
      data: {
        deletedAt: new Date(),
        ragflowDocumentId: null, syncedVersion: null, syncStatus: null, syncError: null,
      },
    });
    if (res.count !== 1) throw new ValidationError("条目已被删除，请刷新后重试");
    await tx.auditLog.create({
      data: {
        actorId: actor.userId,
        action: "entry.delete",
        target: entryId,
        detail: { documentId: entry.ragflowDocumentId },
      },
    });
  });
}

