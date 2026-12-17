import { db } from "./db";
import { auditOp } from "./audit";
import { ForbiddenError, ValidationError } from "./accounts";
import type { Principal } from "./principal";

// 权限标签管理。标签的新增、授予与撤销仅超管可操作：标签决定敏感字段的可见性，影响面大。
// 所有变更与审计写入同一事务。

const CODE_PATTERN = /^[a-z][a-z0-9_]{1,40}$/;

export async function listPermissionTags(actor: Principal) {
  if (actor.role !== "SUPER_ADMIN" && actor.role !== "ADMIN") throw new ForbiddenError("无权查看权限标签");
  return db.permissionTag.findMany({
    select: { id: true, code: true, name: true, description: true },
    orderBy: { code: "asc" },
  });
}

export async function createPermissionTag(
  actor: Principal,
  input: { code: string; name: string; description?: string },
): Promise<string> {
  if (actor.role !== "SUPER_ADMIN") throw new ForbiddenError("只有超管可以新增权限标签");

  const code = input.code.trim();
  const name = input.name.trim();
  if (!CODE_PATTERN.test(code)) throw new ValidationError("标签编码需以小写字母开头，仅含小写字母、数字、下划线，2-41 位");
  if (!name) throw new ValidationError("标签名称不能为空");
  if (await db.permissionTag.findUnique({ where: { code }, select: { id: true } })) {
    throw new ValidationError("该标签编码已存在");
  }

  const description = input.description?.trim() || null;
  return db.$transaction(async (tx) => {
    const tag = await tx.permissionTag.create({ data: { code, name, description }, select: { id: true } });
    await tx.auditLog.create({
      data: { actorId: actor.userId, action: "permission_tag.create", target: tag.id, detail: { code, name } },
    });
    return tag.id;
  });
}

// 整体替换用户的权限标签。新增的标签记录授予人；移除即撤销。
export async function setUserPermissionTags(actor: Principal, userId: string, tagIds: string[]) {
  if (actor.role !== "SUPER_ADMIN") throw new ForbiddenError("只有超管可以授予或撤销权限标签");

  const target = await db.user.findUnique({
    where: { id: userId },
    select: { id: true, permissionTags: { select: { tagId: true, tag: { select: { code: true } } } } },
  });
  if (!target) throw new ValidationError("账户不存在");

  const next = [...new Set(tagIds)];
  if (next.length > 0) {
    const found = await db.permissionTag.count({ where: { id: { in: next } } });
    if (found !== next.length) throw new ValidationError("包含不存在的权限标签");
  }

  const before = target.permissionTags.map((t) => t.tagId);
  const added = next.filter((id) => !before.includes(id));
  const removed = before.filter((id) => !next.includes(id));
  if (added.length === 0 && removed.length === 0) return;

  const codeOf = new Map(target.permissionTags.map((t) => [t.tagId, t.tag.code]));
  const allCodes = await db.permissionTag.findMany({
    where: { id: { in: [...added, ...removed] } },
    select: { id: true, code: true },
  });
  for (const t of allCodes) codeOf.set(t.id, t.code);

  await db.$transaction([
    db.userPermissionTag.deleteMany({ where: { userId, tagId: { in: removed } } }),
    db.userPermissionTag.createMany({
      data: added.map((tagId) => ({ userId, tagId, grantedById: actor.userId })),
    }),
    auditOp({
      actorId: actor.userId,
      action: "permission_tag.set",
      target: userId,
      detail: {
        granted: added.map((id) => codeOf.get(id) ?? id),
        revoked: removed.map((id) => codeOf.get(id) ?? id),
      },
    }),
  ]);
}
