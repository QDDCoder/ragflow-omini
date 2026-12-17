"use client";

import { useActionState, type ReactNode } from "react";
import type { FormState } from "./actions";

type Action = (prev: FormState, formData: FormData) => Promise<FormState>;

// 通用管理表单：提交后在表单旁显示结果或错误。
export function AdminForm({
  action,
  submitLabel,
  className,
  children,
}: {
  action: Action;
  submitLabel: string;
  className?: string;
  children: ReactNode;
}) {
  const [state, formAction, pending] = useActionState<FormState, FormData>(action, {
    ok: true,
    message: "",
  });

  return (
    <form action={formAction} className={className ?? "flex flex-wrap items-center gap-2"}>
      {children}
      <button
        type="submit"
        disabled={pending}
        className="rounded bg-blue-600 px-3 py-1 text-sm text-white hover:bg-blue-700 disabled:opacity-50"
      >
        {pending ? "提交中…" : submitLabel}
      </button>
      {state.message && (
        <span className={`text-sm ${state.ok ? "text-green-700" : "text-red-600"}`}>
          {state.message}
          {state.tempPassword && (
            <code className="ml-2 select-all rounded bg-gray-100 px-2 py-0.5">{state.tempPassword}</code>
          )}
        </span>
      )}
    </form>
  );
}
