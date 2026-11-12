"""``tests/schema_once.py`` against a real Postgres: a reset leaves what a rebuild leaves, and a leak is repaired.

Runs only when ``TEST_DATABASE_URL`` points at a throwaway local ``*_test`` database (the per-worker database under
pytest-xdist). Every test ends with the database at head and empty.
"""

import os

import pytest

from app.core.ids import new_id
from app.core.platform_schema import PLATFORM_HEAD
from tests import schema_once
from tests.alembic_support import run_alembic, run_sql
from tests.schema_once import clean_head_schema, rebuild_schema

TEST_DATABASE_URL = os.environ.get("TEST_DATABASE_URL")

pytestmark = pytest.mark.skipif(
    not TEST_DATABASE_URL, reason="TEST_DATABASE_URL is not set"
)

INSERT_USER = (
    "INSERT INTO users (id, firebase_uid, email, email_verified, display_name) "
    "VALUES ($1, $2, $3, true, 'Schema Once')"
)


@pytest.fixture
def url() -> str:
    assert TEST_DATABASE_URL is not None
    return TEST_DATABASE_URL


def _row_counts(url: str) -> dict[str, int]:
    tables = [str(row[0]) for row in run_sql(url, schema_once._TABLES_SQL)]
    return {
        table: int(run_sql(url, f"SELECT count(*) FROM {table}")[0][0])
        for table in tables
    }


def test_a_reset_empties_every_table_and_leaves_the_schema_as_a_rebuild_made_it(
    url: str,
) -> None:
    rebuild_schema(url)
    rebuilt = schema_once.schema_fingerprint(url)
    run_sql(url, INSERT_USER, new_id(), "fb-schema-once", "schema-once@example.com")
    assert _row_counts(url)["users"] == 1

    clean_head_schema(url)

    assert set(_row_counts(url).values()) == {0}
    assert schema_once.schema_fingerprint(url) == rebuilt
    assert f"revision {PLATFORM_HEAD}" in rebuilt


def test_a_disabled_trigger_is_repaired_by_the_next_call(url: str) -> None:
    clean_head_schema(url)
    healthy = schema_once.schema_fingerprint(url)
    # disabled, not dropped: the 0008 downgrade drops the trigger by name, so a missing one would stop any rebuild
    run_sql(url, "ALTER TABLE offers DISABLE TRIGGER trg_offers_update_guard")
    assert schema_once.schema_fingerprint(url) != healthy

    clean_head_schema(url)

    assert schema_once.schema_fingerprint(url) == healthy


def test_a_changed_privilege_is_repaired_by_the_next_call(url: str) -> None:
    clean_head_schema(url)
    healthy = schema_once.schema_fingerprint(url)
    run_sql(url, "GRANT SELECT ON users TO PUBLIC")
    assert schema_once.schema_fingerprint(url) != healthy

    clean_head_schema(url)

    assert schema_once.schema_fingerprint(url) == healthy


def test_a_schema_left_at_an_older_revision_is_rebuilt_to_head(url: str) -> None:
    clean_head_schema(url)
    healthy = schema_once.schema_fingerprint(url)
    run_alembic(url, "downgrade", "0007")
    assert f"revision {PLATFORM_HEAD}" not in schema_once.schema_fingerprint(url)

    clean_head_schema(url)

    assert schema_once.schema_fingerprint(url) == healthy


def test_a_database_marked_dirty_is_rebuilt(url: str) -> None:
    clean_head_schema(url)
    run_sql(url, INSERT_USER, new_id(), "fb-dirty", "dirty@example.com")

    schema_once.mark_schema_dirty(url)
    clean_head_schema(url)

    assert set(_row_counts(url).values()) == {0}
