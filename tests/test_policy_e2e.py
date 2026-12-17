"""端到端测试：使用模拟数据库（omini_test）验证策略层。

运行前需要 .env（由部署时生成，已被 git 忽略）。
"""

import os
from pathlib import Path

import pymysql
import pytest

from omini_policy.policy import OminiPolicy, PermissionDenied, UserContext


def _load_env(path: Path) -> dict:
    env = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        if "=" in line and not line.startswith("#"):
            k, v = line.split("=", 1)
            env[k.strip()] = v.strip()
    return env


ENV = _load_env(Path(__file__).resolve().parent.parent / ".env")
CONN = dict(
    host=ENV["OMINI_DB_HOST"],
    port=int(ENV["OMINI_DB_PORT"]),
    user=ENV["OMINI_DB_USER"],
    password=ENV["OMINI_DB_PASSWORD"],
    database=ENV["OMINI_DB_NAME"],
    charset="utf8mb4",
)


@pytest.fixture(scope="module")
def policy():
    return OminiPolicy(CONN)


@pytest.fixture
def user_a():
    # 普通用户，只能看机构 A
    return UserContext(user_id="u_a", allowed_org_ids=frozenset({"ORG_A"}))


@pytest.fixture
def user_ab_clinical():
    # 临床用户，可以看机构 A 和 B
    return UserContext(
        user_id="u_ab",
        allowed_org_ids=frozenset({"ORG_A", "ORG_B"}),
        roles=frozenset({"clinical"}),
    )


def test_user_sees_only_own_org(policy, user_a):
    rows = policy.list_people(user_a, ["ORG_A"])
    assert len(rows) == 3
    assert {r["org_id"] for r in rows} == {"ORG_A"}


def test_cross_org_request_is_denied(policy, user_a):
    with pytest.raises(PermissionDenied):
        policy.list_people(user_a, ["ORG_B"])


def test_mixed_request_is_denied_entirely(policy, user_a):
    # 请求中混入无权机构，整体拒绝，不返回任何部分结果
    with pytest.raises(PermissionDenied):
        policy.list_people(user_a, ["ORG_A", "ORG_B"])


def test_sql_injection_in_org_is_denied(policy, user_a):
    payload = "ORG_A' OR '1'='1"
    with pytest.raises(PermissionDenied):
        policy.list_people(user_a, [payload])


def test_empty_scope_is_denied(policy, user_a):
    with pytest.raises(PermissionDenied):
        policy.list_people(user_a, [])


def test_names_and_id_cards_are_masked(policy, user_a):
    rows = policy.list_people(user_a, ["ORG_A"])
    for r in rows:
        assert "测试" not in r["name"]          # 姓名中段被遮蔽
        assert "*" in r["name"]
        assert r["id_card"].startswith(tuple("0123456789"))
        assert "********" in r["id_card"]        # 身份证中段被遮蔽
    assert rows[0]["id_card"] == "110101********1234"


def test_age_is_returned_as_range_not_exact(policy, user_a):
    rows = policy.list_people(user_a, ["ORG_A"])
    assert all("age" not in r for r in rows)
    assert {r["age_range"] for r in rows} == {"70-79", "80-89", "60-69"}


def test_disease_history_hidden_without_clinical_role(policy, user_a):
    rows = policy.list_people(user_a, ["ORG_A"])
    assert all("disease_history" not in r for r in rows)


def test_disease_history_visible_with_clinical_role(policy, user_ab_clinical):
    rows = policy.list_people(user_ab_clinical, ["ORG_A"])
    assert all("disease_history" in r for r in rows)
    assert {r["disease_history"] for r in rows} == {"高血压", "糖尿病", "冠心病"}


def test_multi_org_user_sees_both(policy, user_ab_clinical):
    rows = policy.list_people(user_ab_clinical, ["ORG_A", "ORG_B"])
    assert len(rows) == 5


def test_vitals_summary_allowed_for_large_group(policy, user_a):
    s = policy.vitals_summary(user_a, "ORG_A")
    assert s["suppressed"] is False
    assert s["count"] == 3
    assert s["min_heart_rate"] == 70 and s["max_heart_rate"] == 92


def test_vitals_summary_suppressed_for_small_group(policy, user_ab_clinical):
    # 机构 B 只有 2 人，低于阈值，不返回聚合值（防止反推个人）
    s = policy.vitals_summary(user_ab_clinical, "ORG_B")
    assert s["suppressed"] is True
    assert "avg_heart_rate" not in s


def test_vitals_summary_denied_cross_org(policy, user_a):
    with pytest.raises(PermissionDenied):
        policy.vitals_summary(user_a, "ORG_B")


def test_database_account_is_read_only(policy):
    # 即使策略层出现漏洞，数据库账号本身也不能写入
    with pytest.raises(pymysql.err.OperationalError):
        conn = pymysql.connect(**CONN)
        try:
            with conn.cursor() as cur:
                cur.execute("UPDATE person SET name='x' WHERE person_id='P1'")
                conn.commit()
        finally:
            conn.close()
