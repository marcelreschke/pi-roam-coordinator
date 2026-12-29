// The panel beside the chat (on a phone the screen under its tabs): the threads (`overview.tsx`) and what was made
// (`context.tsx`) as two tabs, and what they open in their place: a thread with its session's own header, and, each
// under a bar with its way back, a new thread's start, a document, a widget or whatever else the address names.

import { Button, IconButton, Tabs } from "@earendil-works/elanor-react";
import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	AddIcon,
	ArrowBackIcon,
	ErrorLine,
	type Held,
	HostedView,
	NotAvailable,
	type Target,
	useAction,
	useLinks,
	useLocate,
	useMessages,
	useNarrowViewport,
	usePageSlot,
	useWatch,
} from "@earendil-works/pi-roam/v1/web";
import { SessionFrame, StartComposer } from "@earendil-works/pi-roam/v1/web/coding";
import { useNearestDefaults } from "@earendil-works/pi-roam/v1/web/sessions";
import { type ReactNode, useContext, useMemo, useState } from "react";
import styles from "./app.module.css";
import { ContextTab } from "./context.tsx";
import type { CoordinatorId, CoordinatorKind } from "./contract.ts";
import { Embedded, threadLink } from "./embedded.ts";
import { HoldState } from "./hold-state.tsx";
import { useMayMakeIn } from "./makes.ts";
import { messages } from "./messages.ts";
import { Overview } from "./overview.tsx";
import { ResultGrid, ResultView, useResults } from "./result-grid.tsx";
import { type AppRoute, appRoute, CHAT, panelPiece, type Route, type Shown } from "./route.ts";
import { ClosedThread } from "./slots.ts";
import { TaskTab } from "./task-tab.tsx";
import { type ThreadActs, ThreadHead } from "./thread-head.tsx";
import type { ThreadsHeld } from "./threads-held.ts";

/** What the app reads of the Coordinator. */
export const COORDINATOR_READ = ["goal", "session", "threads"] as const;

/** The Coordinator as the app holds it. */
export type CoordinatorHeld = Held<typeof CoordinatorKind.contract, typeof COORDINATOR_READ>;

/** What the panel takes. */
export type PanelProps = {
	readonly coordinator: CoordinatorId;
	readonly workspace: WorkspaceId;
	readonly held: CoordinatorHeld;
	readonly threads: ThreadsHeld;
	readonly tasks: boolean;
	readonly shown: Shown;
	readonly route: Route;
};

/** The panel (see the file's head). */
export function Panel(props: PanelProps) {
	const { t } = useMessages(messages);
	const { workspace, shown, route } = props;
	const embedded = useContext(Embedded);
	const links = useLinks();
	const narrow = useNarrowViewport();
	if (
		!narrow &&
		(shown.kind === "chat" ||
			shown.kind === "threads" ||
			shown.kind === "tasks" ||
			shown.kind === "context" ||
			(route.value.kind === "result" && shown.kind === "target"))
	)
		return <ResultGrid {...props} />;
	switch (shown.kind) {
		case "tasks":
			return props.tasks ? <TaskTab {...props} /> : <NotAvailable />;
		case "chat":
		case "threads":
		case "context":
			return shown.kind === "context" ? (
				<ContextTab {...props} />
			) : (
				<Overview resolve={props.held.can.mark} threads={props.threads} workspace={workspace} />
			);
		case "new":
			return (
				<Opened name={t("newThread")} to={THREADS} workspace={workspace}>
					<div className={styles.start}>
						<RepoStarts
							workspace={workspace}
							held={props.held}
							open={(session) => links.replace(...threadLink(embedded, session))}
						/>
					</div>
				</Opened>
			);
		case "thread":
			// A pasted subroute may name a session outside this coordinator. Only host visible children.
			if (route.value.kind === "thread") {
				if (props.threads.kind !== "ready") return <HoldState hold={props.threads} />;
				if (!props.threads.sessions.has(shown.session)) return <NotAvailable />;
			}
			return <OpenedThread {...props} session={shown.session} />;
		case "target": {
			if (route.value.kind === "result") return <PhoneResult {...props} result={route.value} />;
			return (
				<Opened name={<TargetName target={shown.target} />} to={CONTEXT} workspace={workspace}>
					<div className={styles.hosted}>
						<HostedView
							onPiece={(piece, how) => (how === "push" ? route.go(CHAT, piece) : route.replace(CHAT, piece))}
							piece={route.inner}
							target={shown.target}
						/>
					</div>
				</Opened>
			);
		}
	}
}

function PhoneResult(props: PanelProps & { result: Extract<AppRoute, { kind: "result" }> }) {
	const { result, workspace, route } = props;
	const { rows, loading } = useResults(props, [result.thing]);
	return (
		<Opened name={rows[0]?.name} to={CONTEXT} workspace={workspace}>
			{rows.length ? <ResultView result={result} route={route} /> : loading ? null : <NotAvailable />}
		</Opened>
	);
}
const THREADS: AppRoute = { kind: "threads" };
const CONTEXT: AppRoute = { kind: "context" };

/** A tab: the chat (on a phone), the threads with how many wait for the reader, what was made. */
export type TabName = "chat" | "threads" | "context" | "tasks";

/** The tabs, each a step of its own, and New thread at their end for someone who may start one. */
export function PanelTabs({
	tabs,
	waiting,
	workspace,
}: {
	readonly tabs: readonly TabName[];
	readonly waiting: number;
	readonly workspace: WorkspaceId;
}) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const embedded = useContext(Embedded);
	const starts = useMayMakeIn(workspace, SessionWorkspace);
	const open = (route: AppRoute) =>
		links.open({ kind: "workspace", workspace }, { kind: "piece", piece: panelPiece(route, embedded !== null) });
	return (
		<div className={styles.tabs}>
			<Tabs.List>
				{tabs.map((tab) => (
					<Tabs.Tab data-coordinator-tab={tab} key={tab} onClick={() => open({ kind: tab })} value={tab}>
						{t(tab)}
						{tab === "threads" && waiting > 0 ? (
							<span
								aria-label={t("waitCount", waiting)}
								className={styles.badge}
								data-coordinator-waiting={waiting}
								role="img"
							>
								{waiting}
							</span>
						) : null}
					</Tabs.Tab>
				))}
				<Tabs.Indicator />
			</Tabs.List>
			{starts ? (
				<IconButton
					aria-label={t("newThread")}
					data-coordinator-new=""
					hierarchy="tertiary"
					onClick={() => open(NEW)}
				>
					<AddIcon />
				</IconButton>
			) : null}
		</div>
	);
}

const NEW: AppRoute = { kind: "new" };

/** What one of the lists opened, under its bar: back to the list `to`, and its name. */
function Opened({
	workspace,
	to,
	name,
	children,
}: {
	readonly workspace: WorkspaceId;
	readonly to: AppRoute;
	readonly name: ReactNode;
	readonly children: ReactNode;
}) {
	const { t } = useMessages(messages);
	const links = useLinks();
	// Up to its list, in place: the entry below is the list where it was opened from there, and the browser's Back never
	// returns to what was left.
	const back = () => links.replace({ kind: "workspace", workspace }, { kind: "piece", piece: appRoute.format(to) });
	return (
		<div className={styles.panel}>
			<div className={styles.bar}>
				<IconButton aria-label={t("back")} data-coordinator-back="" hierarchy="tertiary" onClick={back}>
					<ArrowBackIcon />
				</IconButton>
				<span className={styles.barName}>{name}</span>
			</div>
			{children}
		</div>
	);
}

/** The name of what is opened, once known. */
function TargetName({ target }: { readonly target: Target }) {
	const located = useLocate(target);
	if (located.kind !== "ready") return null;
	return located.placement === "workspace" ? located.path.at(-1)?.name : located.row.name;
}

/** A thread: its session as Coding shows it, its buttons in the session's own header (`thread-head.tsx`). */
function OpenedThread({ workspace, held, session }: PanelProps & { readonly session: SessionId }) {
	const links = useLinks();
	const mark = held.can.mark;
	const action = useAction(held);
	const [, setClosed] = usePageSlot(ClosedThread, workspace);
	const resolved = held.data.threads.rows.some((note) => note.session === session && note.resolved);
	const { run, pending } = action;
	const acts = useMemo<ThreadActs>(
		() => ({
			resolve:
				mark === undefined
					? undefined
					: {
							resolved,
							pending,
							toggle: () => void run((ctx) => mark.setResolved({ thread: session, resolved: !resolved }, ctx)),
						},
			openInCoding: () => links.open({ kind: "workspace", workspace: session }, { kind: "app", app: CodingApp }),
			close: () => {
				setClosed(session);
				links.replace({ kind: "workspace", workspace }, { kind: "piece", piece: appRoute.format(THREADS) });
			},
		}),
		[mark, resolved, pending, run, session, links, setClosed, workspace],
	);
	return (
		<ThreadHead.Provider value={acts}>
			<div className={styles.frame} data-coordinator-thread={session}>
				<ErrorLine text={action.error} />
				<SessionFrame session={session} />
			</div>
		</ThreadHead.Provider>
	);
}
function RepoStarts({
	workspace,
	held,
	open,
}: {
	workspace: WorkspaceId;
	held: CoordinatorHeld;
	open: (session: SessionId) => void;
}) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	const configure = held.can.configure;
	const repos = useWatch(configure?.entries);
	const nearest = useNearestDefaults(workspace);
	const scratch = nearest.kind === "ready" && nearest.defaults?.location?.kind === "scratch";
	const [useScratch, setUseScratch] = useState(false);
	if (!configure) return <NotAvailable />;
	if (!repos) return null;
	if (!repos.length || (useScratch && scratch)) return <StartComposer place={workspace} onStarted={open} />;
	return (
		<div className={styles.repoStarts}>
			<span>{t("repoHint")}</span>
			{repos.map((r, index) => (
				<Button
					key={r.name}
					data-open-repo={r.name}
					hierarchy={index === 0 ? "primary" : "secondary"}
					title={[r.purpose, r.folder ?? r.github, r.branch].filter(Boolean).join(" · ")}
					disabled={action.pending}
					onClick={async () => {
						const result = await action.run((ctx) => configure.openRepo({ repo: r.name }, ctx));
						if (result.kind === "done") open(result.value.thread);
					}}
				>
					{r.name}
				</Button>
			))}
			{scratch ? (
				<Button
					data-start-scratch=""
					hierarchy="tertiary"
					disabled={action.pending}
					onClick={() => setUseScratch(true)}
				>
					{t("scratchStart")}
				</Button>
			) : null}
			<ErrorLine text={action.error} />
		</div>
	);
}
