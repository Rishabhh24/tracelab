// Checks the browser demo's TypeScript port against results from the Python
// backend (tests/parity.json, written by scripts/export_demo.py).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";
import { createServer } from "vite";

const parity = JSON.parse(readFileSync(new URL("./parity.json", import.meta.url), "utf8"));
const vite = await createServer({ mode: "demo", logLevel: "error", server: { middlewareMode: true, hmr: false, ws: false }, optimizeDeps: { noDiscovery: true }, appType: "custom" });
const { scoreRun } = await vite.ssrLoadModule("/src/demo/scoring.ts");
const { runDemoAgent } = await vite.ssrLoadModule("/src/demo/agent.ts");
const { compareRuns, demoApi } = await vite.ssrLoadModule("/src/demo/backend.ts");
after(() => vite.close());

for (const c of parity.scoring) {
  test(`scoring matches Python: ${c.name}`, () => {
    assert.deepEqual(scoreRun(c.config, c.run, c.events), c.expected);
  });
}

for (const [mode, expected] of Object.entries(parity.agent)) {
  test(`agent matches Python: ${mode}`, () => {
    assert.deepEqual(runDemoAgent(mode, (low) => low), expected);
  });
}

for (const { base, candidate, expected } of parity.compare) {
  test(`compare matches Python: ${base} vs ${candidate}`, async () => {
    const { base: _b, candidate: _c, ...rest } = compareRuns(await demoApi.run(base), await demoApi.run(candidate));
    assert.deepEqual(rest, expected);
  });
}

test("sandbox: run, delete, reset", async () => {
  const seeded = (await demoApi.runs()).length;
  const bad = await demoApi.runAgent("resume-fit-001", "bad");
  const good = await demoApi.runAgent("resume-fit-001", "good");
  assert.equal(bad.status, "failed");
  assert.equal(good.status, "passed");
  assert.equal((await demoApi.runs()).length, seeded + 2);
  assert.equal((await demoApi.tasks()).find((t) => t.id === "resume-fit-001").run_count, 4);

  await demoApi.deleteRun("run-good-001");
  await assert.rejects(demoApi.run("run-good-001"), { status: 404 });
  await assert.rejects(demoApi.runAgent("rag-grounding-002", "good"), { status: 400 });

  await demoApi.reseed();
  assert.equal((await demoApi.runs()).length, seeded);
});
