// What the page keeps of the reader's in a workspace: whether its resolved threads are unfolded, and the thread they
// just closed, where the focus returns.

import { bool, checkValue, type SessionId, ThingId } from "@earendil-works/pi-roam/v1";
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
				ids.every(
					(id) =>
						id === "threads" ||
						id === "context" ||
						(id.startsWith("item:") && checkValue(ThingId, id.slice(5)) === undefined),
				)
			)
				return tree;
		},
	},
});
