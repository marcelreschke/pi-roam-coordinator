// The app's piece of the address, read back as it was written, and what an address shows beside the chat.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { sessionOf } from "@earendil-works/pi-roam/v1";
import { DocumentKind } from "@earendil-works/pi-roam/v1/markdown-documents";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type AppRoute, appRoute, CHAT, panelPiece, shownAt } from "../route.ts";

const own = sessionOf(ids.workspace("coordinator"));
const thread = sessionOf(ids.workspace("thread"));
const HERE = { kind: "here" } as const;

describe("the piece", () => {
	it("keeps a result under its coordinator, handing the view its own inner address", () => {
		const thing = ids.thing("notes", DocumentKind);
		const route = { kind: "result", workspace: thread, thing } as const;
		assert.deepEqual(appRoute.parse(["~result", thread, thing, "edit"]), { value: route, inner: ["edit"] });
		assert.deepEqual(appRoute.format(route), ["~result", thread, thing]);
		assert.deepEqual(shownAt(route, HERE, own), {
			kind: "target",
			target: { kind: "thing", workspace: thread, thing },
		});
		assert.equal(appRoute.parse(["~result", thread]), undefined);
	});
	it("reads back what it writes", () => {
		const routes: readonly AppRoute[] = [
			CHAT,
			{ kind: "standalone" },
			{ kind: "thread", session: thread },
			{ kind: "threads" },
			{ kind: "tasks" },
			{ kind: "tasks", task: thread },
			{ kind: "context" },
			{ kind: "context", file: thread },
			{ kind: "new" },
			{ kind: "settings" },
		];
		for (const route of routes) assert.deepEqual(appRoute.parse(appRoute.format(route)), { value: route, inner: [] });
	});

	it("keeps standalone chat explicit and leaves Coding its own start route", () => {
		assert.deepEqual(panelPiece(CHAT, false), ["~standalone"]);
		assert.deepEqual(panelPiece(CHAT, true), []);
		assert.deepEqual(panelPiece({ kind: "new" }, false), ["~new"]);
		assert.deepEqual(appRoute.parse(panelPiece({ kind: "new" }, true))?.value, { kind: "new" });
	});
	it("refuses what it doesn't know of its own, and hands on what a hosted view wrote", () => {
		assert.equal(appRoute.parse(["~threads", "a"]), undefined);
		assert.equal(appRoute.parse(["~thread"]), undefined);
		assert.deepEqual(appRoute.parse(["edit"]), { value: CHAT, inner: ["edit"] });
	});
});

describe("what shows", () => {
	it("is the piece at the workspace itself", () => {
		assert.deepEqual(shownAt({ kind: "context" }, HERE, own), { kind: "context" });
	});

	it("is what a plain link names: a thread, the chat, a thing, a place below", () => {
		const place = ids.workspace("below");
		assert.deepEqual(shownAt(CHAT, { kind: "session", session: thread }, own), { kind: "thread", session: thread });
		assert.deepEqual(shownAt(CHAT, { kind: "session", session: own }, own), { kind: "chat" });
		assert.deepEqual(shownAt(CHAT, { kind: "place", workspace: place }, own), {
			kind: "target",
			target: { kind: "workspace", workspace: place },
		});
	});
});
