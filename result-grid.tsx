// Coding's pane grid inside the right column. The route owns focus; storage remembers only the arrangement and ids.

import { type SessionId, sessionOf, type ThingId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ShownThings } from "@earendil-works/pi-roam/v1/harness";
import {
	ErrorLine,
	HostedView,
	NotAvailable,
	Settings,
	useEvents,
	useHeld,
	useKindIcon,
	useLinks,
	useMessages,
	usePageSlot,
	useTargetNames,
} from "@earendil-works/pi-roam/v1/web";
import { useViewOrder } from "@earendil-works/pi-roam/v1/web/kit";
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
import { messages } from "./messages.ts";
import { Overview } from "./overview.tsx";
import type { PanelProps } from "./panel.tsx";
import { type AppRoute, appRoute } from "./route.ts";
import { paneOf, RECENT_MS, RecentResults, ResultTabs, thingOf } from "./slots.ts";

import { TaskTab } from "./task-tab.tsx";

const TASKS = "tasks" as PaneId;
const THREADS = "threads" as PaneId;
const CONTEXT = "context" as PaneId;

/** Names are permission filtered. Require the actual home, in this coordinator. */
export function useResults({ workspace, threads, held, route }: PanelProps, ids: ThingId[]) {
	const names = useTargetNames({ things: ids });
	const result = route.value.kind === "result" ? route.value : undefined;
	const rows = ids.flatMap((thing) => {
		const row = names.things.get(thing);
		if (!row || (thing === result?.thing && result.workspace !== row.workspace)) return [];
		return row.workspace === workspace ||
			row.workspace === held.data.session ||
			(threads.kind === "ready" && threads.sessions.has(sessionOf(row.workspace)))
			? [row]
			: [];
	});
	// Only count an actual, authorized visit. Showing a background tab is not a visit.
	const [, saveRecent] = usePageSlot(RecentResults, workspace);
	const visited = rows.find((row) => row.thing === result?.thing)?.thing;
	useEffect(() => {
		if (!visited) return;
		const at = Date.now();
		saveRecent((previous) => [
			{ thing: visited, at },
			...previous.filter((entry) => entry.thing !== visited && entry.at > at - RECENT_MS),
		]);
	}, [visited, saveRecent]);
	return { rows, loading: names.loading || threads.kind === "loading" };
}
export function ResultGrid(props: PanelProps) {
	const { workspace, threads, held, route, shown } = props;
	const { t } = useMessages(messages);
	const links = useLinks();
	const icon = useKindIcon();
	const [saved, save] = usePageSlot(ResultTabs, workspace);
	const result = route.value.kind === "result" ? route.value : undefined;
	// Keep the stored layout readable by releases without Tasks. Insert the fixed tab only for display.
	const focused =
		shown.kind === "tasks" ? TASKS : result ? paneOf(result.thing) : shown.kind === "context" ? CONTEXT : THREADS;
	const persisted =
		focused === TASKS || groupOf(saved, focused)?.active === focused ? saved : openPane(saved, focused);
	let tree = persisted;
	if (props.tasks) {
		const group = groupOf(persisted, CONTEXT)!;
		const before = group.tabs[group.tabs.indexOf(CONTEXT) + 1] ?? null;
		tree = applyPaneEdit(openPane(persisted, TASKS), {
			kind: "move",
			pane: TASKS,
			paneGroup: group.paneGroup,
			before,
		});
		for (const old of groupsOf(persisted)) if (old.active) tree = activatePane(tree, old.active);
		if (focused === TASKS) tree = activatePane(tree, TASKS);
	}
	function saveLayout(next: typeof tree) {
		save(props.tasks ? closePanes(next, [TASKS], undefined).tree : next);
	}
	const ids = panesOf(tree).flatMap((id) => thingOf(id) ?? []);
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
					<ContextTab {...props} />
				</div>
			),
		},
	];
	const routes = new Map<PaneId, AppRoute>([
		[THREADS, { kind: "threads" }],
		[CONTEXT, { kind: "context" }],
	]);
	if (props.tasks) {
		routes.set(TASKS, { kind: "tasks" });
		panes.push({
			pane: TASKS,
			title: t("tasks"),
			closable: false,
			content: (
				<div className={styles.body}>
					<TaskTab {...props} />
				</div>
			),
		});
	}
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
			content: <ResultView result={value} route={route} focused={focused === pane} />,
		});
	}
	const valid = routes.has(focused);
	useEffect(() => {
		if (valid && persisted !== saved) save(persisted);
	}, [valid, saved, save, persisted]);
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
				groupEnd={(group) => (
					<Add
						plus
						workspace={workspace}
						onMade={(thing) => {
							const pane = paneOf(thing);
							save((tree) =>
								applyPaneEdit(openPane(tree, pane), { kind: "move", pane, paneGroup: group, before: null }),
							);
						}}
					/>
				)}
				tree={tree}
				focused={focused}
				onChange={(edit) => {
					if (edit.kind !== "activate") saveLayout(applyPaneEdit(tree, edit));
				}}
				onFocus={(id, how) => navigate(id, how.by === "press")}
				onClose={(ids) => {
					const next = closePanes(tree, ids, focused);
					saveLayout(next.tree);
					if (ids.includes(focused))
						navigate(
							next.focus && routes.has(next.focus) && rows.some((row) => !ids.includes(paneOf(row.thing)))
								? next.focus
								: CONTEXT,
							true,
						);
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

/** The same view order as a Coding tab, including Settings for configuration made with Add. */
export function ResultView({
	result,
	route,
	focused = true,
}: {
	result: Extract<AppRoute, { kind: "result" }>;
	route: PanelProps["route"];
	focused?: boolean;
}) {
	const target = { kind: "thing", workspace: result.workspace, thing: result.thing } as const;
	const pick = useViewOrder(target, { where: "tab" });
	if (pick.kind === "loading") return null;
	if (pick.kind === "failed") return <ErrorLine text={pick.error} />;
	return (
		<div className={`${styles.hosted} ${styles.paneView}`}>
			{pick.kind === "settings" ? (
				<Settings target={target} titled="host" />
			) : pick.kind === "view" ? (
				<HostedView
					view={pick.shown.entry.id}
					target={target}
					piece={focused ? route.inner : []}
					onPiece={(piece, how) => (how === "push" ? route.go(result, piece) : route.replace(result, piece))}
				/>
			) : (
				<NotAvailable />
			)}
		</div>
	);
}
