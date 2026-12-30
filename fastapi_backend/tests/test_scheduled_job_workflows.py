import json
from pathlib import Path

import pytest

REPOSITORY_ROOT = Path(__file__).resolve().parents[2]
MANUAL_OR_ENABLED = (
    "${{ !cancelled() && (github.event_name == 'workflow_dispatch' "
    "|| steps.schedule.outputs.enabled == 'true') }}"
)


@pytest.mark.parametrize(
    ("filename", "setting"),
    [
        ("scheduled-housekeeping.yml", "housekeeping_auto_enabled"),
        ("scheduled-awin-sync.yml", "awin_sync_auto_enabled"),
    ],
)
def test_scheduled_runs_query_backend_but_manual_dispatch_bypasses_mode(
    filename: str, setting: str
) -> None:
    workflow = (REPOSITORY_ROOT / ".github" / "workflows" / filename).read_text(
        encoding="utf-8"
    )

    assert "workflow_dispatch:" in workflow
    assert "if: github.event_name == 'schedule'" in workflow
    assert MANUAL_OR_ENABLED in workflow
    assert f'.{setting} | select(type == "boolean")' in workflow
    assert 'echo "enabled=$enabled" >> "$GITHUB_OUTPUT"' in workflow


def test_awin_processing_keeps_its_separate_master_opt_in() -> None:
    workflow = (
        REPOSITORY_ROOT / ".github" / "workflows" / "scheduled-awin-sync.yml"
    ).read_text(encoding="utf-8")

    assert "ENABLED: ${{ vars.AWIN_SYNC_ENABLED }}" in workflow
    assert 'if [[ "$MODE" != probe && "$ENABLED" != true ]]' in workflow


def test_schedule_query_route_rewrites_to_fastapi() -> None:
    vercel = json.loads((REPOSITORY_ROOT / "vercel.json").read_text(encoding="utf-8"))

    assert {
        "source": "/ops/job-schedules",
        "destination": {"service": "fastapi_backend"},
    } in vercel["rewrites"]
