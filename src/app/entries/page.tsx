import { requirePrincipal } from "@/server/principal";
import * as entries from "@/server/entries";
import * as knowledge from "@/server/knowledge";
import { AdminForm } from "../admin/AdminForm";
import {
  createEntryAction,
  deleteEntryAction,
  retryEntrySyncAction,
  reviewEntryAction,
  submitEntryAction,
  updateEntryAction,
  withdrawEntryAction,
} from "./actions";

const STATUS_LABEL = {
  DRAFT: "草稿",
  PENDING_REVIEW: "待审核",
  APPROVED: "已通过",
  REJECTED: "已驳回",
  WITHDRAWN: "已撤回",
} as const;

// 条目页面：所有已登录用户可见，但仅显示机构范围内的条目；操作按标签与创建人控制，权限判断在领域层。
export default async function EntriesPage() {
  const actor = await requirePrincipal();
  const [list, datasets] = await Promise.all([
    entries.listEntries(actor),
    knowledge.listKnowledgeDatasets(actor),
  ]);
  const canEdit = actor.permissionTags.includes(entries.EDITOR_TAG);
  const canReview = actor.permissionTags.includes(entries.REVIEWER_TAG);

  return (
    <main className="mx-auto max-w-6xl space-y-10 p-6">
      <header>
        <h1 className="mb-1 text-2xl font-semibold">知识库条目</h1>
        <p className="text-sm text-gray-500">
          当前用户：{actor.email}
          {canEdit && "（录入）"}
          {canReview && "（审核）"}
        </p>
      </header>

      {canEdit && datasets.length > 0 && (
        <section>
          <h2 className="mb-3 text-lg font-medium">新建条目（草稿）</h2>
          <AdminForm action={createEntryAction} submitLabel="保存草稿" className="flex flex-col gap-3 rounded border p-4">
            <select name="datasetId" required className="w-80 rounded border border-gray-300 px-3 py-1.5 text-sm">
              {datasets.map((d) => <option key={d.id} value={d.id}>{d.org.code} / {d.name}</option>)}
            </select>
            <input name="title" required maxLength={200} placeholder="标题"
              className="rounded border border-gray-300 px-3 py-1.5 text-sm" />
            <textarea name="body" required rows={6} placeholder="正文"
              className="rounded border border-gray-300 px-3 py-1.5 text-sm" />
          </AdminForm>
        </section>
      )}

      <section>
        <h2 className="mb-3 text-lg font-medium">条目（{list.length}）</h2>
        {list.length === 0 && <p className="text-sm text-gray-500">暂无可见条目。</p>}
        <div className="space-y-4">
          {list.map((e) => {
            const isCreator = e.createdById === actor.userId;
            const editable = e.status === "DRAFT" || e.status === "REJECTED" || e.status === "WITHDRAWN";
            return (
              <article key={e.id} className="rounded border p-4">
                <div className="mb-2 flex flex-wrap items-center gap-3 text-sm">
                  <span className="font-medium">{e.title}</span>
                  <span className="rounded bg-gray-100 px-2 py-0.5 text-xs">{STATUS_LABEL[e.status]}</span>
                  <span className="text-xs text-gray-500">{e.org.code} · v{e.version} · {e.createdBy.email}</span>
                  {e.status === "APPROVED" && e.syncStatus === "SYNCED" && (
                    <span className="rounded bg-green-50 px-2 py-0.5 text-xs text-green-700">已同步</span>
                  )}
                  {e.status === "APPROVED" && e.syncStatus === "FAILED" && (
                    <span className="rounded bg-red-50 px-2 py-0.5 text-xs text-red-600" title={e.syncError ?? ""}>
                      同步失败：{e.syncError ?? "未知错误"}
                    </span>
                  )}
                  {e.status === "WITHDRAWN" && e.syncStatus === "FAILED" && (
                    <span className="rounded bg-red-50 px-2 py-0.5 text-xs text-red-600" title={e.syncError ?? ""}>
                      文档移除失败：{e.syncError ?? "未知错误"}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-start gap-4">
                  {isCreator && editable && canEdit && (
                    <AdminForm action={updateEntryAction} submitLabel="保存新版本" className="flex w-full flex-col gap-2">
                      <input type="hidden" name="entryId" value={e.id} />
                      <input name="title" required maxLength={200} defaultValue={e.title}
                        className="rounded border border-gray-300 px-3 py-1.5 text-sm" />
                      <textarea name="body" required rows={4} defaultValue={e.body}
                        className="rounded border border-gray-300 px-3 py-1.5 text-sm" />
                    </AdminForm>
                  )}
                  {isCreator && editable && canEdit && (
                    <AdminForm action={submitEntryAction} submitLabel="提交审核">
                      <input type="hidden" name="entryId" value={e.id} />
                    </AdminForm>
                  )}
                  {canReview && (e.status === "APPROVED" || e.status === "WITHDRAWN") && e.syncStatus === "FAILED" && (
                    <AdminForm action={retryEntrySyncAction} submitLabel="重试同步">
                      <input type="hidden" name="entryId" value={e.id} />
                    </AdminForm>
                  )}
                  {canReview && e.status === "PENDING_REVIEW" && (
                    <AdminForm action={reviewEntryAction} submitLabel="处理" className="flex flex-wrap items-center gap-2">
                      <input type="hidden" name="entryId" value={e.id} />
                      <select name="decision" className="rounded border px-2 py-1 text-sm">
                        <option value="APPROVED">通过</option>
                        <option value="REJECTED">驳回</option>
                      </select>
                      <input name="comment" placeholder="审核意见（驳回时必填）"
                        className="rounded border border-gray-300 px-3 py-1 text-sm" />
                    </AdminForm>
                  )}
                  {canReview && e.status === "APPROVED" && (
                    <AdminForm action={withdrawEntryAction} submitLabel="撤回">
                      <input type="hidden" name="entryId" value={e.id} />
                    </AdminForm>
                  )}
                  {canReview && (
                    <AdminForm action={deleteEntryAction} submitLabel="删除">
                      <input type="hidden" name="entryId" value={e.id} />
                    </AdminForm>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </section>
    </main>
  );
}
