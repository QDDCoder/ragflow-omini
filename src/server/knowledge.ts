import { db } from "./db";
import { ForbiddenError, ValidationError } from "./accounts";
import { ragflowFromEnv, type RagflowClient } from "./adapters/ragflow";
import type { Principal } from "./principal";

// 知识库（分类）管理：每个知识库对应 RAGFlow 中的一个数据集。仅超管可以创建。
// 先在 RAGFlow 创建数据集，再写本地记录与审计。若本地写入失败，RAGFlow 中会留下孤立数据集，需人工清理（已在报错中说明）。

export async function listKnowledgeDatasets(actor: Principal) {
  if (actor.orgIds.length === 0 && actor.role !== "SUPER_ADMIN") return [];
  return db.knowledgeDataset.findMany({
    where: actor.role === "SUPER_ADMIN" ? {} : { orgId: { in: actor.orgIds } },
    select: { id: true, name: true, orgId: true, org: { select: { code: true } } },
    orderBy: { name: "asc" },
  });
}

export async function createKnowledgeDataset(
  actor: Principal,
  input: { orgId: string; name: string },
  makeClient: () => RagflowClient = ragflowFromEnv,
): Promise<string> {
  if (actor.role !== "SUPER_ADMIN") throw new ForbiddenError("只有超管可以创建知识库");
  const name = input.name.trim();
  if (!name || name.length > 128) throw new ValidationError("知识库名称需为 1-128 个字符");

  const org = await db.organization.findUnique({ where: { id: input.orgId }, select: { id: true, status: true } });
  if (!org || org.status !== "ACTIVE") throw new ValidationError("机构不存在或已停用");

  const ragflowDatasetId = await makeClient().createDataset(name);

  return db.$transaction(async (tx) => {
    const ds = await tx.knowledgeDataset.create({
      data: { orgId: input.orgId, name, ragflowDatasetId },
      select: { id: true },
    });
    await tx.auditLog.create({
      data: {
        actorId: actor.userId,
        action: "knowledge.create",
        target: ds.id,
        detail: { orgId: input.orgId, name, ragflowDatasetId },
      },
    });
    return ds.id;
  });
}

