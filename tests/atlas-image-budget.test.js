import test from "node:test";
import assert from "node:assert/strict";
import { atlasImageBudget } from "../src/atlasImageBudget.js";

function requests(starting, covered = false, original = 16) {
  const values = [original];
  const budget = atlasImageBudget({
    getMaxParallelImageRequests: () => values.at(-1),
    setMaxParallelImageRequests: n => values.push(n),
  }, starting, covered);
  return { values, budget };
}

test("software startup gives the tools menu priority and restores concurrency on first interaction", () => {
  const { values, budget } = requests(true);
  budget.cover(true);
  budget.cover(false);
  budget.ready();
  budget.ready();
  budget.cover(true);
  budget.dispose();
  assert.deepEqual(values, [16, 6, 1, 6, 16, 1, 16]);
});

test("a load while Atlas is covered stays throttled until the overlay closes", () => {
  const { values, budget } = requests(true, true, 4);
  budget.ready();
  budget.cover(true);
  assert.deepEqual(values, [4, 1]);
  budget.cover(false);
  budget.dispose();
  assert.deepEqual(values, [4, 1, 4]);
});

test("keep the existing hardware limit and ignore queued callbacks after unmount", () => {
  const { values, budget } = requests(false, false, 24);
  budget.ready();
  assert.deepEqual(values, [24]);
  budget.cover(true);
  budget.dispose();
  budget.cover(true);
  budget.ready();
  budget.dispose();
  assert.deepEqual(values, [24, 1, 24]);
});

test("respect smaller image budgets even on software WebGL", () => {
  const { values, budget } = requests(true, false, 1);
  budget.cover(true);
  budget.ready();
  budget.dispose();
  assert.deepEqual(values, [1]);
});
