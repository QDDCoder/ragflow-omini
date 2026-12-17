"use server";

import { revalidatePath } from "next/cache";
import { requirePrincipal } from "@/server/principal";
import * as entries from "@/server/entries";
import { ForbiddenError, ValidationError } from "@/server/accounts";
import type { FormState } from "../admin/actions";

function toFormError(error: unknown): FormState {
  if (error instanceof ForbiddenError || error instanceof ValidationError) {
    return { ok: false, message: error.message };
  }
  console.error(error);
  return { ok: false, message: "操作失败，请稍后重试" };
}

export async function createEntryAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const actor = await requirePrincipal();
  try {
    await entries.createEntry(actor, {
      datasetId: String(formData.get("datasetId") ?? ""),
      title: String(formData.get("title") ?? ""),
      body: String(formData.get("body") ?? ""),
    });
    revalidatePath("/entries");
    return { ok: true, message: "条目已保存为草稿" };
  } catch (error) {
    return toFormError(error);
  }
}

export async function updateEntryAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const actor = await requirePrincipal();
  try {
    await entries.updateEntry(actor, String(formData.get("entryId") ?? ""), {
      title: String(formData.get("title") ?? ""),
      body: String(formData.get("body") ?? ""),
    });
    revalidatePath("/entries");
    return { ok: true, message: "已保存为新版本" };
  } catch (error) {
    return toFormError(error);
  }
}

export async function submitEntryAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const actor = await requirePrincipal();
  try {
    await entries.submitEntry(actor, String(formData.get("entryId") ?? ""));
    revalidatePath("/entries");
    return { ok: true, message: "已提交审核" };
  } catch (error) {
    return toFormError(error);
  }
}

export async function reviewEntryAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const actor = await requirePrincipal();
  const decision = String(formData.get("decision") ?? "");
  if (decision !== "APPROVED" && decision !== "REJECTED") return { ok: false, message: "审核结果不合法" };
  try {
    await entries.reviewEntry(actor, String(formData.get("entryId") ?? ""), {
      decision,
      comment: String(formData.get("comment") ?? ""),
    });
    revalidatePath("/entries");
    return { ok: true, message: decision === "APPROVED" ? "已通过" : "已驳回" };
  } catch (error) {
    return toFormError(error);
  }
}

export async function retryEntrySyncAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const actor = await requirePrincipal();
  try {
    await entries.retryEntrySync(actor, String(formData.get("entryId") ?? ""));
    revalidatePath("/entries");
    return { ok: true, message: "已重新同步" };
  } catch (error) {
    return toFormError(error);
  }
}

export async function withdrawEntryAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const actor = await requirePrincipal();
  try {
    await entries.withdrawEntry(actor, String(formData.get("entryId") ?? ""));
    revalidatePath("/entries");
    return { ok: true, message: "已撤回" };
  } catch (error) {
    return toFormError(error);
  }
}

export async function deleteEntryAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const actor = await requirePrincipal();
  try {
    await entries.deleteEntry(actor, String(formData.get("entryId") ?? ""));
    revalidatePath("/entries");
    return { ok: true, message: "已删除" };
  } catch (error) {
    return toFormError(error);
  }
}
