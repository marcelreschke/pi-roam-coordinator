import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { Destination, Target } from "@earendil-works/pi-roam/v1/web";
import { createContext } from "react";
import { appRoute } from "./route.ts";

/** A report may outlive its thread here. Only link current children into the panel. */
export const ChatThreads = createContext<ReadonlySet<SessionId> | undefined>(undefined);

export const Embedded = createContext<WorkspaceId | null>(null);
export function threadLink(
	workspace: WorkspaceId | null,
	session: SessionId,
): readonly [Target, Destination | undefined] {
	return workspace === null
		? ([{ kind: "workspace", workspace: session }, undefined] as const)
		: ([
				{ kind: "workspace", workspace },
				{ kind: "piece", piece: appRoute.format({ kind: "thread", session }) },
			] as const);
}

export function resultLink(
	workspace: WorkspaceId,
	home: WorkspaceId,
	thing: import("@earendil-works/pi-roam/v1").ThingId,
): readonly [Target, Destination] {
	return [
		{ kind: "workspace", workspace },
		{ kind: "piece", piece: appRoute.format({ kind: "result", workspace: home, thing }) },
	];
}
