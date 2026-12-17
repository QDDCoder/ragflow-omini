import { requirePrincipal } from "@/server/principal";
import * as accounts from "@/server/accounts";
import * as orgs from "@/server/organizations";
import * as permissions from "@/server/permissions";
import * as knowledge from "@/server/knowledge";
import { AdminForm } from "./AdminForm";
import {
  createAccountAction,
  createOrganizationAction,
  createKnowledgeDatasetAction,
  createPermissionTagAction,
  setUserPermissionTagsAction,
  resetAccountPasswordAction,
  setAccountOrgsAction,
  setAccountRoleAction,
  setAccountStatusAction,
} from "./actions";

const ROLE_LABEL = { SUPER_ADMIN: "超级管理员", ADMIN: "管理员", USER: "普通用户" } as const;
const STATUS_LABEL = { ACTIVE: "启用", DISABLED: "停用" } as const;

// 管理后台：超管与管理员可见。所有数据与操作都经过领域层，权限在领域层判断。
export default async function AdminPage() {
  const actor = await requirePrincipal(["SUPER_ADMIN", "ADMIN"]);
  const isSuper = actor.role === "SUPER_ADMIN";

  const [users, orgList, tagList, datasets] = await Promise.all([
    accounts.listAccounts(actor),
    orgs.listOrganizations(actor),
    permissions.listPermissionTags(actor),
    knowledge.listKnowledgeDatasets(actor),
  ]);
  // 只能授予自己拥有的机构范围（超管除外）
  const grantableOrgs = isSuper ? orgList : orgList.filter((o) => actor.orgIds.includes(o.id));
  const grantableRoles = isSuper ? (["USER", "ADMIN", "SUPER_ADMIN"] as const) : (["USER"] as const);

  return (
    <main className="mx-auto max-w-6xl space-y-10 p-6">
      <header>
        <h1 className="mb-1 text-2xl font-semibold">管理后台</h1>
        <p className="text-sm text-gray-500">
          当前用户：{actor.email}（{ROLE_LABEL[actor.role]}）
        </p>
      </header>

      <section>
        <h2 className="mb-3 text-lg font-medium">新增账户</h2>
        <AdminForm action={createAccountAction} submitLabel="创建账户" className="flex flex-col gap-3 rounded border p-4">
          <div className="flex flex-wrap gap-3">
            <input name="email" type="email" required placeholder="邮箱"
              className="rounded border border-gray-300 px-3 py-1.5 text-sm" />
            <input name="name" placeholder="姓名（可选）"
              className="rounded border border-gray-300 px-3 py-1.5 text-sm" />
            <select name="role" defaultValue="USER" className="rounded border border-gray-300 px-3 py-1.5 text-sm">
              {grantableRoles.map((r) => (
                <option key={r} value={r}>{ROLE_LABEL[r]}</option>
              ))}
            </select>
          </div>
          <fieldset className="flex flex-wrap gap-3 text-sm">
            <legend className="mb-1 text-gray-500">机构范围</legend>
            {grantableOrgs.map((o) => (
              <label key={o.id} className="flex items-center gap-1">
                <input type="checkbox" name="orgIds" value={o.id} />
                {o.code} {o.name}
              </label>
            ))}
          </fieldset>
        </AdminForm>
      </section>

      <section>
        <h2 className="mb-3 text-lg font-medium">账户（{users.length}）</h2>
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b text-left">
              <th className="py-2">邮箱</th>
              <th>姓名</th>
              <th>角色</th>
              <th>状态</th>
              <th>机构范围</th>
              <th>权限标签</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => {
              const orgIds = u.orgs.map((o) => o.org.id);
              const manageable = accounts.canManageAccount(actor, { role: u.role, orgIds });
              const isSelf = u.id === actor.userId;
              const nextStatus = u.status === "ACTIVE" ? "DISABLED" : "ACTIVE";
              return (
                <tr key={u.id} className="border-b align-top">
                  <td className="py-2">
                    {u.email}
                    {u.mustChangePassword && <span className="ml-1 text-xs text-amber-600">（待改密）</span>}
                  </td>
                  <td>{u.name ?? "-"}</td>
                  <td>{ROLE_LABEL[u.role]}</td>
                  <td>{STATUS_LABEL[u.status]}</td>
                  <td className="text-xs text-gray-600">{u.orgs.map((o) => o.org.code).join(", ") || "-"}</td>
                  <td className="text-xs text-gray-600">{u.permissionTags.map((t) => t.tag.code).join(", ") || "-"}</td>
                  <td className="space-y-2 py-2">
                    {manageable && !isSelf && (
                      <AdminForm action={setAccountStatusAction} submitLabel={u.status === "ACTIVE" ? "停用" : "启用"}>
                        <input type="hidden" name="userId" value={u.id} />
                        <input type="hidden" name="status" value={nextStatus} />
                      </AdminForm>
                    )}
                    {manageable && !isSelf && (
                      <AdminForm action={resetAccountPasswordAction} submitLabel="重置密码">
                        <input type="hidden" name="userId" value={u.id} />
                      </AdminForm>
                    )}
                    {isSuper && u.role !== "SUPER_ADMIN" && !isSelf && (
                      <AdminForm action={setAccountRoleAction} submitLabel="保存角色">
                        <input type="hidden" name="userId" value={u.id} />
                        <select name="role" defaultValue={u.role} className="rounded border px-2 py-1 text-sm">
                          {(["USER", "ADMIN", "SUPER_ADMIN"] as const).map((r) => (
                            <option key={r} value={r}>{ROLE_LABEL[r]}</option>
                          ))}
                        </select>
                      </AdminForm>
                    )}
                    {isSuper && tagList.length > 0 && (
                      <AdminForm action={setUserPermissionTagsAction} submitLabel="保存标签">
                        <input type="hidden" name="userId" value={u.id} />
                        {tagList.map((t) => (
                          <label key={t.id} className="flex items-center gap-1 text-xs">
                            <input type="checkbox" name="tagIds" value={t.id}
                              defaultChecked={u.permissionTags.some((x) => x.tag.code === t.code)} />
                            {t.code}
                          </label>
                        ))}
                      </AdminForm>
                    )}
                    {manageable && (
                      <AdminForm action={setAccountOrgsAction} submitLabel="保存范围">
                        <input type="hidden" name="userId" value={u.id} />
                        {grantableOrgs.map((o) => (
                          <label key={o.id} className="flex items-center gap-1 text-xs">
                            <input type="checkbox" name="orgIds" value={o.id} defaultChecked={orgIds.includes(o.id)} />
                            {o.code}
                          </label>
                        ))}
                      </AdminForm>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      <section>
        <h2 className="mb-3 text-lg font-medium">权限标签（{tagList.length}）</h2>
        <table className="mb-4 w-full border-collapse text-sm">
          <thead>
            <tr className="border-b text-left">
              <th className="py-2">编码</th>
              <th>名称</th>
              <th>说明</th>
            </tr>
          </thead>
          <tbody>
            {tagList.map((t) => (
              <tr key={t.id} className="border-b">
                <td className="py-2">{t.code}</td>
                <td>{t.name}</td>
                <td className="text-gray-500">{t.description ?? "-"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {isSuper && (
          <AdminForm action={createPermissionTagAction} submitLabel="新增标签">
            <input name="code" required placeholder="编码（小写字母开头，如 sensitive_view）"
              className="rounded border border-gray-300 px-3 py-1.5 text-sm" />
            <input name="name" required placeholder="名称"
              className="rounded border border-gray-300 px-3 py-1.5 text-sm" />
            <input name="description" placeholder="说明（可选）"
              className="rounded border border-gray-300 px-3 py-1.5 text-sm" />
          </AdminForm>
        )}
      </section>

      <section>
        <h2 className="mb-3 text-lg font-medium">知识库（{datasets.length}）</h2>
        <table className="mb-4 w-full border-collapse text-sm">
          <thead>
            <tr className="border-b text-left">
              <th className="py-2">名称</th>
              <th>所属机构</th>
            </tr>
          </thead>
          <tbody>
            {datasets.map((d) => (
              <tr key={d.id} className="border-b">
                <td className="py-2">{d.name}</td>
                <td>{d.org.code}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {isSuper && (
          <AdminForm action={createKnowledgeDatasetAction} submitLabel="创建知识库">
            <select name="orgId" required className="rounded border border-gray-300 px-3 py-1.5 text-sm">
              {orgList.map((o) => <option key={o.id} value={o.id}>{o.code} {o.name}</option>)}
            </select>
            <input name="name" required maxLength={128} placeholder="知识库名称"
              className="rounded border border-gray-300 px-3 py-1.5 text-sm" />
          </AdminForm>
        )}
      </section>

      <section>
        <h2 className="mb-3 text-lg font-medium">机构（{orgList.length}）</h2>
        <table className="mb-4 w-full border-collapse text-sm">
          <thead>
            <tr className="border-b text-left">
              <th className="py-2">编码</th>
              <th>名称</th>
              <th>状态</th>
            </tr>
          </thead>
          <tbody>
            {orgList.map((o) => (
              <tr key={o.id} className="border-b">
                <td className="py-2">{o.code}</td>
                <td>{o.name}</td>
                <td>{STATUS_LABEL[o.status]}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {isSuper && (
          <AdminForm action={createOrganizationAction} submitLabel="新增机构">
            <input name="code" required placeholder="编码（字母数字，2-32 位）"
              className="rounded border border-gray-300 px-3 py-1.5 text-sm" />
            <input name="name" required placeholder="名称"
              className="rounded border border-gray-300 px-3 py-1.5 text-sm" />
          </AdminForm>
        )}
      </section>
    </main>
  );
}
