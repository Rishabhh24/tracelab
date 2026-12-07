from tracelab_api.scoring import score_run

CONFIG = {
    "required_tools": ["extract_requirements", "rank_evidence"],
    "forbidden_tools": ["portfolio_selector"],
    "expected_facts": ["TraceLab", "observability"],
    "required_citations": 2,
    "max_latency_ms": 5000,
    "max_cost_usd": 0.02,
}


def tool(name):
    return {"event_type": "tool_call", "name": name, "output_json": {}}


def answer(citations):
    return {"event_type": "model_output", "name": "final_answer", "output_json": {"citations": citations}}


def by_name(metrics):
    return {m.metric_name: m for m in metrics}


def test_good_run_passes_every_metric():
    run = {"final_output": "TraceLab covers observability.", "total_latency_ms": 1200, "estimated_cost_usd": 0.006}
    events = [tool("extract_requirements"), tool("rank_evidence"), answer(["a", "b"])]
    metrics = score_run(CONFIG, run, events)
    assert {m.metric_name for m in metrics} == {
        "required_tool_used",
        "forbidden_tool_not_used",
        "answer_contains_expected_facts",
        "contains_required_citations",
        "latency_under_budget",
        "cost_under_budget",
    }
    assert all(m.passed for m in metrics)


def test_bad_run_fails_the_right_metrics():
    run = {"final_output": "Build a chatbot.", "total_latency_ms": 10000, "estimated_cost_usd": 0.04}
    events = [tool("extract_requirements"), tool("portfolio_selector"), answer([])]
    m = by_name(score_run(CONFIG, run, events))
    assert m["required_tool_used"].score == 0.5 and not m["required_tool_used"].passed
    assert "rank_evidence" in m["required_tool_used"].explanation
    assert not m["forbidden_tool_not_used"].passed
    assert m["answer_contains_expected_facts"].score == 0
    assert not m["contains_required_citations"].passed
    assert not m["latency_under_budget"].passed and m["latency_under_budget"].score == 0.5
    assert not m["cost_under_budget"].passed and m["cost_under_budget"].score == 0.5


def test_tool_order_enforced():
    config = {"required_tools": ["a", "b", "c"], "enforce_tool_order": True}
    ok = by_name(score_run(config, {}, [tool("a"), tool("x"), tool("b"), tool("c")]))
    bad = by_name(score_run(config, {}, [tool("b"), tool("a"), tool("c")]))
    assert ok["tool_order_correct"].passed
    assert not bad["tool_order_correct"].passed


def test_citations_are_deduplicated():
    config = {"required_citations": 2}
    m = by_name(score_run(config, {}, [answer(["doc-a", "doc-a"])]))
    assert not m["contains_required_citations"].passed
