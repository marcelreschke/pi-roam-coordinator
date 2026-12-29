import { Button, IconButton, Input } from "@earendil-works/elanor-react";
import { type SessionId, sessionOf, uuidv7, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { mentionPart } from "@earendil-works/pi-roam/v1/mentions";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import {
	AddIcon,
	ArrowBackIcon,
	ArrowDownwardIcon,
	ArrowUpwardIcon,
	ErrorLine,
	NotAvailable,
	plugin,
	useAction,
	useComponent,
	useHeld,
	useLinks,
	useMessages,
	usePageSlot,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { useContext, useRef, useState } from "react";
import { useCoordinators } from "./coordinators.ts";
import { Embedded, threadLink } from "./embedded.ts";
import type { Thread } from "./groups.ts";
import { HoldState } from "./hold-state.tsx";
import { messages } from "./messages.ts";
import type { PanelProps } from "./panel.tsx";
import { TaskDraft } from "./slots.ts";
import { CoordinatorTasks, type Task, TaskMention } from "./task-remote.ts";
import styles from "./task-tab.module.css";

const TasksV1 = plugin("konni.tasks").component("coordinator-v1");
export function useTasksEnabled() {
	return !!useComponent(TasksV1);
}

export function TaskTab({ workspace, shown, route, held, threads }: PanelProps) {
	const { t } = useMessages(messages);
	const access = useWorkspace(workspace, [] as const);
	const hold = useHeld(CoordinatorTasks, { workspace }, ["tasks", "references", "source"] as const);
	const action = useAction(hold.kind === "ready" ? hold.held : undefined);
	const [draft, setDraft] = usePageSlot(
		TaskDraft,
		hold.kind === "ready" ? `${workspace}:${hold.held.data.source}` : workspace,
	);
	const createId = useRef(uuidv7());
	if (hold.kind !== "ready") return <HoldState hold={hold} />;
	const { tasks, references, source } = hold.held.data;
	const sharing = (
		<TaskListSource
			key={source}
			source={source}
			workspace={workspace}
			pending={action.pending}
			change={(source) => void action.run((ctx) => hold.held.plain.share({ source }, ctx))}
		/>
	);
	if (!tasks)
		return (
			<>
				{sharing}
				<NotAvailable />
				<ErrorLine text={action.error} />
			</>
		);
	const api = hold.held.plain;
	const selected = shown.kind === "tasks" ? shown.task : undefined;
	const current = tasks.find((row) => row.taskId === selected);
	const rows = new Map<SessionId, Thread>();
	if (threads.kind === "ready")
		for (const group of threads.groups.values()) for (const row of group) rows.set(row.session, row);
	const linked = new Map<string, SessionId[]>();
	for (const ref of references ?? []) {
		if (!ref.taskId || ref.document) continue;
		const thread = sessionOf(ref.workspace);
		linked.set(ref.taskId, [...(linked.get(ref.taskId) ?? []), thread]);
	}
	const write = access.kind === "ready" && !!access.held.can.rename;
	function change(task: Task, status: Task["status"]) {
		void action.run((ctx) => api.update({ taskId: task.taskId, status }, ctx));
	}
	async function add() {
		const title = draft.trim();
		if (!title) return;
		const taskId = createId.current;
		const result = await action.run((ctx) => api.create({ taskId, title }, ctx));
		if (result.kind === "done") {
			createId.current = uuidv7();
			setDraft((now) => (now === draft ? "" : now));
		}
	}
	return (
		<div className={styles.tab} data-coordinator-tasks="">
			<ErrorLine text={action.error} />
			<div className={styles.columns} data-detail={!!selected}>
				<div className={styles.list}>
					{access.kind === "ready" && access.held.can.request && (
						<form
							className={styles.form}
							onSubmit={(event) => {
								event.preventDefault();
								void add();
							}}
						>
							<Input
								data-task-new=""
								aria-label={t("taskNew")}
								placeholder={t("taskNew")}
								maxLength={500}
								value={draft}
								onValueChange={(text) => {
									createId.current = uuidv7();
									setDraft(text);
								}}
							/>
							<IconButton
								type="submit"
								hierarchy="tertiary"
								disabled={!draft.trim() || action.pending}
								aria-label={t("add")}
							>
								<AddIcon />
							</IconButton>
						</form>
					)}
					{sharing}
					{tasks.map((task, index) => {
						const { taskId, title, status } = task;
						const done = status === "done";
						return (
							<div className={styles.row} key={taskId} data-task-row={taskId} data-selected={task === current}>
								<input
									type="checkbox"
									aria-label={title}
									checked={done}
									disabled={!write || action.pending || !!task.statusSource}
									onChange={() => change(task, done ? "open" : "done")}
								/>
								<div className={styles.text}>
									<button
										className={styles.title}
										data-done={done}
										type="button"
										onClick={() => route.go({ kind: "tasks", task: taskId })}
									>
										{title}
									</button>
									{status === "inProgress" && !linked.has(taskId) && <span>{t("inProgress")}</span>}
									<ThreadLinks rows={rows} threads={linked.get(taskId)} />
								</div>
								{write && (
									<div className={styles.moves}>
										<IconButton
											hierarchy="tertiary"
											aria-label={t("taskUp")}
											disabled={index === 0 || action.pending}
											onClick={() =>
												void action.run((ctx) =>
													api.reorder({ taskId, before: tasks[index - 1]!.taskId }, ctx),
												)
											}
										>
											<ArrowUpwardIcon />
										</IconButton>
										<IconButton
											hierarchy="tertiary"
											aria-label={t("taskDown")}
											disabled={index === tasks.length - 1 || action.pending}
											onClick={() =>
												void action.run((ctx) =>
													api.reorder({ taskId, before: tasks[index + 2]?.taskId ?? null }, ctx),
												)
											}
										>
											<ArrowDownwardIcon />
										</IconButton>
									</div>
								)}
							</div>
						);
					})}
				</div>
				{selected && (
					<aside className={styles.detail}>
						<Button hierarchy="tertiary" onClick={() => route.go({ kind: "tasks" })}>
							<ArrowBackIcon />
							{t("tasks")}
						</Button>
						{current ? (
							<>
								<h2>{current.title}</h2>
								<div>
									<select
										aria-label={t("taskState")}
										disabled={!write || action.pending || !!current.statusSource}
										value={current.status}
										onChange={(event) => change(current, event.target.value as Task["status"])}
									>
										{(["open", "inProgress", "done"] as const).map((s) => (
											<option key={s} value={s}>
												{t(s)}
											</option>
										))}
									</select>
								</div>
								{current.priority && (
									<p>
										{t("priority")}: {t(current.priority)}
									</p>
								)}
								{current.dueDate && (
									<p>
										{t("due")}: <time dateTime={current.dueDate}>{current.dueDate}</time>
									</p>
								)}
								<ThreadLinks rows={rows} threads={linked.get(selected)} detail />
								{write &&
									threads.kind === "ready" &&
									held.data.session &&
									current.status !== "done" &&
									!linked.has(selected) && <Start key={selected} session={held.data.session} task={current} />}
							</>
						) : (
							<NotAvailable />
						)}
					</aside>
				)}
			</div>
		</div>
	);
}
function ThreadLinks({
	rows,
	threads,
	detail,
}: {
	rows: Map<SessionId, Thread>;
	threads: SessionId[] | undefined;
	detail?: boolean;
}) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const embedded = useContext(Embedded);
	return threads?.map((session) => {
		const thread = rows.get(session);
		if (!thread) return <RelatedThread key={session} session={session} />;
		const state = thread.requests.length
			? t("waiting")
			: thread.asking
				? t("taskAsking")
				: thread.mark === "working"
					? t("working")
					: thread.resolved
						? t("resolved")
						: thread.mark === "failed"
							? t("reportFailed")
							: t("idle");
		return (
			<div key={thread.session}>
				<button
					data-waiting={thread.requests.length > 0}
					className={styles.link}
					type="button"
					onClick={() => links.open(...threadLink(embedded, thread.session))}
				>
					{thread.mark === "unread" && <span className={styles.dot} role="img" aria-label={t("unread")} />}
					{thread.name} · {state}
				</button>
				{detail && thread.line && <p>{thread.line}</p>}
			</div>
		);
	});
}

// A real chat submission, subject to Send. The coordinator chooses the repo and observes its normal concurrency limit.
function Start({ session, task }: { session: SessionId; task: Task }) {
	const { t } = useMessages(messages);
	const agent = useSessionAgent(session, ["main"] as const);
	const conversation = agent.kind === "ready" ? agent.held.data.main : null;
	const hold = useHeld(AgentConversation, conversation ? { session, conversation } : undefined, [] as const);
	const sender = hold.kind === "ready" ? hold.held.can.send : undefined;
	const action = useAction(sender);
	const [sent, setSent] = useState(false);
	const [requestId] = useState(() => uuidv7());
	if (!sender) return null;
	if (sent) return <output>{t("taskSent")}</output>;
	return (
		<div>
			<Button
				data-task-start=""
				disabled={action.pending}
				onClick={async () => {
					const result = await action.run((ctx) =>
						sender.submit(
							{
								parts: [t("taskBrief"), mentionPart(TaskMention, { taskId: task.taskId }, task.title)],
								to: "agent",
								whenBusy: "followUp",
								requestId,
							},
							ctx,
						),
					);
					if (result.kind === "done") setSent(true);
				}}
			>
				{t("taskStart")}
			</Button>
			<ErrorLine text={action.error} />
		</div>
	);
}

// A shared list can refer to sessions elsewhere. Never use the current coordinator as their parent.
function RelatedThread({ session }: { session: SessionId }) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const hold = useWorkspace(session, ["info", "activity"] as const);
	if (hold.kind !== "ready" || !hold.held.data.info.present) return null;
	const { info, activity } = hold.held.data;
	const state =
		activity?.attention === "working"
			? t("working")
			: activity?.attention === "needs-you"
				? t("taskAsking")
				: activity?.attention === "failed"
					? t("reportFailed")
					: t("idle");
	return (
		<button className={styles.link} type="button" onClick={() => links.open(...threadLink(null, session))}>
			{info.name} · {state}
		</button>
	);
}
function TaskListSource({
	workspace,
	source,
	pending,
	change,
}: {
	workspace: WorkspaceId;
	source: WorkspaceId;
	pending: boolean;
	change: (id: WorkspaceId) => void;
}) {
	const { t } = useMessages(messages);
	const coordinators = useCoordinators();
	const [choice, setChoice] = useState(source);
	if (coordinators.kind !== "ready") return null;
	const admin = coordinators.rows.filter((row) => row.role === "admin");
	const title =
		source === workspace
			? t("ownList")
			: t("sharedList", coordinators.rows.find((row) => row.workspace === source)?.name ?? t("coordinator"));
	if (!admin.some((row) => row.workspace === workspace) || (admin.length === 1 && source === workspace))
		return source === workspace ? null : <p>{title}</p>;
	return (
		<details className={styles.source}>
			<summary>{title}</summary>
			<p>{t("taskSharing")}</p>
			<select
				data-task-source=""
				aria-label={t("taskList")}
				disabled={pending}
				value={choice}
				onChange={(event) => setChoice(event.target.value as WorkspaceId)}
			>
				{!admin.some((row) => row.workspace === source) && (
					<option disabled value={source}>
						{title}
					</option>
				)}
				{admin.map((row) => (
					<option key={row.workspace} value={row.workspace}>
						{row.workspace === workspace ? t("ownList") : row.path.map((p) => p.name).join(" / ") || row.name}
					</option>
				))}
			</select>
			<Button disabled={choice === source || pending} onClick={() => change(choice)}>
				{t("useList")}
			</Button>
		</details>
	);
}
