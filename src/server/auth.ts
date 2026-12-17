import NextAuth, { type DefaultSession } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { db } from "./db";
import { recordAudit } from "./audit";
import type { Role } from "@/generated/prisma/client";

// 用于未找到账户时的哈希比对，使响应时间与"密码错误"接近，避免通过时间差枚举邮箱
const DUMMY_HASH = bcrypt.hashSync("dummy-password-for-timing", 12);

// 连续失败达到 MAX_FAILED_LOGINS 次后，临时锁定 LOCK_MINUTES 分钟
const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;

declare module "next-auth" {
  interface Session {
    user: { id: string; role: Role } & DefaultSession["user"];
  }
  interface User {
    role: Role;
  }
}

declare module "@auth/core/jwt" {
  interface JWT {
    uid?: string;
    role?: Role;
  }
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  session: { strategy: "jwt", maxAge: 8 * 60 * 60 },
  pages: { signIn: "/login" },
  providers: [
    Credentials({
      credentials: {
        email: { label: "邮箱", type: "email" },
        password: { label: "密码", type: "password" },
      },
      async authorize(credentials) {
        const email = String(credentials?.email ?? "").trim().toLowerCase();
        const password = String(credentials?.password ?? "");
        if (!email || !password) return null;

        const user = await db.user.findUnique({ where: { email } });
        const hash = user?.passwordHash ?? DUMMY_HASH;
        const passwordOk = await bcrypt.compare(password, hash);
        const now = new Date();
        const locked = !!user?.lockedUntil && user.lockedUntil > now;

        // 统一判断：账户不存在、已停用、锁定中、密码错误，都返回同一结果
        if (!user || locked || !passwordOk || user.status !== "ACTIVE") {
          if (user && !locked) {
            // 连续失败达到阈值则临时锁定，并清零计数
            const count = user.failedLoginCount + 1;
            const lock = count >= MAX_FAILED_LOGINS;
            await db.user.update({
              where: { id: user.id },
              data: {
                failedLoginCount: lock ? 0 : count,
                lockedUntil: lock ? new Date(now.getTime() + LOCK_MINUTES * 60_000) : null,
              },
            });
          }
          await recordAudit({ actorId: user?.id ?? null, action: "auth.login_failed", target: email });
          return null;
        }

        // 登录成功：清除失败计数
        if (user.failedLoginCount > 0 || user.lockedUntil) {
          await db.user.update({ where: { id: user.id }, data: { failedLoginCount: 0, lockedUntil: null } });
        }
        await recordAudit({ actorId: user.id, action: "auth.login" });
        return { id: user.id, email: user.email, name: user.name, role: user.role };
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user }) {
      // 登录时写入身份；之后的关键判断会重新查库，不完全依赖 JWT 中的角色
      if (user) {
        token.uid = user.id;
        token.role = user.role;
      }
      return token;
    },
    async session({ session, token }) {
      session.user.id = token.uid ?? "";
      session.user.role = token.role ?? "USER";
      return session;
    },
  },
});
