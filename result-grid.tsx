// Coding's pane grid inside the right column. The route owns focus; storage remembers only the arrangement and ids.

import { type SessionId, sessionOf, type ThingId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ShownThings } from "@earendil-works/pi-roam/v1/harness";
import {
	HostedView,
	NotAvailable,
	useEvents,
	useHeld,
	useKindIcon,
	useLinks,
	useMessages,
	usePageSlot,
	useTargetNames,
} from "@earendil-works/pi-roam/v1/web";
import {
	activatePane,
	applyPaneEdit,
	closePanes,
	groupOf,
	groupsOf,
	openPane,
	type Pane,
	type PaneId,
	PaneLayout,
	panesOf,
} from "@earendil-works/pi-roam/v1/web/layout";
import { useEffect } from "react";
import styles from "./app.module.css";
import { Add, ContextTab } from "./context.tsx";
import { RESULT_KINDS } from "./contract.ts";
import { messages } from "./messages.ts";
import { Overview } from "./overview.tsx";
import type { PanelProps } from "./panel.tsx";
import { type AppRoute, appRoute } from "./route.ts";
import { ResultTabs } from "./slots.ts";

const THREADS = "threads" as PaneId;
const CONTEXT = "context" as PaneId;
const paneOf = (thing: ThingId) => `item:${thing}` as PaneId;

/** Names are permission filtered. Require a supported kind and the actual home, in this coordinator. */
export function useResults({ workspace, threads, held, route }: PanelProps, ids: ThingId[]) {
	const names = useTargetNames({ things: ids });
	const result = route.value.kind === "result" ? route.value : undefined;
	const rows = ids.flatMap((thing) => {
		const row = names.things.get(thing);
		if (
			!row ||
			!RESULT_KINDS.some((k) => k.name === row.kind) ||
			(thing === result?.thing && result.workspace !== row.workspace)
		)
			return [];
		return row.workspace === workspace ||
			row.workspace === held.data.session ||
			(threads.kind === "ready" && threads.sessions.has(sessionOf(row.workspace)))
			? [row]
			: [];
	});
	return { rows, loading: names.loading || threads.kind === "loading" };
}
export function ResultGrid(props: PanelProps) {
	const { workspace, threads, held, route, shown } = props;
	const { t } = useMessages(messages);
	const links = useLinks();
	const icon = useKindIcon();
	const [saved, save] = usePageSlot(ResultTabs, workspace);
	const result = route.value.kind === "result" ? route.value : undefined;
	const focused = result ? paneOf(result.thing) : shown.kind === "context" ? CONTEXT : THREADS;
	const tree = groupOf(saved, focused)?.active === focused ? saved : openPane(saved, focused);
	const ids = panesOf(tree)
		.filter((id) => id.startsWith("item:"))
		.map((id) => id.slice(5) as ThingId);
	const { rows, loading } = useResults(props, ids);
	const waiting = threads.kind === "ready" ? threads.groups.get("waiting")!.length : 0;
	const panes: Pane[] = [
		{
			pane: THREADS,
			title: waiting ? `${t("threads")} (${waiting})` : t("threads"),
			closable: false,
			content: (
				<div className={styles.body}>
					<Overview resolve={held.can.mark} threads={threads} workspace={workspace} />
				</div>
			),
		},
		{
			pane: CONTEXT,
			title: t("context"),
			closable: false,
			content: (
				<div className={styles.body}>
					<ContextTab workspace={workspace} />
				</div>
			),
		},
	];
	const routes = new Map<PaneId, AppRoute>([
		[THREADS, { kind: "threads" }],
		[CONTEXT, { kind: "context" }],
	]);
	for (const row of rows) {
		const thing = row.thing;
		const pane = paneOf(thing);
		const value = { kind: "result", workspace: row.workspace, thing } as const;
		routes.set(pane, value);
		panes.push({
			pane,
			title: row.name,
			icon: icon(row.kind),
			closable: true,
			content: (
				<div className={`${styles.hosted} ${styles.paneView}`}>
					<HostedView
						target={{ kind: "thing", workspace: row.workspace, thing }}
						piece={focused === pane ? route.inner : []}
						onPiece={(piece, how) => (how === "push" ? route.go(value, piece) : route.replace(value, piece))}
					/>
				</div>
			),
		});
	}
	const valid = routes.has(focused);
	useEffect(() => {
		if (valid && tree !== saved) save(tree);
	}, [valid, saved, save, tree]);
	if (!valid) return loading ? null : <NotAvailable />;
	function navigate(id: PaneId, replace: boolean) {
		const value = routes.get(id);
		if (!value) return;
		const target = { kind: "workspace", workspace } as const;
		const destination = { kind: "piece", piece: appRoute.format(value) } as const;
		if (replace) links.replace(target, destination);
		else links.open(target, destination);
	}
	return (
		<div className={styles.panel} data-coordinator-waiting={waiting || undefined}>
			<PaneLayout
				panes={panes}
				groupEnd={() => <Add plus workspace={workspace} />}
				tree={tree}
				focused={focused}
				onChange={(edit) => {
					if (edit.kind !== "activate") save(applyPaneEdit(tree, edit));
				}}
				onFocus={(id, how) => navigate(id, how.by === "press")}
				onClose={(ids) => {
					const next = closePanes(tree, ids, focused);
					save(next.tree);
					if (ids.includes(focused))
						navigate(next.focus && routes.has(next.focus) && next.focus !== THREADS ? next.focus : CONTEXT, true);
				}}
			/>
		</div>
	);
}

/** The coordinator's transcript isn't a Coding SessionFrame. Honor its show events without stealing focus. */
export function ShownResults({ session, workspace }: { session: SessionId; workspace: WorkspaceId }) {
	const hold = useHeld(ShownThings, { session }, [] as const);
	const [, save] = usePageSlot(ResultTabs, workspace);
	useEvents(hold.kind === "ready" ? hold.held.can.read?.shown : undefined, ({ value }) => {
		const pane = paneOf(value.thing);
		save((tree) => {
			if (groupOf(tree, pane)) return tree;
			const active = groupsOf(tree)[0]?.active;
			const next = openPane(tree, pane);
			return active ? activatePane(next, active) : next;
		});
	});
	return null;
}
