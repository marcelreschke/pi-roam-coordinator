import {
	appendedPath,
	BACKGROUND_CONTEXT,
	type Context,
	type FolderPath,
	invalid,
	parentPath,
} from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { MachineHost } from "@earendil-works/pi-roam/v1/server/environments";
import type { Catalog, Checkout, RemoteRepo } from "./contract.ts";

async function run(host: MachineHost, cwd: string, command: string[], ctx: Context) {
	let stdout = "";
	let signedOut = false;
	const result = await host.env.exec(
		command,
		{
			cwd,
			env: { GIT_NO_LAZY_FETCH: "1", GH_PROMPT_DISABLED: "1", GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" },
			timeout: command[1] === "repo" ? 300 : 30,
			onOutput: (text, _, { stream }) => {
				if (stream === "stdout") stdout += text;
				else if (/HTTP 401|gh auth login/i.test(text)) signedOut = true;
			},
		},
		ctx,
	);
	ctx.abortSignal?.throwIfAborted();
	if (!result.ok) return result.error.code === "spawn_error" ? "missing" : "failed";
	if (result.value.exitCode === 0) return { stdout };
	return signedOut || result.value.exitCode === 4 ? "signedOut" : "failed";
}

function valid(github: string) {
	return /^[a-z\d][a-z\d-]{0,38}\/(?!\.{1,2}$)[a-z\d._-]{1,100}$/i.test(github);
}
function origin(url: string) {
	const github =
		/^(?:git@github\.com:|ssh:\/\/(?:git@)?github\.com(?::22)?\/|https:\/\/(?:[^/]+@)?github\.com\/)(.+?)\/?$/i
			.exec(url.trim())?.[1]
			?.replace(/\.git$/i, "");
	return github && valid(github) ? github : undefined;
}

// Check each component before opening its children, including saved paths and paths supplied by Git.
function directories({ env }: MachineHost, ctx: Context) {
	const checked = new Map<string, boolean>();
	async function directory(path: string): Promise<boolean> {
		const known = checked.get(path);
		if (known !== undefined) return known;
		const parent = parentPath(path);
		if (!parent || (parent !== path && !(await directory(parent)))) return false;
		const info = await env.fileInfo(path, ctx);
		const ok = info.ok && info.value.kind === "directory";
		checked.set(path, ok);
		return ok;
	}
	return directory;
}

async function checkouts(host: MachineHost, path: string, directory: (path: string) => Promise<boolean>, ctx: Context) {
	async function git(...args: string[]) {
		const result = await run(host, path, ["git", ...args], ctx);
		return typeof result === "string" ? "" : result.stdout;
	}
	const list = await git("worktree", "list", "--porcelain", "-z");
	if (!list) return [];
	const github = origin(await git("config", "--get", "remote.origin.url"));
	const main =
		(await git("symbolic-ref", "-q", "refs/remotes/origin/HEAD")).trim().replace(/^refs\/remotes\/origin\//, "") ||
		undefined;
	const result: Checkout[] = [];
	let group: FolderPath | undefined;
	for (const record of list.split("\0\0", 128)) {
		const [first, ...fields] = record.split("\0");
		if (!first?.startsWith("worktree ")) continue;
		const raw = first.slice("worktree ".length);
		const folder = (host.platform === "windows" ? raw.replaceAll("/", "\\") : raw) as FolderPath;
		group ??= folder;
		if (fields.includes("bare") || fields.some((field) => field.startsWith("prunable")) || !(await directory(folder)))
			continue;
		const branch = fields.find((field) => field.startsWith("branch refs/heads/"))?.slice("branch refs/heads/".length);
		result.push({ folder, group, branch, github, main });
	}
	return result;
}

// Use only locally available refs. Missing tracking information is not proof of a clean default.
async function facts(host: MachineHost, copies: Checkout[], ctx: Context) {
	const primary = copies.find((c) => c.folder === c.group);
	const cwd = primary?.folder ?? copies[0]?.folder;
	if (!cwd) return;
	async function git(...args: string[]) {
		const result = await run(host, cwd!, ["git", ...args], ctx);
		return typeof result === "string" ? "" : result.stdout.trim();
	}
	const main = copies[0]?.main;
	const base = main ? `refs/heads/${main}` : undefined;
	const remote = main ? `refs/remotes/origin/${main}` : undefined;
	const ids = new Map<string, string>();
	for (const row of (
		await git(
			"for-each-ref",
			"--format=%(refname) %(objectname) %(committerdate:unix)",
			"refs/heads",
			...(remote ? [remote] : []),
		)
	).split("\n")) {
		const [ref, id, date] = row.split(" ");
		if (!ref || !id) continue;
		ids.set(ref, id);
		const copy = copies.find((c) => c.branch && `refs/heads/${c.branch}` === ref);
		if (copy && date) copy.timestamp = Number(date);
	}
	const target = (base && ids.get(base)) || (remote && ids.get(remote));
	for (const copy of copies) {
		let tip = copy.branch ? ids.get(`refs/heads/${copy.branch}`) : undefined;
		if (!copy.branch) {
			const [hash, date] = (await git("-C", copy.folder, "log", "-1", "--format=%H %ct")).split(" ");
			tip = hash;
			if (date) copy.timestamp = Number(date);
		}
		if (!tip || !target || tip === target) continue;
		const count = await git("rev-list", "--count", `${target}..${tip}`);
		if (count) copy.ahead = Number(count);
	}
	if (!primary || !base || !remote || primary.branch !== main || !ids.has(remote) || !ids.has(base)) return;
	const ahead = copies.filter((c) => c.branch && c.ahead).sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0));
	if (
		ahead.length > 0 &&
		ahead.length <= 3 &&
		(ids.get(base) === ids.get(remote) || (await git("rev-list", "--count", `${remote}..${base}`)) === "0")
	)
		primary.newer = ahead[0]?.branch;
}

export async function savedCheckouts(host: MachineHost, folder: FolderPath, ctx: Context) {
	const directory = directories(host, ctx);
	if (!(await directory(folder))) return [];
	const copies = await checkouts(host, folder, directory, ctx);
	if (!copies.some((c) => c.folder === folder)) return [];
	await facts(host, copies, ctx);
	return copies.sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0));
}

async function localProjects(host: MachineHost, roots: readonly FolderPath[], ctx: Context) {
	const { home, env } = host;
	const directory = directories(host, ctx);
	const seen = new Set<string>();
	const containers = new Set<string>();
	const local: Checkout[] = [];
	const counts = new Map<FolderPath, number>();
	async function visit(path: string) {
		if (seen.has(path)) return;
		seen.add(path);
		if (!(await directory(path))) return;
		const marker = await env.fileInfo(appendedPath(path, ".git")!, ctx);
		if (!marker.ok) {
			if (marker.error.code === "not_found") containers.add(path);
			return;
		}
		if (marker.value.kind === "symlink") return;
		for (const checkout of await checkouts(host, path, directory, ctx)) {
			seen.add(checkout.folder);
			local.push(checkout);
			if (checkout.folder === checkout.group) {
				const parent = parentPath(checkout.group)! as FolderPath;
				counts.set(parent, (counts.get(parent) ?? 0) + 1);
			}
		}
	}
	const hints = roots.slice(0, 32);
	const common = ["dev/projects", "projects", "code", "src", "repos", "Developer", "dev"].map(
		(name) => appendedPath(home, name)!,
	);
	const parents = new Set([...hints, ...hints.map((path) => parentPath(path)!), ...common]);
	for (const hint of hints) await visit(hint);
	let remaining = 512;
	for (const parent of parents) {
		if (!remaining) break;
		if (parent === parentPath(parent)) continue;
		await visit(parent);
		if (!containers.has(parent)) continue;
		const reader = await env.openDirReader(parent, ctx);
		if (!reader.ok) continue;
		try {
			const page = await reader.value.next(Math.min(remaining, 256), ctx);
			if (!page.ok) continue;
			remaining -= page.value.entries.length;
			for (const entry of page.value.entries) {
				if (entry.kind === "directory" && !entry.name.startsWith(".") && entry.name !== "node_modules")
					await visit(entry.path);
			}
		} finally {
			await reader.value.close(BACKGROUND_CONTEXT);
		}
	}
	let parent = home;
	let most = 0;
	for (const [path, count] of counts)
		if (count > most) {
			parent = path;
			most = count;
		}
	if (!most)
		for (const path of common.slice(0, 2))
			if (await directory(path)) {
				parent = path as FolderPath;
				break;
			}
	return { local, parent };
}

async function githubProjects(host: MachineHost, ctx: Context): Promise<Pick<Catalog, "status" | "remote">> {
	const api = (...args: string[]) => run(host, host.home, ["gh", "api", "--hostname", "github.com", ...args], ctx);
	const user = await api("user", "--jq", ".login");
	if (typeof user === "string") return { status: user, remote: [] };
	const login = user.stdout.trim().toLowerCase();
	const repos = await api(
		"user/repos?visibility=all&sort=pushed&direction=desc&per_page=100",
		"--paginate",
		"--jq",
		".[] | {github:.full_name,description,main:.default_branch,push:.permissions.push} | @json",
	);
	if (typeof repos === "string") return { status: repos, remote: [] };
	const remote: RemoteRepo[] = [];
	try {
		for (const row of repos.stdout.split("\n")) {
			if (!row.trim()) continue;
			const { github, description, main, push } = JSON.parse(row);
			if (typeof github !== "string" || !valid(github) || typeof main !== "string") continue;
			if (push === true || github.toLowerCase().startsWith(`${login}/`))
				remote.push({ github, description: typeof description === "string" ? description : "", main });
		}
	} catch {
		return { status: "failed", remote: [] };
	}
	return { status: "ok", remote };
}

export async function catalog(
	host: MachineHost,
	machine: MachineId,
	roots: readonly FolderPath[],
	ctx: Context,
): Promise<Catalog> {
	const [local, github] = await Promise.all([localProjects(host, roots, ctx), githubProjects(host, ctx)]);
	for (const group of new Set(local.local.map((c) => c.group)))
		await facts(
			host,
			local.local.filter((c) => c.group === group),
			ctx,
		);
	ctx.abortSignal?.throwIfAborted();
	return { machine, ...local, ...github };
}

/** Recompute the same destination as the picker. Reserve it exclusively, even if a failed clone leaves it empty. */
export async function cloneRepo(
	host: MachineHost,
	machine: MachineId,
	roots: readonly FolderPath[],
	github: string,
	ctx: Context,
	expectedParent?: FolderPath,
): Promise<Checkout> {
	if (!valid(github) || github.includes("/-")) throw invalid("args", "Invalid GitHub repository");
	const { parent, remote } = await catalog(host, machine, roots, ctx);
	if (expectedParent !== undefined && parent !== expectedParent)
		throw invalid("args", "Destination changed. Reopen the repository picker.");
	const repo = remote.find((entry) => entry.github.toLowerCase() === github.toLowerCase());
	if (!repo) throw invalid("args", "Repository unavailable on GitHub");
	const folder = appendedPath(parent, repo.github.split("/")[1]!)! as FolderPath;
	const directory = directories(host, ctx);
	if (!(await directory(parent))) throw invalid("args", "Clone folder unavailable");
	const created = await host.env.createDir(folder, { recursive: false }, ctx);
	ctx.abortSignal?.throwIfAborted();
	if (!created.ok || !(await directory(folder)))
		throw invalid("args", "Clone destination exists or cannot be created");
	const result = await run(host, parent, ["gh", "repo", "clone", `https://github.com/${repo.github}`, folder], ctx);
	if (typeof result === "string") throw invalid("args", "GitHub clone failed");
	const [checkout] = await checkouts(host, folder, directory, ctx);
	if (!checkout || checkout.folder !== folder || checkout.github?.toLowerCase() !== github.toLowerCase())
		throw invalid("args", "Cloned checkout unavailable");
	return { ...checkout, github: repo.github, main: repo.main };
}
