// The coordinator's store on the server (`CoordinatorStore`): one row per Coordinator (its place, goal, session and
// limit), one per thread it knows something of beyond the session itself (what the list shows, how far its history was
// taken), and one per report not delivered yet. Taking runs from a history and keeping their reports is one
// transaction, so each run becomes one report. Server code of this plugin only: it checks no caller.

import {
	and,
	arr,
	bool,
	EpochMs,
	eq,
	evolveTable,
	type FacetHost,
	inArray,
	int,
	invalid,
	json,
	method,
	NO_TIME,
	nul,
	obj,
	opt,
	type PiRoamPrincipal,
	queries,
	query,
	SessionId,
	type Static,
	str,
	type Tx,
	uuidv7,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
	CoordinatorId,
	Entries,
	type Entry,
	GitHubName,
	Outcome,
	type Repo,
	Repos,
	Target,
	uniqueEntry,
} from "./contract.ts";
import { Stamp } from "./decision.ts";
import { coordinatorPlugin } from "./plugin.ts";
import { Question } from "./run.ts";
import { Watch } from "./watch.ts";

/** A Coordinator as stored: `session` is `""` until it is made (columns are never optional). */
export const StoredCoordinator = obj({
	coordinator: CoordinatorId,
	place: WorkspaceId,
	goal: str(),
	session: str(),
	/** Set before its session is made: a make that stopped before recording it finds that session again. */
	making: bool(),
	limit: int(),
	/** When a start or a message was refused for want of room, until the coordinator heard of room (`NO_TIME`: none). */
	refusedAt: EpochMs,
});

/** A Coordinator as stored (see `StoredCoordinator`). */
export type StoredCoordinator = Static<typeof StoredCoordinator>;

/** The last run seen of a thread none of whose runs were. */
export const UNKNOWN = -1;

/** A thread as most readers need it, small however much people said there (see `StoredThread`). */
const NOTED = {
	coordinator: CoordinatorId,
	session: SessionId,
	line: str(),
	resolved: bool(),
	started: bool(),
	givenAt: EpochMs,
	asking: bool(),
	taken: int(),
	touchedAt: EpochMs,
	here: bool(),
};
const NotedThread = obj(NOTED);

/** A thread as most readers need it (see `StoredThread`). */
export type NotedThread = Static<typeof NotedThread>;

/**
 * A thread as stored, of the Coordinator `coordinator`. What the list shows: `line`, `resolved`, `asking` (it waits for
 * a person's answer) and `here` (its session is right below the workspace, live). What the server needs: `started`
 * (the coordinator did), `givenAt` (work given that didn't begin yet, `NO_TIME`: none), `taken` (the last run seen,
 * `UNKNOWN`: none), `touchedAt` (up to when it was seen, on its worker's clock, `NO_TIME`: not yet), `said` (what people
 * said since its last report, as lines) and `questions` (those whose end wasn't seen).
 */
const StoredThread = obj({ ...NOTED, said: str(), questions: arr(Question) });

/** A thread as stored (see `StoredThread`). */
export type StoredThread = Static<typeof StoredThread>;

/**
 * A report not delivered yet: the run it is of by its last entry (of something missed: a number of its own), how that
 * ended, its answer and what people said until then; `at` when that happened.
 */
const StoredReport = obj({
	coordinator: CoordinatorId,
	session: SessionId,
	run: int(),
	at: EpochMs,
	outcome: Outcome,
	text: str(),
	said: str(),
});

/** A report not delivered yet (see `StoredReport`). */
export type StoredReport = Static<typeof StoredReport>;

/** What a thread's row may change to. */
const THREAD_CHANGES = {
	line: opt(str()),
	resolved: opt(bool()),
	started: opt(bool()),
	givenAt: opt(EpochMs),
	asking: opt(bool()),
	said: opt(str()),
	taken: opt(int()),
	touchedAt: opt(EpochMs),
	here: opt(bool()),
	questions: opt(arr(Question)),
};

const One = obj({ coordinator: CoordinatorId });
const OfThread = { coordinator: CoordinatorId, session: SessionId };

export const NOTES_MAX = 5_000;
export function targetsOf(rows: readonly { session: SessionId; target: Target }[]) {
	const byId = new Map(rows.map((row) => [row.session, row.target]));
	return (session: SessionId) => {
		const target = byId.get(session);
		return target ? { target } : {};
	};
}
const Assignment = obj({ ...OfThread, target: Target });
const Assignments = coordinatorPlugin.table("assignments", {
	version: 1,
	columns: { ...OfThread, target: json(Target, { version: 1 }) },
	key: ["coordinator", "session"],
	indexes: { by_session: ["session"] },
});
// Only manual online starts need the association in their prompt: no generated first message.
const Online = coordinatorPlugin.table("online", {
	version: 1,
	columns: { ...OfThread, github: str() },
	key: ["coordinator", "session"],
	indexes: { by_session: ["session"] },
});
const Directory = obj({ coordinator: CoordinatorId, repos: Repos });
const Directories = coordinatorPlugin.table("directories", {
	version: 1,
	columns: { coordinator: CoordinatorId, repos: json(Repos, { version: 1 }) },
	key: ["coordinator"],
});
// Keep a declined suggestion across removal and re-adding without changing the saved entry schema.
const KeptBranch = coordinatorPlugin.table("kept-branch", {
	version: 1,
	columns: { coordinator: CoordinatorId, choice: str() },
	key: ["coordinator", "choice"],
});
const Choice = obj({ coordinator: CoordinatorId, choice: str() });
const Library = coordinatorPlugin.table("library", {
	version: 1,
	columns: { coordinator: CoordinatorId, entries: json(Entries, { version: 1 }) },
	key: ["coordinator"],
});
function localRepos(entries: readonly Entry[]): Repo[] {
	return entries.flatMap(({ name, purpose, machine, folder }) =>
		folder === undefined ? [] : [{ name, purpose, machine, folder }],
	);
}
function sameEntries(current: readonly Entry[], expected: readonly Entry[]) {
	return (
		current.length === expected.length &&
		current.every((entry, i) => {
			const prior = expected[i];
			return (
				prior &&
				entry.name === prior.name &&
				entry.purpose === prior.purpose &&
				entry.machine === prior.machine &&
				entry.folder === prior.folder &&
				entry.github === prior.github &&
				entry.branch === prior.branch &&
				entry.main === prior.main
			);
		})
	);
}
/** An older server may have edited directories without knowing about the library. */
export function effectiveEntries(repos: readonly Repo[], entries: readonly Entry[] | undefined): Entry[] {
	if (!entries) return [...repos];
	if (sameEntries(localRepos(entries), repos)) return [...entries];
	// Older versions edit the local projection only. Never transfer a branch across checkouts.
	const result: Entry[] = repos.map((repo) => {
		const same = entries.filter((item) => item.folder === repo.folder && item.machine === repo.machine);
		const old = same.find((item) => item.name === repo.name) ?? (same.length === 1 ? same[0] : undefined);
		return { ...old, ...repo };
	});
	entries.forEach((entry, index) => {
		if (!entry.folder) result.splice(index, 0, uniqueEntry(result, entry));
	});
	return result;
}

// Global serial: simultaneous threads cannot reserve the same number. Keep only the retry identity and stamp.
const Counter = coordinatorPlugin.table("question-counter", {
	version: 1,
	columns: { id: int(), last: int() },
	key: ["id"],
});
const Numbers = coordinatorPlugin.table("question-numbers", {
	version: 1,
	columns: { session: SessionId, call: str(), number: int(), key: str() },
	key: ["session", "call"],
	indexes: { by_number: ["session", "number"] },
});
const Watches = coordinatorPlugin.table("watches", {
	version: 1,
	columns: { ...OfThread, state: json(Watch, { version: 1 }) },
	key: ["coordinator", "session"],
	indexes: { by_session: ["session"] },
});
const Observation = obj({ ...OfThread, state: Watch });
export const CoordinatorStore = coordinatorPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		watches: queries(Observation, { all: One, one: obj(OfThread) }),
		watch: method(Observation, nul()),
		allocate: method(obj({ session: SessionId, call: str() }), Stamp),
		numbers: queries(Stamp, { one: obj({ session: SessionId, number: int() }) }),
		online: queries(obj({ ...OfThread, github: GitHubName }), { one: obj(OfThread) }),
		assignments: queries(Assignment, { all: One, one: obj(OfThread) }),
		directories: queries(Directory, { one: One }),
		kept: queries(Choice, { one: Choice }),
		keep: method(Choice, nul()),
		library: queries(obj({ coordinator: CoordinatorId, entries: Entries }), { one: One }),
		saveEntries: method(obj({ coordinator: CoordinatorId, entries: Entries, expected: Entries }), nul()),
		setRepos: method(obj({ coordinator: CoordinatorId, repos: Repos, expected: opt(Repos) }), nul()),
		coordinators: queries(StoredCoordinator, { one: One, ofSession: obj({ session: str() }), all: obj({}) }),
		/** `here`: a Coordinator's live ones, the newest first; `of`: those of the sessions named. */
		threads: queries(NotedThread, { here: One, of: obj({ coordinator: CoordinatorId, sessions: arr(SessionId) }) }),
		/** One thread with what people said there. */
		whole: queries(StoredThread, { one: obj(OfThread) }),
		/** A Coordinator's undelivered reports, in the order things happened. */
		reports: queries(StoredReport, { ofCoordinator: One }),
		put: method(obj({ coordinator: CoordinatorId, place: WorkspaceId, goal: str(), limit: int() }), nul()),
		/** Changes the fields given of a Coordinator. */
		set: method(
			obj({
				coordinator: CoordinatorId,
				goal: opt(str()),
				limit: opt(int()),
				session: opt(str()),
				making: opt(bool()),
				refusedAt: opt(EpochMs),
			}),
			nul(),
		),
		/** The coordinator heard of room for what was refused at `refusedAt`; one refused since stays. */
		toldRoom: method(obj({ coordinator: CoordinatorId, refusedAt: EpochMs }), nul()),
		/** Changes the fields given of a thread's row, made at its first change. */
		setThread: method(obj({ ...OfThread, github: opt(GitHubName), target: opt(Target), ...THREAD_CHANGES }), nul()),
		/** Records what was seen of a thread: its row's changes and the reports of it, together. */
		record: method(
			obj({
				...OfThread,
				...THREAD_CHANGES,
				state: opt(Watch),
				reports: arr(obj({ run: int(), at: EpochMs, outcome: Outcome, text: str(), said: str() })),
			}),
			nul(),
		),
		/** A report reached the coordinator. */
		delivered: method(obj({ ...OfThread, run: int() }), nul()),
		/** Drops what is kept of a session removed for good, as a thread and as a coordinator's own. */
		forget: method(obj({ session: SessionId }), nul()),
		clear: method(One, nul()),
	},
});

/**
 * One row per coordinated workspace, keyed by its Coordinator; by its session, for a session removed for good. The
 * tables' names are not the queries': `coordinators` and `threads` were an unpublished version's, and a store may still
 * hold them. A version once stored somewhere is never edited: a change is the next version, a step of its own.
 */
export const CoordinatorsV1 = coordinatorPlugin.table("workspaces", {
	version: 1,
	columns: {
		coordinator: CoordinatorId,
		place: WorkspaceId,
		goal: str(),
		session: str(),
		making: bool(),
		limit: int(),
	},
	key: ["coordinator"],
	indexes: { by_session: ["session"] },
});

/** Version 2: when something was refused for want of room. */
const Coordinators = evolveTable(CoordinatorsV1, (table) => table.add("refusedAt", int<EpochMs>({ default: NO_TIME })));

/** One row per thread; the key finds a Coordinator's, `by_session` a session's wherever it was a thread. */
export const ThreadsV1 = coordinatorPlugin.table("notes", {
	version: 1,
	columns: {
		coordinator: CoordinatorId,
		session: SessionId,
		line: str(),
		resolved: bool(),
		started: bool(),
		givenAt: EpochMs,
		asking: bool(),
		said: str(),
	},
	key: ["coordinator", "session"],
	indexes: { by_session: ["session"], by_given: ["givenAt"] },
});

/**
 * Version 2: what was seen of it last (nothing yet, for the rows there are), whether its session is here, its open
 * questions; the live ones by an index, so those archived long ago never crowd them out.
 */
const Threads = evolveTable(ThreadsV1, (table) =>
	table
		.add("taken", int({ default: UNKNOWN }))
		.add("touchedAt", int<EpochMs>({ default: NO_TIME }))
		.add("here", bool({ default: true }))
		.add("questions", opt(json(arr(Question), { version: 1 })))
		.dropIndex("by_given")
		.index("by_here", ["coordinator", "here", "session"]),
);

/** One row per report not delivered yet. */
const ReportsV1 = coordinatorPlugin.table("reports", {
	version: 1,
	columns: { coordinator: CoordinatorId, session: SessionId, run: int(), outcome: str(), text: str(), said: str() },
	key: ["coordinator", "session", "run"],
	indexes: { by_session: ["session"] },
});

/** Version 2: when what it tells happened, the order they go in. */
const Reports = evolveTable(ReportsV1, (table) =>
	table.add("at", int<EpochMs>({ default: NO_TIME })).index("by_at", ["coordinator", "at", "session", "run"]),
);

type CoordinatorRow = Readonly<StoredCoordinator>;

/** Serves `CoordinatorStore` on `host`. */
export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(CoordinatorStore, (_params, self) => {
		const counter = self.table(Counter),
			numbers = self.table(Numbers);
		const coordinators = self.table(Coordinators);
		const threads = self.table(Threads);
		const online = self.table(Online);
		const watches = self.table(Watches);
		const assignments = self.table(Assignments);
		const directories = self.table(Directories);
		const kept = self.table(KeptBranch);
		const library = self.table(Library);
		const reports = self.table(Reports);
		/** The thread's row for a change, a new one where there is none; refused once its Coordinator is gone. */
		const threadRow = async (tx: Tx, { coordinator, session }: Of) => {
			if ((await tx.get(coordinators, { coordinator })) === undefined)
				throw invalid("args", `coordinator: no coordinator ${coordinator}`);
			return (await tx.get(threads, { coordinator, session })) ?? { coordinator, session, ...NEW_THREAD };
		};
		return {
			allocate: (args, ctx) =>
				self.tx(async (tx) => {
					const known = await tx.get(numbers, args);
					if (known) return { number: known.number, key: known.key };
					const number = ((await tx.get(counter, { id: 1 }))?.last ?? 0) + 1;
					const key = uuidv7();
					tx.put(counter, { id: 1, last: number });
					tx.put(numbers, { ...args, number, key });
					return { number, key };
				}, ctx),
			numbers: self.queries(
				numbers,
				{ map: ({ number, key }) => ({ number, key }), reads: ["number", "key"] },
				{
					one: ({ session, number }: { session: SessionId; number: number }) =>
						query(Numbers).where((row) => and(eq(row.session, session), eq(row.number, number))),
				},
			),
			online: self.queries(
				online,
				{ map: (row) => row, reads: ["coordinator", "session", "github"] },
				{
					one: ({ coordinator, session }: Of) =>
						query(Online).where((row) => and(eq(row.coordinator, coordinator), eq(row.session, session))),
				},
			),
			watch: (row, ctx) =>
				self.tx(async (tx) => {
					tx.put(watches, row);
					return null;
				}, ctx),
			watches: self.queries(
				watches,
				{ map: (row) => row, reads: ["coordinator", "session", "state"] },
				{
					all: ({ coordinator }: { coordinator: CoordinatorId }) =>
						query(Watches)
							.where((row) => eq(row.coordinator, coordinator))
							.orderBy((row) => row.session, "desc"),
					one: ({ coordinator, session }: Of) =>
						query(Watches).where((row) => and(eq(row.coordinator, coordinator), eq(row.session, session))),
				},
			),
			assignments: self.queries(
				assignments,
				{ map: (row) => row, reads: ["coordinator", "session", "target"] },
				{
					all: ({ coordinator }: { coordinator: CoordinatorId }) =>
						query(Assignments)
							.where((row) => eq(row.coordinator, coordinator))
							.orderBy((row) => row.session, "desc"),
					one: ({ coordinator, session }: Of) =>
						query(Assignments).where((row) => and(eq(row.coordinator, coordinator), eq(row.session, session))),
				},
			),
			directories: self.queries(
				directories,
				{ map: (row) => row, reads: ["coordinator", "repos"] },
				{
					one: ({ coordinator }: { coordinator: CoordinatorId }) =>
						query(Directories).where((row) => eq(row.coordinator, coordinator)),
				},
			),
			kept: self.queries(
				kept,
				{ map: (row) => row, reads: ["coordinator", "choice"] },
				{
					one: ({ coordinator, choice }: { coordinator: CoordinatorId; choice: string }) =>
						query(KeptBranch).where((row) => and(eq(row.coordinator, coordinator), eq(row.choice, choice))),
				},
			),
			keep: (key, ctx) =>
				self.tx(async (tx) => {
					tx.put(kept, key);
					return null;
				}, ctx),
			library: self.queries(
				library,
				{ map: (row) => row, reads: ["coordinator", "entries"] },
				{
					one: ({ coordinator }: { coordinator: CoordinatorId }) =>
						query(Library).where((row) => eq(row.coordinator, coordinator)),
				},
			),
			saveEntries: ({ coordinator, entries, expected }, ctx) =>
				self.tx(async (tx) => {
					const repos = (await tx.get(directories, { coordinator }))?.repos ?? [];
					const saved = (await tx.get(library, { coordinator }))?.entries;
					if (!sameEntries(effectiveEntries(repos, saved), expected))
						throw invalid("args", "Repositories changed. Reopen Settings to see the saved list.");
					tx.put(library, { coordinator, entries });
					tx.put(directories, { coordinator, repos: localRepos(entries) });
					return null;
				}, ctx),
			setRepos: ({ coordinator, repos, expected }, ctx) =>
				self.tx(async (tx) => {
					if (expected && !sameEntries((await tx.get(directories, { coordinator }))?.repos ?? [], expected))
						throw invalid("args", "Repositories changed. Reopen Settings to see the saved list.");
					const saved = (await tx.get(library, { coordinator }))?.entries;
					if (saved) tx.put(library, { coordinator, entries: effectiveEntries(repos, saved) });
					tx.put(directories, { coordinator, repos });
					return null;
				}, ctx),
			coordinators: self.queries(
				coordinators,
				{
					map: (row): CoordinatorRow => row,
					reads: ["coordinator", "place", "goal", "session", "making", "limit", "refusedAt"],
				},
				{
					// The key.
					one: ({ coordinator }: { coordinator: CoordinatorId }) =>
						query(Coordinators).where((row) => eq(row.coordinator, coordinator)),
					// Index `by_session`.
					ofSession: ({ session }: { session: string }) =>
						query(Coordinators).where((row) => eq(row.session, session)),
					// The key.
					all: (_args: Record<never, never>) => query(Coordinators).orderBy((row) => row.coordinator),
				},
			),
			threads: self.queries(
				threads,
				{ map: (row) => row, reads: NOTED_COLUMNS },
				{
					// Index `by_here`; sessions' ids sort by when they were made.
					here: ({ coordinator }: { coordinator: CoordinatorId }) =>
						query(Threads)
							.where((row) => and(eq(row.coordinator, coordinator), eq(row.here, true)))
							.orderBy((row) => row.session, "desc"),
					// The key.
					of: ({ coordinator, sessions }: { coordinator: CoordinatorId; sessions: SessionId[] }) =>
						query(Threads)
							.where((row) => and(eq(row.coordinator, coordinator), inArray(row.session, sessions)))
							.orderBy((row) => row.session),
				},
			),
			whole: self.queries(
				threads,
				{
					map: (row) => ({ ...row, questions: row.questions ?? [] }),
					reads: [...NOTED_COLUMNS, "said", "questions"],
				},
				{
					// The key.
					one: ({ coordinator, session }: Of) =>
						query(Threads).where((row) => and(eq(row.coordinator, coordinator), eq(row.session, session))),
				},
			),
			reports: self.queries(
				reports,
				// Cast: written by `record` alone, whose schema checked it.
				{ map: (row) => ({ ...row, outcome: row.outcome as Outcome }), reads: REPORT_COLUMNS },
				{
					// Index `by_at`.
					ofCoordinator: ({ coordinator }: { coordinator: CoordinatorId }) =>
						query(Reports)
							.where((row) => eq(row.coordinator, coordinator))
							.orderBy((row) => row.at)
							.orderBy((row) => row.session)
							.orderBy((row) => row.run),
				},
			),
			put: ({ coordinator, place, goal, limit }, ctx) =>
				self.tx(async (tx) => {
					tx.put(coordinators, {
						coordinator,
						place,
						goal,
						session: "",
						making: false,
						limit,
						refusedAt: NO_TIME,
					});
					return null;
				}, ctx),
			set: ({ coordinator, ...changes }, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(coordinators, { coordinator })) === undefined)
						throw invalid("args", `coordinator: no coordinator ${coordinator}`);
					tx.update(coordinators, { coordinator }, changes);
					return null;
				}, ctx),
			toldRoom: ({ coordinator, refusedAt }, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(coordinators, { coordinator }))?.refusedAt === refusedAt)
						tx.update(coordinators, { coordinator }, { refusedAt: NO_TIME });
					return null;
				}, ctx),
			setThread: ({ coordinator, session, github, target, ...changes }, ctx) =>
				self.tx(async (tx) => {
					if (github) tx.put(online, { coordinator, session, github });
					if (target) tx.put(assignments, { coordinator, session, target });
					tx.put(threads, { ...(await threadRow(tx, { coordinator, session })), ...changes });
					return null;
				}, ctx),
			record: ({ coordinator, session, reports: made, state, ...changes }, ctx) =>
				self.tx(async (tx) => {
					tx.put(threads, { ...(await threadRow(tx, { coordinator, session })), ...changes });
					if (state) tx.put(watches, { coordinator, session, state });
					for (const report of made) tx.put(reports, { coordinator, session, ...report });
					return null;
				}, ctx),
			delivered: (key, ctx) =>
				self.tx(async (tx) => {
					tx.delete(reports, key);
					return null;
				}, ctx),
			forget: ({ session }, ctx) =>
				self.tx(async (tx) => {
					// Each by its index `by_session`.
					tx.updateWhere(coordinators, (row) => eq(row.session, session), { session: "" });
					tx.deleteWhere(assignments, (row) => eq(row.session, session));
					tx.deleteWhere(watches, (row) => eq(row.session, session));
					tx.deleteWhere(online, (row) => eq(row.session, session));
					tx.deleteWhere(numbers, (row) => eq(row.session, session));
					tx.deleteWhere(threads, (row) => eq(row.session, session));
					tx.deleteWhere(reports, (row) => eq(row.session, session));
					return null;
				}, ctx),
			clear: ({ coordinator }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(reports, (row) => eq(row.coordinator, coordinator));
					tx.deleteWhere(threads, (row) => eq(row.coordinator, coordinator));
					tx.deleteWhere(assignments, (row) => eq(row.coordinator, coordinator));
					tx.deleteWhere(watches, (row) => eq(row.coordinator, coordinator));
					tx.deleteWhere(online, (row) => eq(row.coordinator, coordinator));
					tx.deleteWhere(kept, (row) => eq(row.coordinator, coordinator));
					tx.delete(library, { coordinator });
					tx.delete(directories, { coordinator });
					tx.delete(coordinators, { coordinator });
					return null;
				}, ctx),
		};
	});
}

type Of = { readonly coordinator: CoordinatorId; readonly session: SessionId };

/** A new thread's row. */
const NEW_THREAD = {
	line: "",
	resolved: false,
	started: false,
	givenAt: NO_TIME,
	asking: false,
	taken: UNKNOWN,
	touchedAt: NO_TIME,
	here: true,
	said: "",
	questions: [] as Question[],
};

const NOTED_COLUMNS = [
	"coordinator",
	"session",
	"line",
	"resolved",
	"started",
	"givenAt",
	"asking",
	"taken",
	"touchedAt",
	"here",
] as const;

const REPORT_COLUMNS = ["coordinator", "session", "run", "at", "outcome", "text", "said"] as const;
