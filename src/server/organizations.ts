import { db } from "./db";
import { auditOp } from "./audit";
import { ForbiddenError, ValidationError } from "./accounts";
import type { Principal } from "./principal";

// 机构管理：仅超管可以新增机构。机构范围的授予由 accounts.ts 负责。

export async function listOrganizations(actor: Principal) {
  if (actor.role !== "SUPER_ADMIN" && actor.role !== "ADMIN") throw new ForbiddenError("无权查看机构");
  return db.organization.findMany({
    select: { id: true, code: true, name: true, status: true },
    orderBy: { code: "asc" },
  });
}

export async function createOrganization(actor: Principal, input: { code: string; name: string }) {
  if (actor.role !== "SUPER_ADMIN") throw new ForbiddenError("只有超管可以新增机构");

  const code = input.code.trim();
  const name = input.name.trim();
  if (!/^[A-Za-z0-9_-]{2,32}$/.test(code)) throw new ValidationError("机构编码需为 2-32 位字母、数字、下划线或连字符");
  if (!name) throw new ValidationError("机构名称不能为空");
  if (await db.organization.findUnique({ where: { code }, select: { id: true } })) {
    throw new ValidationError("该机构编码已存在");
  }

  const org = await db.organization.create({ data: { code, name }, select: { id: true } });
  await auditOp({ actorId: actor.userId, action: "org.create", target: org.id, detail: { code, name } });
  return org.id;
}

// 当前主体可用的机构（用于录入表单等），不包含范围外的机构。
export async function listMyOrganizations(actor: Principal) {
  if (actor.orgIds.length === 0) return [];
  return db.organization.findMany({
    where: { id: { in: actor.orgIds }, status: "ACTIVE" },
    select: { id: true, code: true, name: true },
    orderBy: { code: "asc" },
  });
}
