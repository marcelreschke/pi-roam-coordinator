// What the coordinator does with its threads on the server, as the server: starting one, giving one more to do,
// stopping, looking and reading; and what is said of one, a line or that it is resolved. Threads are made by the
// plugin, never in a person's name, so a make gives nobody a role: who may use one is the workspace's.
//
// The limit is kept here, by counting before a thread is given work. Work refused is remembered, so the coordinator is
// told once there is room (`reports.ts`).

import {
	type Caller,
	type Ctx,
	epochNow,
	forbidden,
	type Host,
	invalid,
	NO_TIME,
	type PiRoamPrincipal,
	type Reference,
	type SessionId,
	sessionOf,
	sleep,
} from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import type { MachineKeep } from "@earendil-works/pi-roam/v1/server/environments";
import { checkMachine, machineAnswer, placedLocation } from "@earendil-works/pi-roam/v1/server/environments";
import { nearestDefaults } from "@earendil-works/pi-roam/v1/server/sessions";
import {
	type LocationChoiceInput,
	SessionControl,
	type SessionSummary,
	SessionWorkspace,
} from "@earendil-works/pi-roam/v1/sessions";
import type { CoordinatorId, Entry, RepoChoice, Started, Target, ThreadLook, WorktreeAsk } from "./contract.ts";
import { MAKER } from "./maker.ts";
import { ThreadMessages } from "./own.ts";

import { isHome, type Known, type Own, ownOf, placed, rowsOf, sessionsAt, standing } from "./standing.ts";
import { effectiveEntries, NOTES_MAX, targetsOf } from "./store.ts";
import { BEFORE_ALL, briefText, lineOf } from "./words.ts";
import { branchAt, inspectWorktree, type MadeWorktree, makeWorktree } from "./worktree.ts";

/** What acting for a Coordinator needs: it, the server's host, who calls and how machines are reached. */
export type Acting = Known & {
	readonly host: () => Pick<Host<PiRoamPrincipal>, "root">;
	readonly caller: Caller;
	readonly heldAt: import("@earendil-works/pi-roam/v1").WorkspaceId;
	readonly keep: () => MachineKeep;
};

/** How long a start at the limit waits for a thread that just ended to be shown as done, and how often it looks. */
const SETTLE_MS = 3_000;
const SETTLE_STEP_MS = 250;

/** Runs `act` as the server for the coordinator's own session, in its workspace; refused for any other caller. */
function asCoordinator<T>(
	acting: Acting,
	act: (own: Own, root: Ctx<PiRoamPrincipal>) => Promise<T>,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<T> {
	return acting.host().root(async (root) => act(await ownAsCoordinator(acting, root), root), ctx);
}

/** The Coordinator's row for its own session, in its workspace; refused for any other caller. */
async function ownAsCoordinator(acting: Acting, root: Ctx<PiRoamPrincipal>): Promise<Own> {
	const own = await ownOf(acting, root);
	await isCoordinator(acting, own, root);
	return own;
}

/** The same, refused also when no new thread may work now. */
async function ownWithRoom(acting: Acting, root: Ctx<PiRoamPrincipal>): Promise<Own> {
	const own = await ownAsCoordinator(acting, root);
	await needRoom(acting, own, undefined, root);
	return own;
}

/** The turns in which work is given: each start and message counts what the last began. */
const givingTo = (coordinator: CoordinatorId) => `give:${coordinator}`;

/** Runs `act` as `asCoordinator` does, in its turn among the Coordinator's starts and messages (`givingTo`). */
function inTurn<T>(
	acting: Acting,
	act: (own: Own, root: Ctx<PiRoamPrincipal>) => Promise<T>,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<T> {
	return acting.turns.in(givingTo(acting.coordinator), () => asCoordinator(acting, act, ctx));
}

function isEntry(repo: RepoChoice): repo is Entry {
	return "machine" in repo;
}
async function savedEntries({ store, coordinator }: Acting, root: Ctx<PiRoamPrincipal>): Promise<Entry[]> {
	const repos = (await store.directories.one.page({ coordinator }, 1, root)).items[0]?.repos ?? [];
	const entries = (await store.library.one.page({ coordinator }, 1, root)).items[0]?.entries;
	return effectiveEntries(repos, entries);
}
async function choices(acting: Acting, own: Own, root: Ctx<PiRoamPrincipal>): Promise<RepoChoice[]> {
	const saved = await savedEntries(acting, root);
	const { location } = await nearestDefaults(own.place, root);
	// Scratch is a live choice, never a path stored in the list. Keep the saved default first.
	if (location?.kind !== "folder") {
		if (saved.length && location === null) return saved;
		const names = new Set(saved.map((repo) => repo.name.toLowerCase()));
		let name = saved.length ? "scratch" : "default";
		for (let i = 2; names.has(name); i++) name = `scratch-${i}`;
		return [...saved, { name, purpose: "Fresh empty scratch folder for this thread; no repo" }];
	}
	if (saved.length) return saved;
	const first = {
		name: "default" as const,
		purpose: "Session defaults",
		...location.location,
	};
	return [first];
}
/** What a thread is started with (see `Brief`). */
type StartArgs = {
	readonly title: string;
	readonly brief: string;
	readonly words?: string;
	readonly model?: ModelChoice;
	readonly worktree?: WorktreeAsk;
	readonly repo?: string;
};

/**
 * Starts a thread (see `CoordinatorKind.start`). Its worktree is made between two turns, so a long checkout holds back
 * no other start or message; there must be room before it and still after.
 */
export function start(acting: Acting, args: StartArgs, ctx: Ctx<PiRoamPrincipal>): Promise<Started> {
	const { turns, coordinator } = acting;
	return acting.host().root(async (root) => {
		const own = await ownAsCoordinator(acting, root);
		const repos = await choices(acting, own, root);
		const repo = args.repo === undefined ? repos[0] : repos.find((r) => r.name === args.repo);
		if (!repo) throw invalid("args", `Unknown repo; choose ${repos.map((r) => r.name).join(", ")}`);
		let target: MadeWorktree["location"] | undefined;
		let location: LocationChoiceInput | undefined;
		let brief = args.brief;
		if (isEntry(repo)) {
			const { machine, folder } = repo;
			checkMachine(
				machine,
				acting.caller,
				await machineAnswer(await root.get(Things, {}), own.session, machine, acting.caller, root),
			);
			if (folder !== undefined) {
				target = await placedLocation(own.place, { machine, folder }, root);
				location = { kind: "folder", location: target };
			} else {
				if (!repo.github) throw invalid("args", "No folder or GitHub repo");
				if (args.worktree)
					throw invalid("args", `Ask the person to clone ${repo.github} before requesting a worktree.`);
				location = { kind: "scratch", machine };
				brief = `GitHub-only repository: ${repo.github}. You are in scratch for issues, pull requests, reviews or research. Ask for a clone before changing or testing code.\n\n${brief}`;
			}
		}
		let made: MadeWorktree | undefined;
		if (args.worktree !== undefined) {
			const own = await turns.in(givingTo(coordinator), () => ownWithRoom(acting, root));
			const ask = args.worktree;
			const request =
				ask.base === undefined && isEntry(repo) && repo.branch
					? { ...ask, base: `refs/heads/${repo.branch}` }
					: ask;
			made = await makeWorktree(acting, own, args.title, request, target, root);
			location = { kind: "folder", location: made.location };
		}
		const placement = target
			? {
					name: repo.name,
					source: target.folder,
					machine: target.machine,
					...(made ? { checkout: made.worktree } : await branchAt(acting, own, target, root)),
				}
			: undefined;
		return turns.in(givingTo(coordinator), () =>
			begin(acting, { ...args, brief }, { target: placement, made, location }, root),
		);
	}, ctx);
}

/** Makes a thread's session, in the worktree `made` for it if there is one, and gives it its brief. */
async function begin(
	acting: Acting,
	args: StartArgs,
	{
		target,
		made,
		location,
	}: { target: Target | undefined; made: MadeWorktree | undefined; location: LocationChoiceInput | undefined },
	root: Ctx<PiRoamPrincipal>,
): Promise<Started> {
	const { store, coordinator } = acting;
	let own: Own;
	let thread: SessionId;
	try {
		own = await ownWithRoom(acting, root);
		thread = await makeThread(own, args, location, root);
	} catch (error) {
		await made?.undo();
		throw error;
	}
	await made?.keep();
	const assigned = target ? { target } : {};
	const row = { ...assigned, started: true, givenAt: epochNow(), line: lineOf(args.brief), touchedAt: BEFORE_ALL };
	await store.setThread({ coordinator, session: thread, ...row }, root);
	try {
		const control = await root.get(SessionControl, { session: thread });
		await stillHere(acting, thread, root);
		const text = briefText(args.brief, args.words, made?.worktree);
		await send(own, control, text, `coordinator:start:${thread}`, false, root);
	} catch (error) {
		await store.setThread({ coordinator, session: thread, givenAt: NO_TIME }, root);
		const why = error instanceof Error ? error.message : String(error);
		throw invalid("args", `coordinator: thread ${thread} was made but did not take its brief (${why}): tell it.`);
	}
	return made === undefined ? { thread } : { thread, worktree: made.worktree };
}

/** Makes a thread's session, in the worktree `made` for it if there is one. */
async function makeThread(
	own: Own,
	{ title, model }: StartArgs,
	location: LocationChoiceInput | undefined,
	root: Ctx<PiRoamPrincipal>,
): Promise<SessionId> {
	const input = {
		// Whatever the defaults say: everyone in the workspace sees what the coordinator starts.
		shared: true,
		...(model === undefined ? {} : { model }),
		...(location === undefined ? {} : { location }),
	};
	const make = { workspace: own.place, name: title, input, by: MAKER };
	return sessionOf((await makeWorkspace(await root.get(Things, {}), SessionWorkspace, make, root)).workspace);
}

/** Gives a thread more (see `CoordinatorKind.tell`); one that doesn't work now begins to, so it needs room. */
export function tell(
	acting: Acting,
	{ thread, message, steer }: { readonly thread: SessionId; readonly message: string; readonly steer?: boolean },
	ctx: Ctx<PiRoamPrincipal>,
): Promise<null> {
	const { store, coordinator } = acting;
	return inTurn(
		acting,
		async (own, root) => {
			await threadAt(own, thread, root);
			await needRoom(acting, own, thread, root);
			const control = await root.get(SessionControl, { session: thread });
			// Again after both waits: neither may have left meanwhile.
			await stillHere(acting, thread, root);
			const row = { resolved: false, givenAt: epochNow(), line: lineOf(message) };
			await store.setThread(
				{ coordinator, session: thread, ...row, ...(await seenFrom(acting, own, thread, root)) },
				root,
			);
			await send(own, control, message, `coordinator:tell:${crypto.randomUUID()}`, steer === true, root);
			return null;
		},
		ctx,
	);
}

/**
 * From when on a thread is followed that gets its first work or mark: what it did before isn't the coordinator's, but
 * should anything after be missed, that is noticed. Nothing for one followed already.
 */
async function seenFrom(known: Known, own: Own, thread: SessionId, root: Ctx<PiRoamPrincipal>) {
	const row = (await rowsOf(known, [thread], root)).get(thread);
	if (row !== undefined && row.touchedAt !== NO_TIME) return {};
	const live = (await sessionsAt(own, root)).find(({ session }) => session === thread);
	return { touchedAt: live?.touchedAt ?? BEFORE_ALL };
}

/** Stops what a thread does now. */
export function stop(acting: Acting, thread: SessionId, ctx: Ctx<PiRoamPrincipal>): Promise<{ stopped: boolean }> {
	return asCoordinator(
		acting,
		async (own, root) => {
			await threadAt(own, thread, root);
			return (await root.get(SessionControl, { session: thread })).stop({}, root);
		},
		ctx,
	);
}

/** A thread's newest answers. */
export function answers(
	acting: Acting,
	{ thread, entries }: { readonly thread: SessionId; readonly entries?: number },
	ctx: Ctx<PiRoamPrincipal>,
) {
	return asCoordinator(
		acting,
		async (own, root) => {
			await threadAt(own, thread, root);
			const control = await root.get(SessionControl, { session: thread });
			const answer = await control.answer(entries === undefined ? {} : { entries }, root);
			await stillHere(acting, thread, root);
			return answer;
		},
		ctx,
	);
}

/** What was said in a thread, or one message of it whole. */
export function read<T>(
	acting: Acting,
	thread: SessionId,
	act: (messages: Reference<typeof ThreadMessages>, root: Ctx<PiRoamPrincipal>) => Promise<T>,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<T> {
	return asCoordinator(
		acting,
		async (own, root) => {
			await threadAt(own, thread, root);
			const words = await act(await root.get(ThreadMessages, { session: thread }), root);
			await stillHere(acting, thread, root);
			return words;
		},
		ctx,
	);
}

/** The threads as they stand, the last active first. */
export function look(acting: Acting, ctx: Ctx<PiRoamPrincipal>) {
	return asCoordinator(
		acting,
		async (own, root) => {
			const { threads, rows, working } = await standing(acting, own, root);
			const targetFor = targetsOf(
				(await acting.store.assignments.all.page({ coordinator: acting.coordinator }, NOTES_MAX, root)).items,
			);
			const looks = threads
				.map(({ session, name, summary, touchedAt }): ThreadLook => {
					const row = rows.get(session);
					return {
						...targetFor(session),
						thread: session,
						name,
						state: working.has(session) ? "working" : row?.asking === true ? "asking" : stateOf(summary),
						line: row?.line ?? "",
						resolved: row?.resolved ?? false,
						startedBy: row?.started === true ? "coordinator" : "person",
						lastActivityAt: touchedAt,
					};
				})
				.sort((a, b) => b.lastActivityAt - a.lastActivityAt);
			return { repos: await choices(acting, own, root), limit: own.limit, working: working.size, threads: looks };
		},
		ctx,
	);
}

/** StartComposer cannot take a preset. Make the empty session as the person, then open its normal composer. */
export function openRepo(acting: Acting, name: string, ctx: Ctx<PiRoamPrincipal>) {
	const { caller, store, coordinator } = acting;
	if (caller.kind !== "person") throw forbidden("Only people open an empty thread");
	return acting.host().root(async (root) => {
		const own = await ownOf(acting, root);
		if (own.place !== acting.heldAt) throw forbidden("Open from the coordinator workspace");
		const repo = (await savedEntries(acting, root)).find((r) => r.name === name);
		if (!repo) throw invalid("args", "Unknown repo");
		const { machine, folder } = repo;
		const things = await root.get(Things, {});
		if (folder === undefined && !repo.github) throw invalid("args", "No folder or GitHub repo");
		const location: LocationChoiceInput =
			folder === undefined ? { kind: "scratch", machine } : { kind: "folder", location: { machine, folder } };
		const target =
			folder === undefined
				? undefined
				: { name, machine, source: folder, ...(await branchAt(acting, own, { machine, folder }, root)) };
		const { workspace } = await makeWorkspace(
			things,
			SessionWorkspace,
			{
				workspace: own.place,
				name: folder === undefined ? (repo.github ?? name) : name,
				by: { kind: "person", person: caller.person },
				input: { nameFromFirstMessage: folder !== undefined, location },
			},
			root,
		);
		const thread = sessionOf(workspace);
		await store.setThread({ coordinator, session: thread, ...(target ? { target } : { github: repo.github }) }, root);
		return { thread };
	}, ctx);
}
export function inspect(acting: Acting, thread: SessionId, ctx: Ctx<PiRoamPrincipal>) {
	return acting.host().root(async (root) => {
		const own = await ownOf(acting, root);
		if (acting.heldAt !== own.place || acting.caller.kind !== "person")
			throw forbidden("Only people inspect worktrees");
		await threadAt(own, thread, root);
		const key = { coordinator: acting.coordinator, session: thread };
		const target = (await acting.store.assignments.one.page(key, 1, root)).items[0]?.target;
		if (!target?.checkout) throw invalid("args", "No checkout");
		const result = await inspectWorktree(acting, own, target, target.checkout, root);
		await threadAt(own, thread, root);
		return result;
	}, ctx);
}
/** A session's run as the agents read it. */
function stateOf(summary: SessionSummary | null): ThreadLook["state"] {
	if (summary === null) return "idle";
	return summary.run === "busy" ? "working" : summary.run;
}

/** A thread's own line; refused for a session that is no thread of this Coordinator. */
export function note(acting: Acting, line: string, ctx: Ctx<PiRoamPrincipal>): Promise<null> {
	const { caller, store, coordinator } = acting;
	return acting.host().root(async (root) => {
		const own = await ownOf(acting, root);
		if (caller.kind !== "agent" || caller.session === own.session)
			throw forbidden("coordinator: a thread notes where it stands");
		await threadAt(own, caller.session, root);
		return store.setThread({ coordinator, session: caller.session, line: lineOf(line) }, root);
	}, ctx);
}

/**
 * Marks a thread resolved, or opens it again: a person's to do, of any thread they see, and among the agents the
 * coordinator's alone (each thread's agents hold the same tick).
 */
export function resolve(
	acting: Acting,
	{ thread, resolved }: { readonly thread: SessionId; readonly resolved: boolean },
	ctx: Ctx<PiRoamPrincipal>,
): Promise<null> {
	const { caller, coordinator, store } = acting;
	return acting.host().root(async (root) => {
		const own = await ownOf(acting, root);
		if (caller.kind === "agent") {
			if (caller.session !== own.session)
				throw forbidden("coordinator: only the workspace's coordinator resolves threads");
			await threadAt(own, thread, root);
		} else if (thread === own.session || (await placed(thread, root))?.parent !== own.place) throw notThread(thread);
		const seen = await seenFrom(acting, own, thread, root);
		return store.setThread({ coordinator, session: thread, resolved, ...seen }, root);
	}, ctx);
}

/**
 * Refuses when giving `thread` (none: a new one) work now would have more threads work than the limit allows, and
 * remembers that it did.
 */
async function needRoom(acting: Acting, own: Own, thread: SessionId | undefined, root: Ctx<PiRoamPrincipal>) {
	const { store, coordinator } = acting;
	// It goes on in its own place: that says nothing of what was refused.
	if (thread !== undefined && (await standing(acting, own, root)).working.has(thread)) return;
	if (await hasRoom(acting, own, root)) {
		// New room is used: the coordinator is at what was refused, or past it.
		await store.toldRoom({ coordinator, refusedAt: own.refusedAt }, root);
		return;
	}
	await store.set({ coordinator, refusedAt: epochNow() }, root);
	throw invalid(
		"args",
		`coordinator: as many threads work here as the workspace allows at once, ${own.limit} (a person changes it in ` +
			"the Coordinator's settings). Keep this in mind and end your turn: a report or a note tells you when there is " +
			"room, then try the same again.",
	);
}

/**
 * Whether one more thread may work. At the limit it waits a moment first: a run's end is known here before its session
 * is shown as idle.
 */
export async function hasRoom(known: Known, own: Own, root: Ctx<PiRoamPrincipal>): Promise<boolean> {
	const until = epochNow() + SETTLE_MS;
	for (;;) {
		if ((await standing(known, own, root)).working.size < own.limit) return true;
		if (epochNow() >= until) return false;
		await sleep(SETTLE_STEP_MS, root);
	}
}

/** Refuses a session that is no thread of the Coordinator: elsewhere, archived, the coordinator's own, or Private. */
async function threadAt(own: Own, thread: SessionId, root: Ctx<PiRoamPrincipal>): Promise<void> {
	const at = await placed(thread, root);
	if (thread === own.session || at === undefined || at.parent !== own.place) throw notThread(thread);
	// Its id was given to the coordinator while it was shared, so this says nothing it didn't know.
	if (at.private)
		throw forbidden(
			`coordinator: someone made thread ${thread} Private: you can't see or message it. Tell people so and ask how to ` +
				"go on; start no other thread on the same work by yourself.",
		);
}

/** Refuses once the coordinator's session or thread `thread` left: asked again when a wait, as for a worker, is over. */
async function stillHere(acting: Acting, thread: SessionId, root: Ctx<PiRoamPrincipal>): Promise<void> {
	const own = await ownOf(acting, root);
	await isCoordinator(acting, own, root);
	await threadAt(own, thread, root);
}

/** Refuses any caller but the coordinator, in its workspace. */
async function isCoordinator({ caller }: Acting, own: Own, root: Ctx<PiRoamPrincipal>): Promise<void> {
	if (caller.kind !== "agent" || caller.session !== own.session || !(await isHome(own, root)))
		throw forbidden("coordinator: only the workspace's coordinator does this");
}

/** The refusal of a session that is no thread. */
function notThread(thread: SessionId) {
	return invalid("args", `coordinator: ${thread} is no thread of this workspace (look lists them)`);
}

/** Sends `text` to a thread, by its `control`, as the coordinator's agent. */
async function send(
	own: Own,
	control: Reference<typeof SessionControl>,
	text: string,
	requestId: string,
	steer: boolean,
	root: Ctx<PiRoamPrincipal>,
): Promise<void> {
	const author = { kind: "agent", session: own.session, name: "Coordinator" } as const;
	await control.send({ text, author, requestId, whenBusy: steer ? "steer" : "followUp" }, root);
}
