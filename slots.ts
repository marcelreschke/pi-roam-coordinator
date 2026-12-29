// What the page keeps of the reader's in a workspace: whether its resolved threads are unfolded, and the thread they
// just closed, where the focus returns.

import { arr, bool, checkValue, int, obj, type SessionId, str, ThingId } from "@earendil-works/pi-roam/v1";
import { plugin } from "@earendil-works/pi-roam/v1/web";
import { type PaneId, type PaneNode, panesOf, paneTree, parsePaneTree } from "@earendil-works/pi-roam/v1/web/layout";
import { coordinatorPlugin } from "./plugin.ts";

const web = plugin(coordinatorPlugin.name);

/** Whether a workspace's resolved threads show, per workspace, person and device. */
export const ResolvedOpen = web.pageSlot<boolean>("resolved-open", {
	initial: false,
	stored: { version: 1, schema: bool() },
});

/** The thread closed last in a workspace, until its row has the focus. */
export const ClosedThread = web.pageSlot<SessionId | undefined>("closed-thread", { initial: undefined });

const PREFIX = "item:";
export const paneOf = (thing: ThingId) => `${PREFIX}${thing}` as PaneId;
export function thingOf(id: string): ThingId | undefined {
	if (!id.startsWith(PREFIX)) return;
	const thing = id.slice(PREFIX.length);
	return thing && checkValue(ThingId, thing) === undefined ? (thing as ThingId) : undefined;
}

/** Only ids persist. Resolve names, homes and access again for this person. */
export const ResultTabs = web.pageSlot<PaneNode>("results", {
	initial: paneTree(["threads" as PaneId, "context" as PaneId]),
	stored: {
		version: 1,
		parse: (value) => {
			const tree = parsePaneTree(value);
			if (!tree) return;
			const ids: string[] = panesOf(tree);
			if (
				ids.includes("threads") &&
				ids.includes("context") &&
				ids.every((id) => id === "threads" || id === "context" || thingOf(id) !== undefined)
			)
				return tree;
		},
	},
});
export const TaskDraft = web.pageSlot<string>("task-draft", {
	initial: "",
	stored: { version: 1, parse: (s) => (typeof s === "string" && s.length <= 500 ? s : undefined), evict: "last" },
});

// A private path never enters the URL, stored layout or a shared result. A reload returns to the list.
export const Reading = web.pageSlot<readonly { id: string; key: string; path: string }[]>("reading", {
	initial: [],
});

export const RECENT_MS = 7 * 24 * 60 * 60_000;
export const RecentResults = web.pageSlot<{ thing: ThingId; at: number }[]>("recent-results", {
	initial: [],
	stored: { version: 1, schema: arr(obj({ thing: ThingId, at: int() })) },
});
// Per person and device, not shared. Only opaque folder keys are stored, never names or paths.
export const LibraryOpen = web.pageSlot<boolean>("library-open", {
	initial: false,
	stored: { version: 1, schema: bool() },
});
export const Folds = web.pageSlot<string[]>("library-folds", {
	initial: [],
	stored: { version: 1, schema: arr(str()) },
});

export const ResultsOpen = web.pageSlot<boolean>("results-open", {
	initial: false,
	stored: { version: 1, schema: bool() },
});
