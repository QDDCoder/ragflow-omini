"use server";

import { revalidatePath } from "next/cache";
import { requirePrincipal } from "@/server/principal";
import * as accounts from "@/server/accounts";
import * as orgs from "@/server/organizations";
import * as permissions from "@/server/permissions";
import * as knowledge from "@/server/knowledge";
import type { Role, Status } from "@/generated/prisma/client";

// 注意：本文件只能导出 async 函数（类型除外）。
export type FormState = { ok: boolean; message: string; tempPassword?: string };

const ROLES: Role[] = ["SUPER_ADMIN", "ADMIN", "USER"];
const STATUSES: Status[] = ["ACTIVE", "DISABLED"];

function readRole(value: FormDataEntryValue | null): Role | null {
  const v = String(value ?? "") as Role;
  return ROLES.includes(v) ? v : null;
}

function readStatus(value: FormDataEntryValue | null): Status | null {
  const v = String(value ?? "") as Status;
  return STATUSES.includes(v) ? v : null;
}

function readOrgIds(formData: FormData): string[] {
  return formData.getAll("orgIds").map(String).filter(Boolean);
}

// 领域层的业务错误直接返回给用户；其他错误只记录日志，不暴露细节。
function toFormError(error: unknown): FormState {
  if (error instanceof accounts.ForbiddenError || error instanceof accounts.ValidationError) {
    return { ok: false, message: error.message };
  }
  console.error(error);
  return { ok: false, message: "操作失败，请稍后重试" };
}

export async function createAccountAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const actor = await requirePrincipal();
  const role = readRole(formData.get("role"));
  if (!role) return { ok: false, message: "角色不合法" };
  try {
    const created = await accounts.createAccount(actor, {
      email: String(formData.get("email") ?? ""),
      name: String(formData.get("name") ?? ""),
      role,
      orgIds: readOrgIds(formData),
    });
    revalidatePath("/admin");
    return {
      ok: true,
      message: `已创建 ${created.email}。初始密码只显示这一次，请安全地交给该用户，首次登录需修改。`,
      tempPassword: created.tempPassword,
    };
  } catch (error) {
    return toFormError(error);
  }
}

export async function setAccountStatusAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const actor = await requirePrincipal();
  const status = readStatus(formData.get("status"));
  if (!status) return { ok: false, message: "状态不合法" };
  try {
    await accounts.setAccountStatus(actor, String(formData.get("userId") ?? ""), status);
    revalidatePath("/admin");
    return { ok: true, message: status === "DISABLED" ? "账户已停用，访问令牌已吊销" : "账户已启用" };
  } catch (error) {
    return toFormError(error);
  }
}

export async function resetAccountPasswordAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const actor = await requirePrincipal();
  try {
    const tempPassword = await accounts.resetAccountPassword(actor, String(formData.get("userId") ?? ""));
    revalidatePath("/admin");
    return {
      ok: true,
      message: "密码已重置，并吊销其访问令牌。新密码只显示这一次，下次登录需修改：",
      tempPassword,
    };
  } catch (error) {
    return toFormError(error);
  }
}

export async function setAccountRoleAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const actor = await requirePrincipal();
  const role = readRole(formData.get("role"));
  if (!role) return { ok: false, message: "角色不合法" };
  try {
    await accounts.setAccountRole(actor, String(formData.get("userId") ?? ""), role);
    revalidatePath("/admin");
    return { ok: true, message: "角色已更新" };
  } catch (error) {
    return toFormError(error);
  }
}

export async function setAccountOrgsAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const actor = await requirePrincipal();
  try {
    await accounts.setAccountOrgs(actor, String(formData.get("userId") ?? ""), readOrgIds(formData));
    revalidatePath("/admin");
    return { ok: true, message: "机构范围已更新" };
  } catch (error) {
    return toFormError(error);
  }
}

export async function createOrganizationAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const actor = await requirePrincipal();
  try {
    await orgs.createOrganization(actor, {
      code: String(formData.get("code") ?? ""),
      name: String(formData.get("name") ?? ""),
    });
    revalidatePath("/admin");
    return { ok: true, message: "机构已创建" };
  } catch (error) {
    return toFormError(error);
  }
}

export async function createPermissionTagAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const actor = await requirePrincipal();
  try {
    await permissions.createPermissionTag(actor, {
      code: String(formData.get("code") ?? ""),
      name: String(formData.get("name") ?? ""),
      description: String(formData.get("description") ?? ""),
    });
    revalidatePath("/admin");
    return { ok: true, message: "权限标签已创建" };
  } catch (error) {
    return toFormError(error);
  }
}

export async function setUserPermissionTagsAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const actor = await requirePrincipal();
  try {
    await permissions.setUserPermissionTags(
      actor,
      String(formData.get("userId") ?? ""),
      formData.getAll("tagIds").map(String).filter(Boolean),
    );
    revalidatePath("/admin");
    return { ok: true, message: "权限标签已更新" };
  } catch (error) {
    return toFormError(error);
  }
}

export async function createKnowledgeDatasetAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const actor = await requirePrincipal();
  try {
    await knowledge.createKnowledgeDataset(actor, {
      orgId: String(formData.get("orgId") ?? ""),
      name: String(formData.get("name") ?? ""),
    });
    revalidatePath("/admin");
    revalidatePath("/entries");
    return { ok: true, message: "知识库已在 RAGFlow 中创建" };
  } catch (error) {
    return toFormError(error);
  }
}
