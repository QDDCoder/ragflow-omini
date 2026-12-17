import { loginAction } from "./actions";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;
  return (
    <main className="mx-auto mt-24 max-w-sm p-6">
      <h1 className="mb-6 text-2xl font-semibold">登录 ragflow-omini</h1>
      {error && (
        <p className="mb-4 rounded bg-red-50 p-3 text-sm text-red-600">
          邮箱或密码错误，或账户已停用。
        </p>
      )}
      <form action={loginAction} className="flex flex-col gap-4">
        <label className="flex flex-col gap-1 text-sm">
          邮箱
          <input name="email" type="email" required autoComplete="username"
            className="rounded border border-gray-300 px-3 py-2" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          密码
          <input name="password" type="password" required autoComplete="current-password"
            className="rounded border border-gray-300 px-3 py-2" />
        </label>
        <button type="submit"
          className="rounded bg-blue-600 px-4 py-2 text-white hover:bg-blue-700">
          登录
        </button>
      </form>
    </main>
  );
}
