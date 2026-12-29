// The coordinator's names, as data every facet imports: the app, the coordinated workspace (opening with the app and
// made with a Coordinator), the Coordinator thing (its goal, its session, how many threads may work at once and what it
// keeps of each thread) and what the page shows of what they made. A thread is an ordinary session right below the workspace, whoever made it: what people may do with it,
// who sees it and where it works are the session's own.

import {
	admin,
	arr,
	bool,
	defineSummary,
	EpochMs,
	editor,
	FolderPath,
	type IdOf,
	int,
	type KindName,
	listOf,
	lit,
	method,
	nul,
	obj,
	oneOf,
	opt,
	participant,
	SessionId,
	type Static,
	str,
	type ThingId,
	union,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { BoardKind } from "@earendil-works/pi-roam/v1/canvas";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { ModelChoice, toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { WidgetKind } from "@earendil-works/pi-roam/v1/html-widgets";
import { DocumentKind } from "@earendil-works/pi-roam/v1/markdown-documents";
import { ControlAnswer, LocationChoiceInput } from "@earendil-works/pi-roam/v1/sessions";
import { Invocation, Stamp } from "./decision.ts";
import { messages } from "./messages.ts";
import { coordinatorPlugin } from "./plugin.ts";
import { Run, RunOutcome } from "./run.ts";

/** The app: the coordinator's conversation beside the workspace's threads. */
export const CoordinatorApp = coordinatorPlugin.app("app");

/** The longest goal: a paragraph or a page, not a document. */
export const GOAL_MAX = 8_000;

/** The longest line a thread shows of where it stands. */
export const LINE_MAX = 200;

/** The most threads that may be allowed to work at once. */
export const LIMIT_MAX = 20;

/** How many threads work at once in a new workspace. */
export const FIRST_LIMIT = 4;

/** The longest text handed to a thread or back to the coordinator. */
export const TEXT_MAX = 100_000;

/** What the work is for, as its people wrote it. */
export const Goal = str({ max: GOAL_MAX });

/** A thread's line, as its agent gives it. */
export const Line = str({ max: LINE_MAX });

const Text = str({ min: 1, max: TEXT_MAX });

/** A worktree made for a thread: its top folder, its own new branch and what that started from, as it was asked. */
export const Worktree = obj({ folder: FolderPath, branch: str(), base: str() });

/** A worktree made for a thread (see `Worktree`). */
export type Worktree = Static<typeof Worktree>;

/** A snapshot of the folder and branch selected at thread creation. */
export const Target = obj({
	name: str(),
	machine: MachineId,
	source: FolderPath,
	branch: opt(str()),
	checkout: opt(Worktree),
});
export type Target = Static<typeof Target>;
export const ThreadNote = obj({
	pressure: opt(int()),
	target: opt(Target),
	session: SessionId,
	line: str(),
	resolved: bool(),
	asking: bool(),
});

/** What the Coordinator keeps of a thread (see `ThreadNote`). */
export type ThreadNote = Static<typeof ThreadNote>;

/** A thread as the coordinator's agent sees it. */
export const ThreadLook = obj({
	target: opt(Target),
	thread: SessionId,
	name: str(),
	state: oneOf("working", "asking", "idle", "failed", "stopped"),
	line: str(),
	resolved: bool(),
	startedBy: oneOf("coordinator", "person"),
	lastActivityAt: EpochMs,
});

/** A thread as the coordinator's agent sees it (see `ThreadLook`). */
export type ThreadLook = Static<typeof ThreadLook>;

export const REPO_NAME_MAX = 64;
export const PURPOSE_MAX = 200;
export const RepoName = str({ min: 1, max: REPO_NAME_MAX, pattern: "^[^\\r\\n]+$" });
export const Repo = obj({
	name: RepoName,
	purpose: str({ max: PURPOSE_MAX, pattern: "^[^\\r\\n]*$" }),
	machine: MachineId,
	folder: FolderPath,
});
export type Repo = Static<typeof Repo>;
export const Repos = arr(Repo);
// A saved entry may be GitHub-only. Keep Repo and Repos (the old directories table) unchanged.
export const GitHubName = str({ max: 141, pattern: "^[A-Za-z0-9][A-Za-z0-9-]*/[A-Za-z0-9._-]+$" });
export const Entry = obj({
	name: RepoName,
	purpose: str({ max: PURPOSE_MAX, pattern: "^[^\\r\\n]*$" }),
	machine: MachineId,
	folder: opt(FolderPath),
	github: opt(GitHubName),
	branch: opt(str({ min: 1, max: 255 })),
	main: opt(str({ min: 1, max: 255 })),
});
export type Entry = Static<typeof Entry>;
export const Entries = arr(Entry);
export function uniqueEntry(rows: readonly Entry[], entry: Entry) {
	const taken = (name: string) => rows.some((row) => row.name.toLowerCase() === name.toLowerCase());
	const base = entry.github && taken(entry.name) ? entry.github : entry.name;
	let name = base.slice(0, REPO_NAME_MAX).trimEnd();
	for (let n = 2; taken(name); n++) {
		const suffix = `-${n}`;
		name = base.slice(0, REPO_NAME_MAX - suffix.length).trimEnd() + suffix;
	}
	return { ...entry, name };
}

export const Checkout = obj({
	folder: FolderPath,
	branch: opt(str()),
	github: opt(GitHubName),
	main: opt(str()),
	group: FolderPath,
	timestamp: opt(int()),
	ahead: opt(int()),
	newer: opt(str()),
});
export type Checkout = Static<typeof Checkout>;
export const RemoteRepo = obj({ github: GitHubName, description: str(), main: str() });
export type RemoteRepo = Static<typeof RemoteRepo>;
export const Catalog = obj({
	machine: MachineId,
	parent: FolderPath,
	local: arr(Checkout),
	remote: arr(RemoteRepo),
	status: oneOf("ok", "missing", "signedOut", "failed"),
});
export type Catalog = Static<typeof Catalog>;
const RepoChoice = union([Entry, obj({ name: RepoName, purpose: str() })]);
export type RepoChoice = Static<typeof RepoChoice>;
export const Threads = obj({
	repos: arr(RepoChoice),
	limit: int(),
	working: int(),
	threads: arr(ThreadLook),
});

/** Where to read what was said in a thread on from: after an entry, or from the start. */
export const MessagesFrom = { after: opt(int({ min: 0 })) };

/** What was said in a thread, the oldest first, `cut` where only a message's start fits; `more`: read on after the last. */
export const ThreadWords = obj({
	messages: arr(obj({ entry: int(), by: str(), text: str(), cut: bool() })),
	more: bool(),
});

/** What was said in a thread (see `ThreadWords`). */
export type ThreadWords = Static<typeof ThreadWords>;

/** One message by its entry, from a character on. */
export const TextFrom = { entry: int({ min: 1 }), from: opt(int({ min: 0 })) };

/** A part of a message, and how many characters follow it. */
export const EntryText = obj({ text: str(), more: int() });

/** A worktree asked for a new thread: its name (the thread's when left out) and what its branch starts from (`HEAD`). */
export const WorktreeAsk = obj({ name: opt(str({ min: 1, max: 200 })), base: opt(str({ min: 1, max: 200 })) });

/** A worktree asked for a new thread (see `WorktreeAsk`). */
export type WorktreeAsk = Static<typeof WorktreeAsk>;

/**
 * What a new thread is started with: its name, what to do, the person's own words, when asked for its model, and
 * `worktree` for one that works in a git worktree of its own.
 */
export const Brief = {
	title: str({ min: 1, max: 200 }),
	brief: Text,
	words: opt(str({ max: TEXT_MAX })),
	model: opt(ModelChoice),
	repo: opt(RepoName),
	worktree: opt(WorktreeAsk),
};

/** A thread just started, and the worktree made for it. */
export const Started = obj({ thread: SessionId, worktree: opt(Worktree) });

/** A thread just started (see `Started`). */
export type Started = Static<typeof Started>;

/** Local is relative to HEAD; difference is relative to the main revision. */
const Change = oneOf("added", "modified", "deleted");
export const KnowledgeFile = obj({ path: str(), title: opt(str()), local: opt(Change), difference: opt(Change) });
export type KnowledgeFile = Static<typeof KnowledgeFile>;
export const Knowledge = obj({
	branch: str(),
	base: str(),
	files: arr(KnowledgeFile),
	text: opt(str()),
	patch: opt(str()),
	localPatch: opt(str()),
});
export type Knowledge = Static<typeof Knowledge>;

/** What a report is of: a run and how it ended, or (`missed`) something that happened unseen. */
export const Outcome = union([RunOutcome, lit("missed")]);

/** What a report is of (see `Outcome`). */
export type Outcome = Static<typeof Outcome>;

/**
 * A Coordinator: one per coordinated workspace, made with it and fixed there; the sessions right below the workspace
 * are its threads. `goal` what the work is for, `session` the coordinator's own session (`null` until it is made),
 * `limit` how many threads may work at once (kept by the server, not a request to the agent), `threads` its notes on
 * those the caller sees. A person who only has one of its threads reads `null` and nothing of all this: the thread is
 * theirs, the workspace isn't.
 *
 * Who may do what follows the roles at the place: a Viewer reads, a Participant marks threads resolved (and, by the
 * sessions' own rules, writes to the coordinator and the threads and answers their questions), an Editor configures.
 * Coordinate and Report are the agents': the server lets only the coordinator's own session coordinate and lets a
 * session report only for itself.
 */
export const CoordinatorKind = coordinatorPlugin.thing("coordinator", {
	version: 3,
	override: true,
	state: {
		online: union([GitHubName, nul()]),
		repos: Repos,
		entries: Entries,
		goal: union([Goal, nul()]),
		session: union([SessionId, nul()]),
		limit: union([int({ min: 1, max: LIMIT_MAX }), nul()]),
		threads: listOf(ThreadNote),
	},
	methods: {
		knowledge: method(
			obj({
				repo: opt(RepoName),
				thread: opt(SessionId),
				titles: opt(bool()),
				path: opt(str({ min: 1, max: 4096 })),
			}),
			Knowledge,
		),
		catalog: method(obj({}), Catalog),
		keepBranch: method(
			obj({
				folder: FolderPath,
				machine: MachineId,
				base: str({ min: 1, max: 255 }),
				branch: str({ min: 1, max: 255 }),
			}),
			nul(),
		),
		checkouts: method(obj({ machine: MachineId, folder: FolderPath }), arr(Checkout)),
		cloneRepo: method(obj({ github: GitHubName, parent: FolderPath }), Checkout),
		saveEntries: method(obj({ entries: Entries, expected: Entries }), nul()),
		setRepos: method(obj({ repos: Repos, expected: opt(Repos) }), nul()),
		setGoal: method(obj({ goal: Goal }), nul()),
		setLimit: method(obj({ limit: int({ min: 1, max: LIMIT_MAX }) }), nul()),
		/** Creates a session as the person in the named repo. */
		openRepo: method(obj({ repo: RepoName }), obj({ thread: SessionId })),
		inspect: method(obj({ thread: SessionId }), obj({ dirty: bool(), unmerged: bool() })),
		setResolved: method(obj({ thread: SessionId, resolved: bool() }), nul()),
		/** Starts a thread: a new session in the workspace with `brief` as its first input, `words` the person's own. */
		start: method(obj(Brief), Started),
		/** Gives a thread more to do or to know; `steer`: into the run under way. */
		tell: method(obj({ thread: SessionId, message: Text, steer: opt(bool()) }), nul()),
		/** Stops what a thread does now. */
		stop: method(obj({ thread: SessionId }), obj({ stopped: bool() })),
		/** The threads as they stand. */
		look: method(obj({}), Threads),
		/** A thread's newest answers. */
		answers: method(obj({ thread: SessionId, entries: opt(int({ min: 1, max: 100 })) }), ControlAnswer),
		/** What was said in a thread after an entry, by whom. */
		messages: method(obj({ thread: SessionId, ...MessagesFrom }), ThreadWords),
		/** One message in a thread whole. */
		message: method(obj({ thread: SessionId, ...TextFrom }), EntryText),
		/** The calling thread's own line. */
		number: method(Invocation, Stamp),
		decision: method(obj({ request: str({ min: 36, max: 36 }) }), str()),
		note: method(obj({ line: Line }), nul()),
		/** A run of the calling session ended. */
		ended: method(Run, nul()),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: ["goal", "session", "limit", "threads", "repos", "entries", "online"],
			atLeast: viewer,
		},
		mark: {
			label: messages.message("tickMark"),
			gives: ["read", "setResolved", "inspect"],
			atLeast: participant,
		},
		coordinate: {
			label: messages.message("tickCoordinate"),
			for: "agents",
			gives: ["mark", "start", "tell", "stop", "look", "answers", "messages", "message"],
			atLeast: participant,
		},
		report: {
			label: messages.message("tickReport"),
			for: "agents",
			gives: ["read", "number", "decision", "note", "ended"],
			atLeast: participant,
		},
		configure: {
			label: messages.message("tickConfigure"),
			gives: [
				"mark",
				"setGoal",
				"setLimit",
				"setRepos",
				"openRepo",
				"knowledge",
				"catalog",
				"checkouts",
				"keepBranch",
				"cloneRepo",
				"saveEntries",
			],
			atLeast: { people: editor, agents: admin },
		},
	},
	input: obj({ goal: opt(Goal) }),
});

/** A Coordinator's id. */
export type CoordinatorId = IdOf<typeof CoordinatorKind>;

/** A Coordinator's id as a schema. */
export const CoordinatorId = str<CoordinatorId>();

/**
 * What lists show of a coordinated workspace beside its name: its coordinator's own session (`""` until it is made),
 * which is no thread. Its row's `touchedAt` is when something was last said or done in it.
 */
export const CoordinatedSummary = defineSummary({ version: 1, schema: obj({ session: str() }), fields: [] });

/**
 * A coordinated workspace: opens with the app, wherever it is made or moved; made with its Coordinator, its session
 * defaults (where its sessions work: `location`, the nearest defaults' when left out) and, right after, its
 * coordinator's session. The threads are the other sessions right below it.
 */
export const CoordinatedWorkspace = coordinatorPlugin.workspace("workspace", {
	leaf: false,
	make: { atLeast: editor },
	input: obj({
		goal: opt(Goal),
		location: opt(LocationChoiceInput),
		private: opt(bool()),
	}),
	showsThings: true,
	summary: CoordinatedSummary,
});

/** What agents make for people to read, use or draw on. */
export const RESULT_KINDS = [DocumentKind, WidgetKind, BoardKind];

/** What a workspace and its threads made for people: documents, widgets and boards, the newest first. */
export const Results = coordinatorPlugin.selection("results", {
	kinds: RESULT_KINDS,
	depth: "everything",
	sort: [{ by: "madeAt", dir: "desc" }],
});

/** The agents' tool that makes a coordinated workspace, as its switch. */
export const COORDINATOR_SWITCHES = ["make"] as const;

/** The agents' tools over coordinated workspaces: a switch per tool, so a place can keep them from its agents. */
export const CoordinatorToolsKind = coordinatorPlugin.thing(
	"tools",
	toolSwitches(COORDINATOR_SWITCHES, "Coordinator tools"),
);

/** Something for people that lives in a thread: a document, a widget or a board. */
export type Made = { readonly thing: ThingId; readonly kind: KindName; readonly name: string };

/** A thread's report as its entry holds it (see `ReportEntry`); `made`: what is there to look at in the thread. */
export type ReportData = {
	readonly thread: SessionId;
	readonly outcome: Outcome;
	readonly text: string;
	readonly made?: Made[];
};

/**
 * A thread's report in the coordinator's transcript: which thread, how its run ended and its words, drawn under the
 * thread's name (a changed shape is a new entry kind; the agent reads the text `reportText` makes of it).
 */
export const ReportEntry = coordinatorPlugin.entry<ReportData>("report");
