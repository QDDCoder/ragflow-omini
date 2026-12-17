import { redirect } from "next/navigation";
import { auth } from "./auth";
import { db } from "./db";
import type { Role } from "@/generated/prisma/client";

// 当前操作主体。由服务端从会话解析，不接受请求体中的身份字段。
export type Principal = {
  userId: string;
  email: string;
  role: Role;
  orgIds: string[];
  mustChangePassword: boolean;
  // 权限标签代码，如 sensitive_view。由服务端从数据库加载。
  permissionTags: string[];
};

// 从会话获取主体，并重新查库确认账户仍然启用、角色未变更
export async function getPrincipal(): Promise<Principal | null> {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return null;

  const user = await db.user.findUnique({
    where: { id: userId },
    include: {
      orgs: { select: { orgId: true } },
      permissionTags: { select: { tag: { select: { code: true } } } },
    },
  });
  if (!user || user.status !== "ACTIVE") return null;

  return {
    userId: user.id,
    email: user.email,
    role: user.role,
    orgIds: user.orgs.map((o) => o.orgId),
    mustChangePassword: user.mustChangePassword,
    permissionTags: user.permissionTags.map((t) => t.tag.code),
  };
}

export async function requirePrincipal(allowedRoles?: Role[]): Promise<Principal> {
  const principal = await getPrincipal();
  if (!principal) redirect("/login");
  // 初始密码或被重置的账户，必须先修改密码
  if (principal.mustChangePassword) redirect("/change-password");
  if (allowedRoles && !allowedRoles.includes(principal.role)) redirect("/forbidden");
  return principal;
}
