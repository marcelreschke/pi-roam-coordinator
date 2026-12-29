import assert from "node:assert/strict";
import { it } from "node:test";
import { epochOf } from "@earendil-works/pi-roam/v1";
import type { Run } from "../run.ts";
import { afterRun, emptyWatch, failureKind, observe, quiet, STALL } from "../watch.ts";

const failed: Run = {
	outcome: "failed",
	run: 4,
	first: 1,
	task: 7,
	before: epochOf(0),
	endedAt: epochOf(1),
	said: [],
	asks: [],
	work: true,
	news: true,
	text: "model_error: stream disconnected before completion",
};

it("resets the clock on new output and discards parked samples", () => {
	const running = { ...quiet, active: true, key: "one" };
	const start = observe(undefined, running, 0);
	assert.equal(observe(start, running, STALL), start);
	assert.equal(observe(start, { ...running, key: "two" }, STALL)?.since, STALL);
	assert.equal(observe(start, quiet, STALL), undefined);
});

it("never retries authentication, billing, unrelated errors or compaction failures", () => {
	for (const error of [
		"401",
		"403",
		"invalid API key",
		"billing",
		"payment required",
		"quota",
		"token expired",
		"subscription",
		"insufficient credits",
	])
		assert.equal(failureKind(`model_error: network error: ${error}`), "other");
	assert.equal(failureKind("faulted: fetch failed"), "other");
	const compact = afterRun(emptyWatch, { ...failed, text: "model_error: Compaction was aborted" }, 1, true);
	assert.equal(compact.state.failure, 0);
	assert.match(compact.run.text, /fresh thread.*branch.*last commit/);
});

it("allows one continuation per failed input, not one per generation", () => {
	const first = afterRun(emptyWatch, failed, 10, true);
	assert.equal(first.run.news, false);
	assert.equal(first.state.due, 15010);
	const second = afterRun(first.state, { ...failed, task: 9 }, 20000, true);
	assert.equal(second.run.news, true);
	assert.equal(second.state.failure, 0);
	assert.equal(afterRun(second.state, { ...failed, first: 10, task: 11 }, 30000, true).state.failure, 11);
	assert.equal(afterRun(emptyWatch, failed, 1, false).state.failure, 0);
});
