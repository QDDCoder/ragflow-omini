// 超级管理员初始化脚本。
// 用法：OMINI_INIT_ADMIN_EMAIL=... OMINI_INIT_ADMIN_PASSWORD=... npx tsx scripts/bootstrap-admin.ts
// 若已存在超级管理员则直接退出，不覆盖任何账户。
import "dotenv/config";
import bcrypt from "bcryptjs";
import { PrismaClient } from "../src/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { validateNewPassword } from "../src/server/password";

async function main() {
  const url = process.env.OMINI_PG_URL;
  const email = (process.env.OMINI_INIT_ADMIN_EMAIL ?? "").trim().toLowerCase();
  const password = process.env.OMINI_INIT_ADMIN_PASSWORD ?? "";

  if (!url) throw new Error("缺少 OMINI_PG_URL");
  if (!email.includes("@")) throw new Error("OMINI_INIT_ADMIN_EMAIL 格式不正确");
  const policyError = validateNewPassword(password, email);
  if (policyError) throw new Error(`初始密码不符合策略：${policyError}`);

  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  try {
    const existing = await db.user.count({ where: { role: "SUPER_ADMIN" } });
    if (existing > 0) {
      console.log("已存在超级管理员，未做任何修改。");
      return;
    }

    const passwordHash = await bcrypt.hash(password, 12);
    const user = await db.user.create({
      data: { email, name: "超级管理员", passwordHash, role: "SUPER_ADMIN", mustChangePassword: true },
    });
    await db.auditLog.create({
      data: { actorId: user.id, action: "admin.bootstrap", target: user.email },
    });
    console.log(`已创建超级管理员：${user.email}`);
  } finally {
    await db.$disconnect();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
