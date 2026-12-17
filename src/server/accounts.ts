import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { db } from "./db";
import { auditOp } from "./audit";
import type { Principal } from "./principal";
import type { Role, Status } from "@/generated/prisma/client";
import { validateNewPassword } from "./password";

// 账户管理的领域函数。第一个参数恒为操作主体，权限判断只在此文件进行。
//
// 规则摘要：
// - SUPER_ADMIN：可管理全部账户，可设置任意角色、机构范围。
// - ADMIN：只能管理 USER 账户；只能新增 USER；只能把自己拥有的机构授予他人；不能改角色。
// - 超管账户不能被任何人停用或降权（包括其他超管）。
// - 停用账户时同时吊销其全部访问令牌；网页会话因每次请求都重新查库，立即失效。

export class ForbiddenError extends Error {}
export class ValidationError extends Error {}

type OrgIds = string[];

function assertCanManage(actor: Principal, target: { id: string; role: Role; orgIds: OrgIds }) {
  if (actor.role === "SUPER_ADMIN") return;
  if (actor.role !== "ADMIN") throw new ForbiddenError("无权管理账户");
  if (target.role !== "USER") throw new ForbiddenError("管理员只能管理普通账户");
  if (!target.orgIds.every((id) => actor.orgIds.includes(id))) {
    throw new ForbiddenError("该账户包含你无权管理的机构范围");
  }
}

// 仅用于界面显示控件，不作为安全判断依据；真正的校验在各写操作内再次执行。
export function canManageAccount(
  actor: Principal,
  target: { role: Role; orgIds: OrgIds },
): boolean {
  try {
    assertCanManage(actor, { id: "", ...target });
    return target.role !== "SUPER_ADMIN";
  } catch {
    return false;
  }
}

async function loadTarget(userId: string) {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { id: true, role: true, status: true, orgs: { select: { orgId: true } } },
  });
  if (!user) throw new ValidationError("账户不存在");
  return { id: user.id, role: user.role, status: user.status, orgIds: user.orgs.map((o) => o.orgId) };
}

async function assertOrgsGrantable(actor: Principal, orgIds: OrgIds) {
  const unique = [...new Set(orgIds)];
  if (actor.role !== "SUPER_ADMIN" && !unique.every((id) => actor.orgIds.includes(id))) {
    throw new ForbiddenError("只能授予你自己拥有的机构范围");
  }
  if (unique.length === 0) return unique;
  const found = await db.organization.count({ where: { id: { in: unique } } });
  if (found !== unique.length) throw new ValidationError("包含不存在的机构");
  return unique;
}

export async function listAccounts(actor: Principal) {
  if (actor.role !== "SUPER_ADMIN" && actor.role !== "ADMIN") throw new ForbiddenError("无权查看账户");
  return db.user.findMany({
    select: {
      id: true, email: true, name: true, role: true, status: true, mustChangePassword: true,
      createdAt: true,
      orgs: { select: { org: { select: { id: true, code: true, name: true } } } },
      permissionTags: { select: { tag: { select: { id: true, code: true } } } },
    },
    orderBy: { createdAt: "asc" },
  });
}

// 新增账户。返回一次性初始密码，由调用方展示一次，不写入审计或日志。
export async function createAccount(
  actor: Principal,
  input: { email: string; name?: string; role: Role; orgIds: OrgIds },
): Promise<{ email: string; tempPassword: string }> {
  if (actor.role === "ADMIN" && input.role !== "USER") {
    throw new ForbiddenError("管理员只能新增普通账户");
  }
  if (actor.role !== "SUPER_ADMIN" && actor.role !== "ADMIN") throw new ForbiddenError("无权新增账户");

  const email = input.email.trim().toLowerCase();
  if (!email.includes("@")) throw new ValidationError("邮箱格式不正确");
  if (await db.user.findUnique({ where: { email }, select: { id: true } })) {
    throw new ValidationError("该邮箱已存在");
  }

  const orgIds = await assertOrgsGrantable(actor, input.orgIds);
  const tempPassword = randomBytes(12).toString("base64url");
  const passwordHash = await bcrypt.hash(tempPassword, 12);

  const user = await db.user.create({
    data: {
      email,
      name: input.name?.trim() || null,
      passwordHash,
      role: input.role,
      mustChangePassword: true,
      orgs: { create: orgIds.map((orgId) => ({ orgId })) },
    },
    select: { id: true },
  });
  await auditOp({
    actorId: actor.userId,
    action: "account.create",
    target: user.id,
    detail: { email, role: input.role, orgIds },
  });
  return { email, tempPassword };
}

// 修改自己的密码。需验证当前密码；成功后清除"必须改密"标记。
// 注意：已签发的 JWT 网页会话不会因改密而失效，仍有效至其 8 小时过期；需要立即失效时应另行实现会话版本号。
export async function changeOwnPassword(
  actor: Principal,
  input: { currentPassword: string; newPassword: string },
) {
  const policyError = validateNewPassword(input.newPassword, actor.email);
  if (policyError) throw new ValidationError(policyError);
  if (input.newPassword === input.currentPassword) throw new ValidationError("新密码不能与当前密码相同");

  const user = await db.user.findUnique({ where: { id: actor.userId }, select: { passwordHash: true } });
  if (!user) throw new ForbiddenError("账户不存在");
  if (!(await bcrypt.compare(input.currentPassword, user.passwordHash))) {
    await auditOp({ actorId: actor.userId, action: "account.password_change_failed" });
    throw new ValidationError("当前密码不正确");
  }

  const passwordHash = await bcrypt.hash(input.newPassword, 12);
  await db.$transaction([
    db.user.update({
      where: { id: actor.userId },
      data: { passwordHash, mustChangePassword: false },
    }),
    auditOp({ actorId: actor.userId, action: "account.password_change" }),
  ]);
}

// 管理员重置他人密码：生成新的一次性初始密码，强制下次登录修改，并吊销该账户全部访问令牌。
// 超管账户不能被重置（与"超管不可被他人停用或降权"一致）；不能重置自己（请走改密流程）。
export async function resetAccountPassword(actor: Principal, userId: string): Promise<string> {
  const target = await loadTarget(userId);
  assertCanManage(actor, target);
  if (target.role === "SUPER_ADMIN") throw new ForbiddenError("超管账户不能被重置密码");
  if (actor.userId === userId) throw new ForbiddenError("请使用修改密码功能修改自己的密码");

  const tempPassword = randomBytes(12).toString("base64url");
  const passwordHash = await bcrypt.hash(tempPassword, 12);
  await db.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: userId },
      data: { passwordHash, mustChangePassword: true },
    });
    await tx.apiToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await tx.auditLog.create({
      data: { actorId: actor.userId, action: "account.password_reset", target: userId },
    });
  });
  return tempPassword;
}

export async function setAccountStatus(actor: Principal, userId: string, status: Status) {
  const target = await loadTarget(userId);
  assertCanManage(actor, target);
  if (target.role === "SUPER_ADMIN") throw new ForbiddenError("超管账户不能被停用");
  if (actor.userId === userId) throw new ForbiddenError("不能停用自己的账户");
  if (target.status === status) return;

  await db.$transaction(async (tx) => {
    await tx.user.update({ where: { id: userId }, data: { status } });
    if (status === "DISABLED") {
      await tx.apiToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }
    await tx.auditLog.create({
      data: {
        actorId: actor.userId,
        action: status === "DISABLED" ? "account.disable" : "account.enable",
        target: userId,
      },
    });
  });
}

export async function setAccountRole(actor: Principal, userId: string, role: Role) {
  if (actor.role !== "SUPER_ADMIN") throw new ForbiddenError("只有超管可以变更角色");
  const target = await loadTarget(userId);
  if (target.role === "SUPER_ADMIN") throw new ForbiddenError("超管账户不能被降权");
  if (actor.userId === userId) throw new ForbiddenError("不能变更自己的角色");
  if (target.role === role) return;

  await db.$transaction([
    db.user.update({ where: { id: userId }, data: { role } }),
    auditOp({
      actorId: actor.userId,
      action: "account.role_change",
      target: userId,
      detail: { from: target.role, to: role },
    }),
  ]);
}

// 整体替换账户的机构范围。变更前后都要求操作者有权管理该账户。
export async function setAccountOrgs(actor: Principal, userId: string, orgIds: OrgIds) {
  const target = await loadTarget(userId);
  assertCanManage(actor, target);
  const next = await assertOrgsGrantable(actor, orgIds);

  await db.$transaction([
    db.userOrganization.deleteMany({ where: { userId } }),
    db.userOrganization.createMany({ data: next.map((orgId) => ({ userId, orgId })) }),
    auditOp({
      actorId: actor.userId,
      action: "account.scope_change",
      target: userId,
      detail: { before: target.orgIds, after: next },
    }),
  ]);
}
