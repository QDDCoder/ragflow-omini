"""策略层原型：机构范围过滤、字段脱敏、小群体保护。

约束：
- 只使用固定的参数化 SQL 模板，不接受模型生成的 SQL。
- 机构范围由调用方的用户上下文决定，请求参数必须落在范围内。
- 返回给上层（LLM/MCP）的数据都经过脱敏。
"""

from dataclasses import dataclass, field
from typing import Iterable

import pymysql

MIN_GROUP_SIZE = 3  # 小群体保护阈值：样本数低于此值，不返回聚合结果


class PermissionDenied(Exception):
    pass


@dataclass(frozen=True)
class UserContext:
    user_id: str
    allowed_org_ids: frozenset
    roles: frozenset = field(default_factory=frozenset)

    def can_see_org(self, org_id: str) -> bool:
        return org_id in self.allowed_org_ids

    def has_role(self, role: str) -> bool:
        return role in self.roles


def mask_name(name: str) -> str:
    if not name:
        return name
    if len(name) == 1:
        return "*"
    return name[0] + "*" * (len(name) - 1)


def mask_id_card(id_card: str) -> str:
    if not id_card or len(id_card) < 10:
        return "****"
    return id_card[:6] + "********" + id_card[-4:]


class OminiPolicy:
    def __init__(self, conn_kwargs: dict):
        self._conn_kwargs = conn_kwargs

    def _conn(self):
        return pymysql.connect(cursorclass=pymysql.cursors.DictCursor, **self._conn_kwargs)

    def _check_orgs(self, user: UserContext, org_ids: Iterable[str]) -> list:
        org_ids = list(org_ids)
        if not org_ids:
            raise PermissionDenied("必须指定机构范围")
        for org_id in org_ids:
            if not user.can_see_org(org_id):
                raise PermissionDenied(f"无权访问机构: {org_id!r}")
        return org_ids

    def list_people(self, user: UserContext, org_ids: Iterable[str]) -> list:
        org_ids = self._check_orgs(user, org_ids)
        placeholders = ",".join(["%s"] * len(org_ids))
        sql = (
            "SELECT person_id, org_id, name, gender, age, id_card, disease_history, disability_level "
            f"FROM person WHERE org_id IN ({placeholders}) ORDER BY person_id"
        )
        with self._conn() as conn, conn.cursor() as cur:
            cur.execute(sql, org_ids)
            rows = cur.fetchall()

        result = []
        for r in rows:
            item = {
                "person_id": r["person_id"],
                "org_id": r["org_id"],
                "name": mask_name(r["name"]),
                "gender": r["gender"],
                "age_range": f"{(r['age'] // 10) * 10}-{(r['age'] // 10) * 10 + 9}",
                "id_card": mask_id_card(r["id_card"]),
                "disability_level": r["disability_level"],
            }
            # 病史属于更敏感的临床信息，只对具备 clinical 角色的用户返回
            if user.has_role("clinical"):
                item["disease_history"] = r["disease_history"]
            result.append(item)
        return result

    def vitals_summary(self, user: UserContext, org_id: str) -> dict:
        org_ids = self._check_orgs(user, [org_id])
        sql = (
            "SELECT COUNT(*) AS n, AVG(heart_rate) AS avg_hr, MIN(heart_rate) AS min_hr, "
            "MAX(heart_rate) AS max_hr FROM person WHERE org_id = %s"
        )
        with self._conn() as conn, conn.cursor() as cur:
            cur.execute(sql, org_ids)
            row = cur.fetchone()

        if row["n"] < MIN_GROUP_SIZE:
            return {"org_id": org_id, "suppressed": True, "reason": f"样本数不足{MIN_GROUP_SIZE}"}
        return {
            "org_id": org_id,
            "suppressed": False,
            "count": row["n"],
            "avg_heart_rate": round(float(row["avg_hr"]), 1),
            "min_heart_rate": row["min_hr"],
            "max_heart_rate": row["max_hr"],
        }
