def test_tasks_loaded_from_yaml(client):
    tasks = client.get("/tasks").json()
    assert len(tasks) == 10
    resume = next(t for t in tasks if t["id"] == "resume-fit-001")
    assert resume["runnable"] is True
    assert resume["eval_config"]["max_latency_ms"] == 5000
    assert resume["latest_status"] == "failed"  # run-bad-001 is the latest seeded run


def test_runs_ordered_newest_first_with_failed_metric_names(client):
    runs = client.get("/runs").json()
    assert runs[0]["id"] == "run-bad-001"
    assert "groundedness" in runs[0]["failed_metric_names"]
    assert client.get("/runs", params={"status": "passed"}).json()[0]["status"] == "passed"


def test_regression_compares_latest_against_previous(client):
    reg = client.get("/regression/resume-fit-001").json()
    assert reg["candidate"]["id"] == "run-bad-001"
    assert reg["base"]["id"] == "run-good-001"
    assert reg["delta"]["score"] < 0
    changes = {m["metric_name"]: m["change"] for m in reg["metrics"]}
    assert changes["groundedness"] == "regressed"
    assert reg["tools"]["removed"] == ["rank_evidence"]


def test_finishing_a_run_scores_it_server_side(client):
    run_id = client.post(
        "/runs", json={"task_id": "resume-fit-001", "agent_name": "t", "model": "m"}
    ).json()["id"]
    for name in ("extract_requirements", "rank_evidence"):
        client.post(f"/runs/{run_id}/events", json={"event_type": "tool_call", "name": name})
    client.post(
        f"/runs/{run_id}/events",
        json={"event_type": "model_output", "name": "final_answer", "output_json": {"citations": ["a", "b"]}},
    )
    body = {
        "final_output": "TraceLab: observability and tool-call correctness.",
        "total_latency_ms": 900,
        "total_tokens": 500,
        "estimated_cost_usd": 0.004,
        "status": "failed",  # ignored: evals decide
    }
    assert client.patch(f"/runs/{run_id}", json=body).json()["status"] == "passed"

    # Finishing again must not duplicate metrics.
    client.patch(f"/runs/{run_id}", json=body)
    evals = client.get(f"/runs/{run_id}").json()["evals"]
    assert len(evals) == len({e["metric_name"] for e in evals})

    # The new run is now the latest for the task.
    assert client.get("/regression/resume-fit-001").json()["candidate"]["id"] == run_id


def test_delete_run(client):
    assert client.delete("/runs/run-rag-002").status_code == 200
    assert client.get("/runs/run-rag-002").status_code == 404
    assert client.delete("/runs/run-rag-002").status_code == 404


def test_agent_rejects_unrunnable_task(client):
    r = client.post("/agent/runs", json={"task_id": "rag-grounding-002", "mode": "good"})
    assert r.status_code == 400
