"""``tests/schema_once.py`` decides between a rebuild and a truncation without touching a database (FREEJ-68).

The database and Alembic are replaced by a recording fake; ``tests/test_schema_once_e2e.py`` runs the same
decisions against a real Postgres.
"""

from collections.abc import Iterator
from typing import Any

import asyncpg  # type: ignore[import-untyped]
import pytest

from tests import schema_once

URL = "postgresql+asyncpg://postgres:pw@localhost:5433/app_gw0_test"
HEAD_SCHEMA = ("column users.id text", "revision 0008")


class FakeDatabase:
    """Stands in for ``run_alembic`` and ``run_sql``: records calls and serves a settable schema."""

    def __init__(self) -> None:
        self.calls: list[str] = []
        self.schema: tuple[str, ...] | None = HEAD_SCHEMA
        self.tables = ["offers", "users"]
        self.truncate_error: Exception | None = None

    def alembic(self, url: str, *args: str) -> None:
        assert url == URL
        self.calls.append("alembic " + " ".join(args))
        if args == ("upgrade", "head"):
            self.schema = HEAD_SCHEMA

    def sql(self, url: str, sql: str, *params: object) -> list[Any]:
        assert url == URL
        if sql == schema_once._FINGERPRINT_SQL:
            if self.schema is None:
                raise asyncpg.UndefinedTableError(
                    'relation "alembic_version" does not exist'
                )
            return [{"line": line} for line in self.schema]
        if sql == schema_once._TABLES_SQL:
            return [(name,) for name in self.tables]
        self.calls.append(sql)
        if self.truncate_error is not None:
            raise self.truncate_error
        return []


@pytest.fixture
def database(monkeypatch: pytest.MonkeyPatch) -> Iterator[FakeDatabase]:
    fake = FakeDatabase()
    monkeypatch.setattr(schema_once, "run_alembic", fake.alembic)
    monkeypatch.setattr(schema_once, "run_sql", fake.sql)
    monkeypatch.setattr(
        schema_once,
        "end_leftover_sessions",
        lambda url: fake.calls.append("end sessions") or 0,
    )
    monkeypatch.setattr(schema_once, "describe_sessions", lambda url: "(sessions)")
    monkeypatch.setattr(schema_once, "_baseline", {})
    yield fake


REBUILD = ["alembic downgrade base", "alembic upgrade head"]
TRUNCATE = "TRUNCATE offers, users RESTART IDENTITY CASCADE"


def test_the_first_call_rebuilds_the_schema(database: FakeDatabase) -> None:
    schema_once.clean_head_schema(URL)

    assert database.calls == REBUILD


def test_later_calls_only_truncate_every_table_when_the_schema_is_unchanged(
    database: FakeDatabase,
) -> None:
    schema_once.clean_head_schema(URL)
    database.calls.clear()

    schema_once.clean_head_schema(URL)
    schema_once.clean_head_schema(URL)

    assert database.calls == ["end sessions", TRUNCATE] * 2


def test_the_truncation_keeps_the_revision_table_and_resets_identities(
    database: FakeDatabase,
) -> None:
    assert "<> 'alembic_version'" in schema_once._TABLES_SQL
    schema_once.clean_head_schema(URL)
    database.calls.clear()

    schema_once.clean_head_schema(URL)

    assert "RESTART IDENTITY CASCADE" in database.calls[-1]


def test_a_schema_with_no_tables_is_not_truncated(database: FakeDatabase) -> None:
    database.tables = []
    schema_once.clean_head_schema(URL)
    database.calls.clear()

    schema_once.clean_head_schema(URL)

    assert database.calls == ["end sessions"]


def test_a_changed_schema_is_rebuilt_not_trusted(database: FakeDatabase) -> None:
    schema_once.clean_head_schema(URL)
    database.calls.clear()
    database.schema = (*HEAD_SCHEMA, "trigger offers D trg_offers_update_guard")

    schema_once.clean_head_schema(URL)

    assert database.calls == REBUILD


def test_a_database_without_revision_table_is_rebuilt(database: FakeDatabase) -> None:
    schema_once.clean_head_schema(URL)
    database.calls.clear()
    database.schema = None
    # the fake restores the schema when "upgrade head" runs, as a real upgrade creates alembic_version

    schema_once.clean_head_schema(URL)

    assert database.calls == REBUILD


def test_a_database_marked_dirty_is_rebuilt_once(database: FakeDatabase) -> None:
    schema_once.clean_head_schema(URL)
    schema_once.mark_schema_dirty(URL)
    database.calls.clear()

    schema_once.clean_head_schema(URL)
    first = list(database.calls)
    database.calls.clear()
    schema_once.clean_head_schema(URL)

    assert first == REBUILD
    assert database.calls == ["end sessions", TRUNCATE]


def test_a_real_rebuild_replaces_whatever_state_was_remembered(
    database: FakeDatabase,
) -> None:
    schema_once.clean_head_schema(URL)
    database.calls.clear()

    schema_once.rebuild_schema(URL)
    schema_once.clean_head_schema(URL)

    assert database.calls == [*REBUILD, "end sessions", TRUNCATE]


def test_a_failed_rebuild_is_not_remembered_as_clean(
    database: FakeDatabase, monkeypatch: pytest.MonkeyPatch
) -> None:
    schema_once.clean_head_schema(URL)
    calls = database.calls

    def failing(url: str, *args: str) -> None:
        calls.append("alembic " + " ".join(args))
        raise RuntimeError("alembic failed")

    monkeypatch.setattr(schema_once, "run_alembic", failing)
    with pytest.raises(RuntimeError, match="alembic failed"):
        schema_once.rebuild_schema(URL)
    monkeypatch.setattr(schema_once, "run_alembic", database.alembic)
    calls.clear()

    schema_once.clean_head_schema(URL)

    assert calls == REBUILD


def test_a_failing_truncation_names_the_sessions_on_the_database(
    database: FakeDatabase,
) -> None:
    schema_once.clean_head_schema(URL)
    database.truncate_error = TimeoutError()

    with pytest.raises(schema_once.SchemaResetFailed, match=r"\(sessions\)"):
        schema_once.clean_head_schema(URL)


@pytest.mark.parametrize(
    "url",
    [
        "postgresql+asyncpg://u:p@db.example.com:5432/app_gw1_test",
        "postgresql+asyncpg://u:p@localhost:5432/app",
    ],
)
def test_a_database_that_is_not_a_local_test_one_is_refused(
    url: str, database: FakeDatabase
) -> None:
    for call in (
        schema_once.clean_head_schema,
        schema_once.rebuild_schema,
        schema_once.mark_schema_dirty,
    ):
        with pytest.raises(ValueError, match="local"):
            call(url)

    assert database.calls == []


def test_the_fingerprint_covers_the_objects_a_leak_could_change() -> None:
    sql = schema_once._FINGERPRINT_SQL

    for covered in (
        "information_schema.columns",
        "pg_constraint",
        "pg_indexes",
        "pg_trigger",
        "tgenabled",
        "pg_proc",
        "pg_enum",
        "relacl",
        "attacl",
        "alembic_version",
    ):
        assert covered in sql
