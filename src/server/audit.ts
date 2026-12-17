import { db } from "./db";
import type { Prisma } from "@/generated/prisma/client";

export type AuditEntry = {
  actorId?: string | null;
  action: string;
  target?: string | null;
  detail?: Prisma.InputJsonValue;
  ip?: string | null;
};

// 返回审计写入的 Prisma 操作（未执行），便于放入 db.$transaction([...])，与业务变更同一事务提交。
export function auditOp(entry: AuditEntry) {
  return db.auditLog.create({
    data: {
      actorId: entry.actorId ?? null,
      action: entry.action,
      target: entry.target ?? null,
      detail: entry.detail ?? undefined,
      ip: entry.ip ?? null,
    },
  });
}

// 独立写入审计日志。敏感字段（密码、令牌明文）不得放入 detail。
export async function recordAudit(entry: AuditEntry): Promise<void> {
  await auditOp(entry);
}
