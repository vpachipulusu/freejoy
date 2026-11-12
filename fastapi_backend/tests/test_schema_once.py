"""``tests/schema_once.py`` decides between a rebuild and a truncation without touching a database (FREEJ-68).

The database and Alembic are replaced by a recording fake; ``tests/test_schema_once_e2e.py`` runs the same
decisions against a real Postgres.
"""

from collections.abc import Iterator
from typing import Any

import asyncpg  # type: ignore[import-untyped]
import pytest

from tests import schema_once
from tests.alembic_support import AlembicFailed

URL = "postgresql+asyncpg://postgres:pw@localhost:5433/app_gw0_test"
HEAD_SCHEMA = ("column users.id text", "revision 0008")


class FakeDatabase:
    """Stands in for ``run_alembic``, ``run_sql`` and ``run_transaction``: records calls, serves a settable schema."""

    def __init__(self) -> None:
        self.calls: list[str] = []
        self.schema: tuple[str, ...] | None = HEAD_SCHEMA
        self.tables = ["public.offers", "public.users"]
        self.truncate_error: Exception | None = None
        self.downgrade_error: Exception | None = None

    def alembic(self, url: str, *args: str) -> None:
        assert url == URL
        self.calls.append("alembic " + " ".join(args))
        if args == ("downgrade", "base") and self.downgrade_error is not None:
            raise self.downgrade_error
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
        assert sql == schema_once._TABLES_SQL
        return [(name,) for name in self.tables]

    def transaction(self, url: str, *statements: str) -> None:
        assert url == URL
        if statements == schema_once._RESTORE_PUBLIC_SCHEMA:
            self.calls.append("empty public schema")
            return
        self.calls.append(" ; ".join(statements))
        if self.truncate_error is not None:
            raise self.truncate_error


@pytest.fixture
def database(monkeypatch: pytest.MonkeyPatch) -> Iterator[FakeDatabase]:
    fake = FakeDatabase()
    monkeypatch.setattr(schema_once, "run_alembic", fake.alembic)
    monkeypatch.setattr(schema_once, "run_sql", fake.sql)
    monkeypatch.setattr(schema_once, "run_transaction", fake.transaction)
    monkeypatch.setattr(
        schema_once,
        "end_leftover_sessions",
        lambda url: fake.calls.append("end sessions") or 0,
    )
    monkeypatch.setattr(schema_once, "describe_sessions", lambda url: "(sessions)")
    monkeypatch.setattr(schema_once, "_baseline", {})
    yield fake


REBUILD = ["alembic downgrade base", "alembic upgrade head"]
TRUNCATE = (
    "SET LOCAL lock_timeout = '5s' ; "
    "TRUNCATE public.offers, public.users RESTART IDENTITY CASCADE"
)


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


def test_a_downgrade_that_fails_is_replaced_by_emptying_the_public_schema(
    database: FakeDatabase,
) -> None:
    database.downgrade_error = AlembicFailed("trigger does not exist")

    with pytest.warns(
        schema_once.RebuildFallbackWarning, match="trigger does not exist"
    ):
        schema_once.rebuild_schema(URL)

    assert database.calls == [
        "alembic downgrade base",
        "end sessions",
        "empty public schema",
        "alembic upgrade head",
    ]


def test_a_failing_truncation_names_the_sessions_on_the_database(
    database: FakeDatabase,
) -> None:
    schema_once.clean_head_schema(URL)
    database.truncate_error = asyncpg.LockNotAvailableError("lock timeout")

    with pytest.raises(schema_once.SchemaResetFailed, match=r"\(sessions\)"):
        schema_once.clean_head_schema(URL)


@pytest.mark.parametrize("error", [TimeoutError(), ConnectionResetError()])
def test_a_truncation_the_server_did_not_answer_falls_back_to_a_rebuild(
    database: FakeDatabase, error: Exception
) -> None:
    schema_once.clean_head_schema(URL)
    database.calls.clear()
    database.truncate_error = error

    schema_once.clean_head_schema(URL)

    assert database.calls == ["end sessions", TRUNCATE, *REBUILD]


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
