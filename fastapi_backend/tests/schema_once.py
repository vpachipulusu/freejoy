"""Bring a test database to Alembic head once per process, then reset it by truncation (FREEJ-68).

Every ``*_e2e.py`` module used to rebuild the schema in its ``database_url`` fixture (``downgrade base`` then
``upgrade head``: two Alembic children, each importing the app and walking every migration, about 5 s together)
although each test already empties the tables it uses. Now:

* :func:`clean_head_schema` is what such a fixture calls. The first call in a process (a pytest-xdist worker has
  its own database, a plain run uses ``TEST_DATABASE_URL``) rebuilds the schema for real and records a fingerprint
  of it. Every later call checks the fingerprint and, when the schema is unchanged, only truncates every table
  (``RESTART IDENTITY CASCADE``) and leaves ``alembic_version`` alone. The migrations insert no rows, so an empty
  schema at head is what a rebuild gives.
* The fingerprint (:func:`schema_fingerprint`) covers columns, constraints, indexes, triggers (and whether they are
  enabled), function bodies, enum types, table and column privileges and the applied revision. A module that
  altered any of that, for example a partner role grant, a dropped trigger or a test that stopped at another
  revision, makes the next call rebuild instead of trusting the database. So a leak cannot go unnoticed.
* :func:`rebuild_schema` is the real rebuild, for the modules whose subject is the migrations or the schema objects
  themselves. :func:`mark_schema_dirty` forces the next :func:`clean_head_schema` to rebuild, for state the
  fingerprint cannot see (``docs/developer/testing.md``).

Everything goes through ``run_alembic`` and the bounded database calls of ``tests/alembic_support.py``, so the
waiting rules of FREEJ-64 still hold: nothing here waits without a limit, and no session is held across a rebuild.
"""

import asyncpg  # type: ignore[import-untyped]
from sqlalchemy.engine import make_url

from tests import db_guard
from tests.alembic_support import (
    describe_sessions,
    end_leftover_sessions,
    run_alembic,
    run_sql,
)

# Per database name: the fingerprint of the schema as the last real rebuild left it. A database that is absent
# here (first use in this process, or marked dirty) is rebuilt.
_baseline: dict[str, tuple[str, ...]] = {}

_TABLES_SQL = (
    "SELECT quote_ident(tablename) FROM pg_tables "
    "WHERE schemaname = 'public' AND tablename <> 'alembic_version' ORDER BY tablename"
)

_FINGERPRINT_SQL = """
SELECT line FROM (
  SELECT 'column ' || c.table_name || '.' || c.column_name || ' ' || c.data_type || ' ' || c.is_nullable
         || ' ' || coalesce(c.column_default, '') AS line
    FROM information_schema.columns c WHERE c.table_schema = 'public'
  UNION ALL
  SELECT 'constraint ' || conrelid::regclass::text || ' ' || conname || ' ' || pg_get_constraintdef(oid)
    FROM pg_constraint WHERE connamespace = 'public'::regnamespace
  UNION ALL
  SELECT 'index ' || indexdef FROM pg_indexes WHERE schemaname = 'public'
  UNION ALL
  SELECT 'trigger ' || tgrelid::regclass::text || ' ' || tgenabled::text || ' ' || pg_get_triggerdef(oid)
    FROM pg_trigger WHERE NOT tgisinternal
  UNION ALL
  SELECT 'function ' || p.oid::regprocedure::text || ' ' || md5(p.prosrc)
    FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
  UNION ALL
  SELECT 'enum ' || t.typname || ' ' || coalesce(
           (SELECT string_agg(e.enumlabel, ',' ORDER BY e.enumsortorder) FROM pg_enum e WHERE e.enumtypid = t.oid), '')
    FROM pg_type t WHERE t.typnamespace = 'public'::regnamespace AND t.typtype = 'e'
  UNION ALL
  SELECT 'privileges ' || c.oid::regclass::text || ' ' || c.relkind::text || ' ' || coalesce(c.relacl::text, '')
    FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'S', 'v')
  UNION ALL
  SELECT 'column privileges ' || a.attrelid::regclass::text || '.' || a.attname || ' ' || a.attacl::text
    FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
    WHERE c.relnamespace = 'public'::regnamespace AND a.attacl IS NOT NULL
  UNION ALL
  SELECT 'revision ' || version_num FROM alembic_version
) AS lines ORDER BY line
"""


class SchemaResetFailed(RuntimeError):
    """The tables of a test database could not be emptied."""


def _database(url: str) -> str:
    """The database name, refusing a URL that is not a local ``*_test`` database."""
    if not db_guard.is_local_test_database(url):
        raise ValueError("refusing to reset a database that is not a local *_test one")
    return make_url(url).database or ""


def schema_fingerprint(url: str) -> tuple[str, ...]:
    """What the schema looks like, as sorted text lines (``tests/schema_once.py`` says what is covered)."""
    return tuple(str(row["line"]) for row in run_sql(url, _FINGERPRINT_SQL))


def _current_fingerprint(url: str) -> tuple[str, ...] | None:
    """The fingerprint, or None when it cannot be read (no ``alembic_version`` table, a database error)."""
    try:
        return schema_fingerprint(url)
    except (asyncpg.PostgresError, TimeoutError, OSError):
        return None


def rebuild_schema(url: str) -> str:
    """``downgrade base`` then ``upgrade head``, and remember the result as the clean schema.

    For modules whose subject is the migrations or the schema objects. Whoever alters the schema afterwards must
    leave it at head or call :func:`mark_schema_dirty`.
    """
    database = _database(url)
    _baseline.pop(database, None)
    run_alembic(url, "downgrade", "base")
    run_alembic(url, "upgrade", "head")
    _baseline[database] = schema_fingerprint(
        url
    )  # right after a rebuild a failure is a bug, not a reason to skip
    return url


def mark_schema_dirty(url: str) -> None:
    """Make the next :func:`clean_head_schema` on this database rebuild it."""
    _baseline.pop(_database(url), None)


def _truncate_all(url: str) -> None:
    try:
        tables = [str(row[0]) for row in run_sql(url, _TABLES_SQL)]
        if tables:
            run_sql(url, f"TRUNCATE {', '.join(tables)} RESTART IDENTITY CASCADE")
    except (asyncpg.PostgresError, TimeoutError, OSError) as error:
        raise SchemaResetFailed(
            f"could not empty the tables of {make_url(url).database}: {type(error).__name__}: {error}\n"
            f"Sessions on the database:\n{describe_sessions(url)}"
        ) from error


def clean_head_schema(url: str) -> str:
    """The database at head with every table empty; a rebuild only when it cannot be trusted as it is.

    Returns ``url``. Raises ``ValueError`` for a database that is not a local ``*_test`` one.
    """
    database = _database(url)
    baseline = _baseline.get(database)
    if baseline is None or _current_fingerprint(url) != baseline:
        return rebuild_schema(url)
    end_leftover_sessions(
        url
    )  # a session a test left open would make the TRUNCATE wait, as it did the rebuild
    _truncate_all(url)
    return url
