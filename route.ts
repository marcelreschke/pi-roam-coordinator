// The app's piece of the address (`appRoute`) and what a coordinated workspace shows beside its chat for an address
// (`shownAt`): one of the panel's tabs, a thread, a new thread's start, or whatever else the address names (a document,
// a place below). Every one is a link and a step of the browser's Back.

import { checkValue, type SessionId, sessionOf, ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { RouteShape, Target, ViewRoute } from "@earendil-works/pi-roam/v1/web";
import { CoordinatorApp } from "./contract.ts";

/**
 * The app's piece: none is the workspace itself (its chat, on a desktop beside its threads), `~threads` and `~context`
 * the panel's tabs (on a phone each a screen), `~new` the start of a thread, `~settings` the Settings face of what the
 * address names. Standalone uses a session's own address (also for guests). Coding hosts the thread at
 * `~thread/<id>` under its coordinator; `~startThread` avoids Coding's reserved `~new`.
 * `~standalone` explicitly requests the app instead of taking the default path into Coding.
 */
export type AppRoute =
	| { readonly kind: "result"; readonly workspace: WorkspaceId; readonly thing: ThingId }
	| { readonly kind: "standalone" }
	| { readonly kind: "thread"; readonly session: SessionId }
	| { readonly kind: "chat" }
	| { readonly kind: "threads" }
	| { readonly kind: "context"; readonly file?: string }
	| { readonly kind: "tasks"; readonly task?: string }
	| { readonly kind: "new" }
	| { readonly kind: "settings" };

/** The app's route, as its parts get it. */
export type Route = ViewRoute<AppRoute>;

/** The workspace itself. */
export const CHAT: AppRoute = { kind: "chat" };

/** The piece showing the focus's Settings face (`appView`'s `settingsPiece`). */
export const SETTINGS: AppRoute = { kind: "settings" };

export const appRoute: RouteShape<AppRoute> = {
	parse: (segments) => {
		const [first] = segments;
		if (
			first === "~context" &&
			segments.length === 2 &&
			segments[1] &&
			checkValue(WorkspaceId, segments[1]) === undefined
		)
			return { value: { kind: "context", file: segments[1] }, inner: [] };
		if (
			first === "~tasks" &&
			segments.length === 2 &&
			segments[1] &&
			checkValue(WorkspaceId, segments[1]) === undefined
		)
			return { value: { kind: "tasks", task: segments[1] }, inner: [] };
		if (first === "~result") {
			const [, workspace, thing, ...inner] = segments;
			if (
				!workspace ||
				!thing ||
				checkValue(WorkspaceId, workspace) !== undefined ||
				checkValue(ThingId, thing) !== undefined
			)
				return undefined;
			return { value: { kind: "result", workspace: workspace as WorkspaceId, thing: thing as ThingId }, inner };
		}
		if (first === "~thread") {
			const id = segments[1];
			return segments.length === 2 && id && checkValue(WorkspaceId, id) === undefined
				? { value: { kind: "thread", session: sessionOf(id as WorkspaceId) }, inner: [] }
				: undefined;
		}
		if (first && Object.hasOwn(KINDS, first))
			return segments.length === 1 ? { value: { kind: KINDS[first as keyof typeof KINDS] }, inner: [] } : undefined;
		return { value: CHAT, inner: segments };
	},
	format: (value) =>
		value.kind === "context" && value.file
			? ["~context", value.file]
			: value.kind === "tasks" && value.task
				? ["~tasks", value.task]
				: value.kind === "result"
					? ["~result", value.workspace, value.thing]
					: value.kind === "thread"
						? ["~thread", value.session]
						: value.kind === "chat"
							? []
							: [`~${value.kind}`],
};

const KINDS = {
	"~standalone": "standalone",
	"~startThread": "new",
	"~tasks": "tasks",
	"~threads": "threads",
	"~context": "context",
	"~new": "new",
	"~settings": "settings",
} as const;

/** Links inside the app must not send its chat back to the default Coding view. */
export const STANDALONE = { kind: "app", app: CoordinatorApp, piece: appRoute.format({ kind: "standalone" }) } as const;

/** Coding owns ~new itself. Keep old standalone links working, including on the phone. */
export function panelPiece(route: AppRoute, embedded: boolean): readonly string[] {
	if (embedded && route.kind === "new") return ["~startThread"];
	if (!embedded && route.kind === "chat") return STANDALONE.piece;
	return appRoute.format(route);
}

/** What a coordinated workspace shows beside its chat. */
export type Shown =
	| { readonly kind: "chat" }
	| { readonly kind: "threads" }
	| { readonly kind: "context"; readonly file?: string }
	| { readonly kind: "tasks"; readonly task?: string }
	| { readonly kind: "new" }
	| { readonly kind: "thread"; readonly session: SessionId }
	| { readonly kind: "target"; readonly target: Extract<Target, { readonly kind: "workspace" | "thing" }> };

/** What the address names besides its piece: the workspace itself, one of its sessions, a thing, or a place below. */
export type Focus =
	| { readonly kind: "here" }
	| { readonly kind: "session"; readonly session: SessionId }
	| { readonly kind: "thing"; readonly workspace: WorkspaceId; readonly thing: ThingId }
	| { readonly kind: "place"; readonly workspace: WorkspaceId };

/** What shows for `route` and `focus`, `own` the coordinator's own session. */
export function shownAt(route: AppRoute, focus: Focus, own: SessionId | null): Shown {
	switch (focus.kind) {
		case "thing":
			return { kind: "target", target: focus };
		case "place":
			return { kind: "target", target: { kind: "workspace", workspace: focus.workspace } };
		case "session":
			return focus.session === own ? CHAT_SHOWN : { kind: "thread", session: focus.session };
		case "here":
			if (route.kind === "result")
				return { kind: "target", target: { kind: "thing", workspace: route.workspace, thing: route.thing } };
			// The Settings face is drawn before this is asked.
			return route.kind === "settings" || route.kind === "standalone" ? CHAT_SHOWN : route;
	}
}

const CHAT_SHOWN: Shown = { kind: "chat" };
