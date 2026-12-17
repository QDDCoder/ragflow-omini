"use server";

import { AuthError } from "next-auth";
import { redirect } from "next/navigation";
import { signIn } from "@/server/auth";

export async function loginAction(formData: FormData) {
  const email = String(formData.get("email") ?? "");
  const password = String(formData.get("password") ?? "");
  try {
    await signIn("credentials", { email, password, redirectTo: "/admin" });
  } catch (error) {
    // 登录失败统一提示，不说明具体原因
    if (error instanceof AuthError) redirect("/login?error=1");
    throw error;
  }
}
