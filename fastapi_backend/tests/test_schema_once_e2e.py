"""``tests/schema_once.py`` against a real Postgres: a reset leaves what a rebuild leaves, and a leak is repaired.

Runs only when ``TEST_DATABASE_URL`` points at a throwaway local ``*_test`` database (the per-worker database under
pytest-xdist). Every test ends with the database at head and empty. A test that changes the schema first makes sure
a failure cannot leave the change behind: the database is marked dirty and the next module rebuilds it.
"""

import os
from collections.abc import Iterator
from contextlib import contextmanager

import pytest

from app.core.ids import new_id
from app.core.platform_schema import PLATFORM_HEAD
from tests import alembic_support, schema_once
from tests.alembic_support import run_alembic, run_sql
from tests.schema_once import clean_head_schema, mark_schema_dirty, rebuild_schema

TEST_DATABASE_URL = os.environ.get("TEST_DATABASE_URL")

pytestmark = pytest.mark.skipif(
    not TEST_DATABASE_URL, reason="TEST_DATABASE_URL is not set"
)

INSERT_USER = (
    "INSERT INTO users (id, firebase_uid, email, email_verified, display_name) "
    "VALUES ($1, $2, $3, true, 'Schema Once')"
)
REPLACE_FUNCTION = (
    "CREATE OR REPLACE FUNCTION public.freejoy_offer_insert_defaults() RETURNS trigger "
    "LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$"
)
# Changes the fingerprint covers; each is applied to a healthy database that is then expected to be rebuilt.
LEAKS = {
    "a disabled trigger": "ALTER TABLE offers DISABLE TRIGGER trg_offers_update_guard",
    "a changed privilege": "GRANT SELECT ON users TO PUBLIC",
    "an added column": "ALTER TABLE users ADD COLUMN leak_probe text",
    "a changed default": "ALTER TABLE users ALTER COLUMN email_verified SET DEFAULT true",
    "a replaced function": REPLACE_FUNCTION,
}
REBUILD = [("downgrade", "base"), ("upgrade", "head")]


@pytest.fixture
def url() -> str:
    assert TEST_DATABASE_URL is not None
    return TEST_DATABASE_URL


@pytest.fixture
def alembic_calls(monkeypatch: pytest.MonkeyPatch) -> list[tuple[str, ...]]:
    """The Alembic commands ``schema_once`` runs: empty when it only truncated, filled when it rebuilt."""
    calls: list[tuple[str, ...]] = []

    def spy(database_url: str, *args: str) -> None:
        calls.append(args)
        alembic_support.run_alembic(database_url, *args)

    monkeypatch.setattr(schema_once, "run_alembic", spy)
    return calls


def _row_counts(url: str) -> dict[str, int]:
    tables = [str(row[0]) for row in run_sql(url, schema_once._TABLES_SQL)]
    return {
        table: int(run_sql(url, f"SELECT count(*) FROM {table}")[0][0])
        for table in tables
    }


def _assert_schema_tables_empty_after_rebuild(url: str) -> None:
    counts = _row_counts(url)
    assert counts.pop("public.categories") == 7
    assert set(counts.values()) == {0}


@contextmanager
def _leaked(url: str, statement: str) -> Iterator[tuple[str, ...]]:
    """Apply ``statement`` to a healthy database; if the test fails the next module rebuilds the database."""
    clean_head_schema(url)
    healthy = schema_once.schema_fingerprint(url)
    run_sql(url, statement)
    try:
        assert schema_once.schema_fingerprint(url) != healthy
        yield healthy
    except BaseException:
        mark_schema_dirty(url)
        raise


def test_a_rebuild_leaves_every_table_empty(url: str) -> None:
    rebuild_schema(url)

    _assert_schema_tables_empty_after_rebuild(url)


def test_an_unchanged_schema_is_only_truncated(
    url: str, alembic_calls: list[tuple[str, ...]]
) -> None:
    clean_head_schema(url)
    healthy = schema_once.schema_fingerprint(url)
    run_sql(url, INSERT_USER, new_id(), "fb-schema-once", "schema-once@example.com")
    assert _row_counts(url)["public.users"] == 1
    alembic_calls.clear()

    clean_head_schema(url)

    assert alembic_calls == []
    assert set(_row_counts(url).values()) == {0}
    assert schema_once.schema_fingerprint(url) == healthy
    assert f"revision {PLATFORM_HEAD}" in healthy


@pytest.mark.parametrize("statement", LEAKS.values(), ids=LEAKS.keys())
def test_a_change_the_fingerprint_covers_is_repaired_by_a_rebuild(
    url: str, alembic_calls: list[tuple[str, ...]], statement: str
) -> None:
    with _leaked(url, statement) as healthy:
        alembic_calls.clear()

        clean_head_schema(url)

        assert alembic_calls == REBUILD
        assert schema_once.schema_fingerprint(url) == healthy
        _assert_schema_tables_empty_after_rebuild(url)


def test_a_dropped_trigger_is_repaired_although_the_downgrade_cannot_run(
    url: str, alembic_calls: list[tuple[str, ...]]
) -> None:
    with _leaked(url, "DROP TRIGGER trg_offers_update_guard ON offers") as healthy:
        alembic_calls.clear()

        with pytest.warns(schema_once.RebuildFallbackWarning):
            clean_head_schema(url)

        assert alembic_calls == REBUILD
        assert schema_once.schema_fingerprint(url) == healthy
        assert any("trg_offers_update_guard" in line for line in healthy)
        _assert_schema_tables_empty_after_rebuild(url)


def test_a_schema_left_at_an_older_revision_is_rebuilt_to_head(
    url: str, alembic_calls: list[tuple[str, ...]]
) -> None:
    clean_head_schema(url)
    healthy = schema_once.schema_fingerprint(url)
    try:
        run_alembic(url, "downgrade", "0007")
        assert f"revision {PLATFORM_HEAD}" not in schema_once.schema_fingerprint(url)
        alembic_calls.clear()

        clean_head_schema(url)

        assert alembic_calls == REBUILD
        assert schema_once.schema_fingerprint(url) == healthy
    except BaseException:
        mark_schema_dirty(url)
        raise


def test_a_database_marked_dirty_is_rebuilt(
    url: str, alembic_calls: list[tuple[str, ...]]
) -> None:
    clean_head_schema(url)
    run_sql(url, INSERT_USER, new_id(), "fb-dirty", "dirty@example.com")
    alembic_calls.clear()

    mark_schema_dirty(url)
    clean_head_schema(url)

    assert alembic_calls == REBUILD
    _assert_schema_tables_empty_after_rebuild(url)
