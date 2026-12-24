import pytest

from app.api.v1.router import api_router

PREFIX = "/v1/admin/retailer-imports"


@pytest.mark.parametrize(
    ("path", "method", "status"),
    [
        ("/retailers", "GET", None),
        ("/retailers/{retailer_id}", "PATCH", None),
        ("/import-runs", "POST", 202),
        ("/import-runs", "GET", None),
        ("/import-runs/{run_id}", "GET", None),
    ],
)
def test_retailer_admin_routes_are_registered(path: str, method: str, status: int | None):
    from fastapi import FastAPI

    app = FastAPI()
    app.include_router(api_router)
    operation = app.openapi()["paths"][PREFIX + path][method.lower()]
    assert str(status or 200) in operation["responses"]
    assert operation["operationId"].startswith("admin_retailer_")
