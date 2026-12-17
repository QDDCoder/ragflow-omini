"use server";

import { redirect } from "next/navigation";
import { getPrincipal } from "@/server/principal";
import { changeOwnPassword, ForbiddenError, ValidationError } from "@/server/accounts";
import type { FormState } from "../admin/actions";

export async function changePasswordAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const actor = await getPrincipal();
  if (!actor) redirect("/login");

  const currentPassword = String(formData.get("currentPassword") ?? "");
  const newPassword = String(formData.get("newPassword") ?? "");
  const confirm = String(formData.get("confirm") ?? "");
  if (newPassword !== confirm) return { ok: false, message: "两次输入的新密码不一致" };

  try {
    await changeOwnPassword(actor, { currentPassword, newPassword });
  } catch (error) {
    if (error instanceof ValidationError || error instanceof ForbiddenError) {
      return { ok: false, message: error.message };
    }
    console.error(error);
    return { ok: false, message: "操作失败，请稍后重试" };
  }
  redirect("/admin");
}
