import { redirect } from "next/navigation";
import { getPrincipal } from "@/server/principal";
import { AdminForm } from "../admin/AdminForm";
import { changePasswordAction } from "./actions";

// 改密页：首次登录或被重置后强制进入。不使用 requirePrincipal，以免与强制跳转形成循环。
export default async function ChangePasswordPage() {
  const principal = await getPrincipal();
  if (!principal) redirect("/login");

  return (
    <main className="mx-auto mt-24 max-w-sm p-6">
      <h1 className="mb-2 text-2xl font-semibold">修改密码</h1>
      <p className="mb-6 text-sm text-gray-500">
        {principal.mustChangePassword
          ? "首次登录需要先修改初始密码。"
          : "修改你的登录密码。"}
      </p>
      <AdminForm
        action={changePasswordAction}
        submitLabel="保存新密码"
        className="flex flex-col gap-4"
      >
        <input name="currentPassword" type="password" required autoComplete="current-password" placeholder="当前密码"
          className="rounded border border-gray-300 px-3 py-2 text-sm" />
        <input name="newPassword" type="password" required minLength={12} autoComplete="new-password" placeholder="新密码（至少 12 位）"
          className="rounded border border-gray-300 px-3 py-2 text-sm" />
        <input name="confirm" type="password" required minLength={12} autoComplete="new-password" placeholder="再次输入新密码"
          className="rounded border border-gray-300 px-3 py-2 text-sm" />
      </AdminForm>
    </main>
  );
}
