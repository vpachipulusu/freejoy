"""Bring a test database to Alembic head once per process, then reset it by truncation (FREEJ-68).

Every ``*_e2e.py`` module used to rebuild the schema in its ``database_url`` fixture (``downgrade base`` then
``upgrade head``: two Alembic children, each importing the app and walking every migration, about 5 s together)
although each test already empties the tables it uses. Now:

* :func:`clean_head_schema` is what such a fixture calls. The first call in a process (a pytest-xdist worker has
  its own database, a plain run uses ``TEST_DATABASE_URL``) rebuilds the schema for real and records a fingerprint
  of it. Every later call checks the fingerprint and, when the schema is unchanged, only truncates every table
  (``RESTART IDENTITY CASCADE``) and leaves ``alembic_version`` alone. The migrations insert no rows
  (``tests/test_schema_once_e2e.py`` checks it), so an empty schema at head is what a rebuild gives.
* The fingerprint (:func:`schema_fingerprint`) covers columns (type, nullability, default, identity, generated,
  collation), constraints, indexes, triggers (and whether they are enabled), function definitions with their
  owner and privileges, enum types, table and column privileges and the applied revision, all in the ``public``
  schema. A module that changed any of that makes the next call rebuild instead of trusting the database. What
  it does not cover is listed in ``docs/developer/testing.md``; for state outside it, :func:`mark_schema_dirty`.
* :func:`rebuild_schema` is the real rebuild, for the modules whose subject is the migrations or the schema objects
  themselves. When ``downgrade base`` cannot run (a test dropped an object the downgrade drops by name) it empties
  the ``public`` schema instead and upgrades from nothing.

Everything goes through ``run_alembic`` and the bounded database calls of ``tests/alembic_support.py``, so the
waiting rules of FREEJ-64 still hold: nothing here waits without a limit, and no session is held across a rebuild.
"""

import warnings

import asyncpg  # type: ignore[import-untyped]
from sqlalchemy.engine import make_url

from tests import db_guard
from tests.alembic_support import (
    AlembicFailed,
    describe_sessions,
    end_leftover_sessions,
    run_alembic,
    run_sql,
    run_transaction,
)

# Per database name: the fingerprint of the schema as the last real rebuild left it. A database that is absent
# here (first use in this process, or marked dirty) is rebuilt.
_baseline: dict[str, tuple[str, ...]] = {}

# Seconds a TRUNCATE may wait for a lock: short of the 10 s client limit, so a lock wait is a Postgres error that
# names the statement (and the sessions are listed) instead of a client timeout.
_TRUNCATE_LOCK_TIMEOUT = "5s"

_TABLES_SQL = (
    "SELECT format('%I.%I', schemaname, tablename) FROM pg_tables "
    "WHERE schemaname = 'public' AND tablename <> 'alembic_version' ORDER BY 1"
)

# (A privilege list equal to the owner's default is the same as none: `REVOKE ... ON ALL TABLES` writes it out,
# and alembic_version, which a downgrade keeps, can carry it from an earlier run.)
# What a fresh database has on its public schema (PostgreSQL 15 or newer: owned by pg_database_owner, USAGE for all).
_RESTORE_PUBLIC_SCHEMA = (
    "DROP SCHEMA public CASCADE",
    "CREATE SCHEMA public",
    "ALTER SCHEMA public OWNER TO pg_database_owner",
    "GRANT USAGE ON SCHEMA public TO PUBLIC",
    "COMMENT ON SCHEMA public IS 'standard public schema'",
)

_FINGERPRINT_SQL = """
SELECT line FROM (
  SELECT 'column ' || c.oid::regclass::text || '.' || a.attname || ' ' || format_type(a.atttypid, a.atttypmod)
         || ' notnull=' || a.attnotnull::text || ' default=' || coalesce(pg_get_expr(d.adbin, d.adrelid), '')
         || ' identity=' || a.attidentity::text || ' generated=' || a.attgenerated::text
         || ' collation=' || a.attcollation::regcollation::text AS line
    FROM pg_attribute a
    JOIN pg_class c ON c.oid = a.attrelid
    LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
      AND a.attnum > 0 AND NOT a.attisdropped
  UNION ALL
  SELECT 'constraint ' || conrelid::regclass::text || ' ' || conname || ' ' || pg_get_constraintdef(oid)
    FROM pg_constraint WHERE connamespace = 'public'::regnamespace
  UNION ALL
  SELECT 'index ' || indexdef FROM pg_indexes WHERE schemaname = 'public'
  UNION ALL
  SELECT 'trigger ' || tgrelid::regclass::text || ' ' || tgenabled::text || ' ' || pg_get_triggerdef(oid)
    FROM pg_trigger WHERE NOT tgisinternal
  UNION ALL
  SELECT 'function ' || p.oid::regprocedure::text || ' ' || md5(pg_get_functiondef(p.oid))
         || ' acl=' || CASE WHEN p.proacl IS NULL OR p.proacl = acldefault('f'::"char", p.proowner) THEN '' ELSE p.proacl::text END || ' owner=' || p.proowner::regrole::text
    FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prokind IN ('f', 'p')
  UNION ALL
  SELECT 'enum ' || t.typname || ' ' || coalesce(
           (SELECT string_agg(e.enumlabel, ',' ORDER BY e.enumsortorder) FROM pg_enum e WHERE e.enumtypid = t.oid), '')
    FROM pg_type t WHERE t.typnamespace = 'public'::regnamespace AND t.typtype = 'e'
  UNION ALL
  SELECT 'privileges ' || c.oid::regclass::text || ' ' || c.relkind::text || ' ' || CASE WHEN c.relacl IS NULL OR c.relacl = acldefault((CASE WHEN c.relkind = 'S' THEN 's' ELSE 'r' END)::"char", c.relowner)
         THEN '' ELSE c.relacl::text END
    FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v', 'm', 'f', 'S')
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


class RebuildFallbackWarning(UserWarning):
    """``downgrade base`` could not run, so the ``public`` schema was emptied instead."""


def _database(url: str) -> str:
    """The database name, refusing a URL that is not a local ``*_test`` database."""
    if not db_guard.is_local_test_database(url):
        raise ValueError("refusing to reset a database that is not a local *_test one")
    return make_url(url).database or ""


def schema_fingerprint(url: str) -> tuple[str, ...]:
    """What the schema looks like, as sorted text lines (the module docstring says what is covered)."""
    return tuple(str(row["line"]) for row in run_sql(url, _FINGERPRINT_SQL))


def _current_fingerprint(url: str) -> tuple[str, ...] | None:
    """The fingerprint, or None when it cannot be read (no ``alembic_version`` table, a database error)."""
    try:
        return schema_fingerprint(url)
    except (asyncpg.PostgresError, TimeoutError, OSError):
        return None


def _empty_public_schema(url: str) -> None:
    end_leftover_sessions(url)
    run_transaction(url, *_RESTORE_PUBLIC_SCHEMA)


def rebuild_schema(url: str) -> str:
    """``downgrade base`` then ``upgrade head``, and remember the result as the clean schema.

    For modules whose subject is the migrations or the schema objects. Whoever alters the schema afterwards must
    leave it at head or call :func:`mark_schema_dirty`. A ``downgrade base`` that fails (it drops some objects by
    name, so a test that dropped one of them breaks it) is replaced by emptying the ``public`` schema, with a
    :class:`RebuildFallbackWarning`; ``upgrade head`` then builds everything from nothing.
    """
    database = _database(url)
    _baseline.pop(database, None)
    try:
        run_alembic(url, "downgrade", "base")
    except AlembicFailed as error:
        warnings.warn(
            f"downgrade base failed on {database}, the public schema was emptied instead: {error}",
            RebuildFallbackWarning,
            stacklevel=2,
        )
        _empty_public_schema(url)
    run_alembic(url, "upgrade", "head")
    _baseline[database] = schema_fingerprint(
        url
    )  # right after a rebuild a failure is a bug, not a reason to skip
    return url


def mark_schema_dirty(url: str) -> None:
    """Make the next :func:`clean_head_schema` on this database rebuild it."""
    _baseline.pop(_database(url), None)


def _truncate_all(url: str) -> bool:
    """Empty every table; False when the server did not answer in time (the caller rebuilds)."""
    try:
        tables = [str(row[0]) for row in run_sql(url, _TABLES_SQL)]
        if tables:
            run_transaction(
                url,
                f"SET LOCAL lock_timeout = '{_TRUNCATE_LOCK_TIMEOUT}'",
                f"TRUNCATE {', '.join(tables)} RESTART IDENTITY CASCADE",
            )
    except (TimeoutError, OSError):
        return False
    except asyncpg.PostgresError as error:
        raise SchemaResetFailed(
            f"could not empty the tables of {make_url(url).database}: {type(error).__name__}: {error}\n"
            f"Sessions on the database:\n{describe_sessions(url)}"
        ) from error
    return True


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
    if _truncate_all(url):
        return url
    return rebuild_schema(
        url
    )  # the server did not answer in time: nothing is known about the state any more
