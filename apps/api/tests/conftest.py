import os
import sys
import tempfile
from pathlib import Path

import pytest

# Point the API at a throwaway database before it is imported.
_tmp = tempfile.mkdtemp(prefix="tracelab-test-")
os.environ["TRACELAB_DB_PATH"] = str(Path(_tmp) / "test.sqlite3")
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from fastapi.testclient import TestClient  # noqa: E402

from tracelab_api.main import app  # noqa: E402


@pytest.fixture()
def client():
    with TestClient(app) as c:
        c.post("/seed")
        yield c
