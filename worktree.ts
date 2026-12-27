// A git worktree for a new thread (`makeWorktree`): a folder and a branch of its own, off the repository the threads
// work in, made on their machine before the thread's session. Git runs as the program itself, no shell, with the
// machine's own configuration: what it checks out is what the thread's agent would.

import {
	appendedPath,
	BACKGROUND_CONTEXT,
	type Context,
	type Ctx,
	type FolderPath,
	invalid,
	lastName,
	type PiRoamPrincipal,
	parentPath,
	reportError,
	resolvedPath,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { placedFolder, Things } from "@earendil-works/pi-roam/v1/server";
import {
	checkMachine,
	type MachineHost,
	machineAnswer,
	reachMachine,
} from "@earendil-works/pi-roam/v1/server/environments";

import type { Target, Worktree, WorktreeAsk } from "./contract.ts";

import type { Own } from "./standing.ts";
import type { Acting } from "./threads.ts";

/** What every branch made for a thread begins with. */
const BRANCHES = "coordinator/";

/** The longest name of a worktree, before the number that tells it from others. */
const NAME_MAX = 40;

/** How often a name is tried again that another start may have taken. */
const CLAIMS_MAX = 5;

/** How long one git command may take, in seconds: a big repository's checkout takes minutes. */
const GIT_TIMEOUT_SECONDS = 300;

/** How much of git's own words a refusal repeats. */
const REASON_MAX = 2_000;

/** Nothing waits for a person, and git's words are the ones known here. */
const GIT_ENV: Record<string, string> = { GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" };

/** A worktree just made: what the coordinator hears of it, where its thread works, and its removal. */
export type MadeWorktree = {
	readonly worktree: Worktree;
	/** The threads' own folder in it, which may lie below its top. */
	readonly location: { readonly machine: MachineId; readonly folder: FolderPath };
	/** Removes it and its branch again, when still clean: only for one no thread began in. Never rejects. */
	readonly undo: () => Promise<void>;
	/** Drop this start’s short-lived lock after the session exists. */
	readonly keep: () => Promise<void>;
};

/** Makes the worktree `ask` describes for a new thread of `own` named `title`; refused, in words, where it can't be. */
export async function makeWorktree(
	{ host: server, keep, caller }: Acting,
	own: Own,
	title: string,
	ask: WorktreeAsk,
	target: MadeWorktree["location"] | undefined,
	root: Ctx<PiRoamPrincipal>,
): Promise<MadeWorktree> {
	if (!target) throw refused("the threads here have no folder in common, each works in a new empty one");
	const { machine, folder } = target;
	const things = await root.get(Things, {});
	checkMachine(machine, caller, await machineAnswer(things, own.session, machine, caller, root));
	const host = await reachMachine(things, keep(), own.place, machine, root);
	if (host === undefined) throw refused("the threads' machine can't be reached");
	const repository = await repositoryAt(host, folder, root);
	// Pin HEAD to the branch used for this start. A detached HEAD is pinned to its commit instead.
	const requested = ask.base ?? "HEAD";
	const head =
		requested === "HEAD" ? await git(host, repository.top, ["symbolic-ref", "--quiet", "HEAD"], root) : undefined;
	const ref = head?.exitCode === 0 ? head.stdout.trim() : requested;
	const commit = await commitOf(repository, ref, root);
	const base = ref === "HEAD" ? commit : ref;
	const parent = worktreesFolder(host.uploads, repository.name);
	const { branch, path } = await claimBranch(repository, parent, nameOf(ask.name ?? title), commit, root);
	const claim = `coordinator-${uuidv7()}`;
	const finish = async (keepTree: boolean) => {
		// Under a context of its own, the machine reached anew: the caller's may have ended, or the connection.
		try {
			await server().root(async (ctx) => {
				const again = await reachMachine(await ctx.get(Things, {}), keep(), own.place, machine, ctx);
				if (again === undefined) throw new Error("the machine can't be reached");
				await finishClaim({ ...repository, host: again }, { path, branch, commit, claim }, keepTree, ctx);
			}, BACKGROUND_CONTEXT);
		} catch (error) {
			reportError(`coordinator: releasing worktree claim for ${path} and its branch ${branch}`, error);
		}
	};
	try {
		root.abortSignal?.throwIfAborted();
		await must(repository, ["worktree", "add", "--lock", "--reason", claim, "--", path, branch], root);
		const top = await placedFolder(host.env, path, root);
		if (!top.ok) throw refused(top.error.message);
		return {
			worktree: { folder: top.value, branch, base },
			location: { machine, folder: await sameFolderIn(repository, top.value, root) },
			undo: () => finish(false),
			keep: () => finish(true),
		};
	} catch (error) {
		await finish(false);
		throw error;
	}
}

/**
 * A repository on a machine: its name, the top folder of the checkout the threads work in, and their folder below that
 * (`""`: the top itself).
 */
type Repository = {
	readonly host: MachineHost;
	readonly name: string;
	readonly top: string;
	readonly below: string;
};

/** The repository `folder` is in. */
async function repositoryAt(host: MachineHost, folder: string, context: Context): Promise<Repository> {
	// Asked first: git started in a folder that is gone fails as if git itself were missing.
	const there = await placedFolder(host.env, folder, context);
	if (!there.ok) throw refused(there.error.message);
	const found = await git(
		host,
		folder,
		["rev-parse", "--show-toplevel", "--git-common-dir", "--show-prefix"],
		context,
	);
	const [top = "", common = "", below = ""] = found.stdout.split(/\r?\n/);
	if (found.exitCode !== 0 || top === "")
		throw refused(`git can't work in ${folder}, the threads' folder: ${reasonIn(found.stderr)}`);
	return { host, name: repositoryName(resolvedPath(folder, common)!), top, below };
}

/** A repository's name by its git folder `common`, the same in each of its worktrees: `shop/.git` and `shop.git` are shop. */
export function repositoryName(common: string): string {
	const name = lastName(common);
	return name === ".git" ? lastName(parentPath(common)!) : name.replace(/\.git$/, "");
}

/** The threads' folder as the worktree at `top` has it: the top itself where its commit has no such folder. */
async function sameFolderIn({ host, below }: Repository, top: FolderPath, context: Context): Promise<FolderPath> {
	const folder = await placedFolder(host.env, appendedPath(top, below)!, context);
	if (folder.ok) return folder.value;
	if (folder.error.code === "not_found" || folder.error.code === "not_directory") return top;
	throw refused(folder.error.message);
}

/** The commit `base` names there, among what is fetched already. */
async function commitOf({ host, top }: Repository, base: string, context: Context): Promise<string> {
	const args = ["rev-parse", "--verify", "--quiet", "--end-of-options", `${base}^{commit}`];
	const found = await git(host, top, args, context);
	if (found.exitCode !== 0)
		throw refused(`"${base}" names no commit in ${top} (nothing is fetched; a remote's branch is "origin/<branch>")`);
	return found.stdout.trim();
}

/** One folder per repository name, beside this machine's scratch folders. */
export function worktreesFolder(uploads: string, name: string) {
	return appendedPath(appendedPath(uploads, "../worktrees")!, name)!;
}

/** `text` as a branch and a folder may both be named: small Latin letters and digits, joined by `-`. */
export function nameOf(text: string): string {
	const plain = text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
	const name = plain.replace(/[^a-z0-9]+/g, "-").replace(/^-/, "");
	return name.slice(0, NAME_MAX).replace(/-$/, "") || "thread";
}

/**
 * Makes the branch of a new worktree at `commit`, named by the first of `name`, `name-2`, `name-3`, … that is free. The
 * branch claims the name: where another start, of any coordinator, took it meanwhile, the next one is tried.
 */
async function claimBranch(repository: Repository, parent: string, name: string, commit: string, context: Context) {
	for (let attempt = 1; ; attempt++) {
		const free = await freeName(repository, parent, name, context);
		try {
			// Never cancelled half way: whether the branch is this start's to remove must be known.
			await must(repository, ["branch", "--no-track", "--", free.branch, commit], BACKGROUND_CONTEXT);
			return free;
		} catch (error) {
			if (attempt === CLAIMS_MAX) throw error;
		}
	}
}

/** The first of `name`, `name-2`, `name-3`, … that neither a branch nor a folder in `parent` has. */
async function freeName(repository: Repository, parent: string, name: string, context: Context) {
	const { host } = repository;
	const branches = await must(repository, ["for-each-ref", "--format=%(refname)", `refs/heads/${BRANCHES}`], context);
	// In small letters: a disk that ignores case holds one branch of both spellings.
	const taken = new Set(branches.toLowerCase().split(/\r?\n/));
	for (let number = 1; ; number++) {
		const free = number === 1 ? name : `${name}-${number}`;
		const branch = `${BRANCHES}${free}`;
		const path = appendedPath(parent, free)!;
		if (taken.has(`refs/heads/${branch}`)) continue;
		const there = await host.env.exists(path, context);
		if (!there.ok) throw refused(there.error.message);
		if (!there.value) return { branch, path };
	}
}

/** Only this start's random lock identifies its checkout. Leave another owner's files and refs alone. */
async function finishClaim(
	repo: Repository,
	{ path, branch, commit, claim }: { path: string; branch: string; commit: string; claim: string },
	keepTree: boolean,
	context: Context,
) {
	const ref = `refs/heads/${branch}`;
	const entries = async () =>
		(await must(repo, ["worktree", "list", "--porcelain", "-z"], context))
			.split("\0\0")
			.map((entry) => entry.split("\0"));
	const fields = (await entries()).find((entry) => entry[0] === `worktree ${path}`);
	if (fields?.includes(`locked ${claim}`)) {
		await must(repo, ["worktree", "unlock", "--", path], context);
		if (!keepTree && fields.includes(`branch ${ref}`) && fields.includes(`HEAD ${commit}`)) {
			// Recheck after unlocking. Never force removal: Git must also refuse a new lock or unexpected changes.
			const clean = await git(repo.host, path, ["--no-optional-locks", "status", "--porcelain"], context);
			const now = (await entries()).find((entry) => entry[0] === `worktree ${path}`);
			if (clean.exitCode === 0 && !clean.stdout && now?.includes(`HEAD ${commit}`) && now.includes(`branch ${ref}`))
				await must(repo, ["worktree", "remove", "--", path], context);
		}
	}
	if (keepTree || (await entries()).some((entry) => entry.includes(`branch ${ref}`))) return;
	// Compare and delete as one ref transaction. Never drop a branch that acquired a new commit.
	await must(repo, ["update-ref", "--no-deref", "-d", ref, commit], context);
}

/** A shared folder need not be a git repository. A branch label is best effort. */
export async function branchAt(
	{ keep, caller }: Acting,
	own: Own,
	{ machine, folder }: MadeWorktree["location"],
	root: Ctx<PiRoamPrincipal>,
) {
	const things = await root.get(Things, {});
	checkMachine(
		machine,
		caller,
		await machineAnswer(things, caller.kind === "person" ? own.place : own.session, machine, caller, root),
	);
	const host = await reachMachine(things, keep(), own.place, machine, root);
	if (!host) return {};
	try {
		const result = await git(host, folder, ["symbolic-ref", "--quiet", "--short", "HEAD"], root);
		return result.exitCode === 0 ? { branch: result.stdout.trim() } : {};
	} catch {
		root.abortSignal?.throwIfAborted();
		return {};
	}
}

/** What `git <args>` writes in the repository's top folder; refused in git's own words unless it exits 0. */
async function must({ host, top }: Repository, args: readonly string[], context: Context): Promise<string> {
	const { exitCode, stdout, stderr } = await git(host, top, args, context);
	if (exitCode !== 0) throw refused(`git ${args.slice(0, 2).join(" ")}: ${reasonIn(stderr)}`);
	return stdout;
}

/** The end of what git said on failing: the reason comes last. */
function reasonIn(stderr: string): string {
	return stderr.trim().slice(-REASON_MAX);
}

/** Runs `git <args>` in `cwd`. */
async function git(host: MachineHost, cwd: string, args: readonly string[], context: Context) {
	const said = { stdout: "", stderr: "" };
	const ran = await host.env.exec(
		["git", ...args],
		{
			cwd,
			env: GIT_ENV,
			timeout: GIT_TIMEOUT_SECONDS,
			onOutput: (text, _context, { stream }) => {
				said[stream] += text;
			},
		},
		context,
	);
	if (ran.ok) return { exitCode: ran.value.exitCode, ...said };
	context.abortSignal?.throwIfAborted();
	throw refused(ran.error.code === "spawn_error" ? "git can't be run on the threads' machine" : ran.error.message);
}

/** The refusal of a start with a worktree. */
function refused(why: string) {
	return invalid("args", `coordinator: no worktree was made and no thread started: ${why}`);
}

/** A snapshot, not permission to delete. Compare to the requested base in the original checkout, never this one's HEAD. */
export async function inspectWorktree(
	{ caller, keep }: Acting,
	own: Own,
	{ machine, source }: Target,
	{ folder, branch, base }: Worktree,
	root: Ctx<PiRoamPrincipal>,
) {
	const things = await root.get(Things, {});
	checkMachine(machine, caller, await machineAnswer(things, own.place, machine, caller, root));
	const host = await reachMachine(things, keep(), own.place, machine, root);
	if (!host) throw invalid("args", "Offline");
	const repo = await repositoryAt(host, source, root);
	const checkout = await repositoryAt(host, folder, root);
	if (
		checkout.top !== folder ||
		(await must(checkout, ["symbolic-ref", "HEAD"], root)).trim() !== `refs/heads/${branch}`
	)
		throw invalid("args", "Checkout changed");
	const dirty = (await must(checkout, ["--no-optional-locks", "status", "--porcelain", "-u"], root)) !== "";
	const ancestor = await git(
		host,
		folder,
		["merge-base", "--is-ancestor", "HEAD", await commitOf(repo, base, root)],
		root,
	);
	if (ancestor.exitCode !== 0 && ancestor.exitCode !== 1) throw invalid("args", "Base unavailable");
	return { dirty, unmerged: ancestor.exitCode === 1 };
}
