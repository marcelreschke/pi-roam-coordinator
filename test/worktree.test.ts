// A thread's worktree: how its branch is named and where its folder goes, and, on a real server with a real repository,
// a thread that works in one of its own; what is refused leaves neither a session nor anything in the repository.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import {
	type Context,
	BACKGROUND_CONTEXT as context,
	type FolderPath,
	idOf,
	sleep,
	until,
	withCancel,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Machine, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import { envPathsOn, OneThing } from "@earendil-works/pi-roam/v1/server";
import { callAnswer, ids, person, TEST_MODEL_PROVIDER, testServer, within } from "@earendil-works/pi-roam/v1/testing";
import { FIRST_LIMIT, type Started, type WorktreeAsk } from "../contract.ts";
import { effectiveEntries } from "../store.ts";
import { nameOf, repositoryName, worktreesFolder } from "../worktree.ts";
import {
	asAgents,
	coordinating,
	coordinatorAnswering,
	modelAnswering,
	pluginCopy,
	saidIn,
	say,
	script,
	sessionsIn,
	showing,
	type Tea,
	TOOLS,
	type World,
	worldOf,
} from "./world.ts";

it("keeps online entries and branch metadata after a legacy edit", () => {
	const machine = ids.thing("device", Machine);
	const local = { name: "Shop", purpose: "Store", machine, folder: ids.folder("/shop") };
	const entries = [
		{ name: "Docs", purpose: "Read", machine, github: "org/docs" },
		{ ...local, branch: "release" },
	];
	assert.deepEqual(effectiveEntries([local], entries), entries);
	const edited = [{ ...local, purpose: "New" }];
	assert.deepEqual(effectiveEntries(edited, entries), [entries[0], { ...edited[0], branch: "release" }]);
	assert.deepEqual(effectiveEntries([], entries), [entries[0]]);
	assert.deepEqual(effectiveEntries([{ ...local, folder: ids.folder("/other") }], entries)[1], {
		...local,
		folder: ids.folder("/other"),
	});
});

describe("a worktree's name", () => {
	it("is its text in small Latin letters and digits, bounded", () => {
		assert.equal(nameOf("Fix the Login, finally!"), "fix-the-login-finally");
		assert.equal(nameOf("Crème brûlée"), "creme-brulee");
		assert.equal(nameOf("../../etc --force"), "etc-force");
		assert.equal(nameOf(`${"a".repeat(39)} b`), "a".repeat(39));
	});

	it("is a stand-in where nothing of the text is left", () => {
		assert.equal(nameOf("茶"), "thread");
	});
});

describe("the worktrees' folder", () => {
	it("is one per repository beside the scratch folders", () => {
		for (const common of ["/code/shop/.git", "/code/shop.git", "C:\\code\\shop\\.git"])
			assert.equal(repositoryName(common), "shop");
		assert.equal(
			worktreesFolder("/home/ann/.local/share/pi/uploads", "shop"),
			"/home/ann/.local/share/pi/worktrees/shop",
		);
	});

	it("follows a Windows machine's paths", () => {
		const windows = { home: ids.folder("C:\\Users\\ann"), uploads: "C:\\Users\\ann\\AppData\\Local\\pi\\uploads" };
		assert.equal(worktreesFolder(windows.uploads, "shop"), "C:\\Users\\ann\\AppData\\Local\\pi\\worktrees\\shop");
	});
});

describe("a thread with a worktree", () => {
	let world: World;
	let plugin: string;
	let folder: string;
	let repository: string;

	before(async () => {
		plugin = await pluginCopy();
		world = await worldOf(await testServer({ plugins: [plugin, TEST_MODEL_PROVIDER] }, context));
	});

	after(async () => {
		const { errors } = world.t;
		await world.t.close(context);
		await rm(plugin, { recursive: true, force: true });
		assert.deepEqual(errors, []);
	});

	beforeEach(async () => {
		folder = await realpath(await mkdtemp(join(tmpdir(), "coordinator-repository-")));
		repository = join(folder, basename(folder));
		await mkdir(join(repository, "web"), { recursive: true });
		await writeFile(join(repository, "web", "page.txt"), "one\n");
		git("init", "--quiet", "--initial-branch=main");
		commit("First");
	});

	afterEach(() => rm(folder, { recursive: true, force: true }));

	/** What `git` says in the repository. */
	function git(...args: readonly string[]): string {
		return execFileSync("git", args, { cwd: repository, encoding: "utf8" }).trim();
	}

	function commit(message: string): string {
		git("add", "--all");
		git("-c", "user.name=Ann", "-c", "user.email=ann@example.com", "commit", "--quiet", "--message", message);
		return git("rev-parse", "HEAD");
	}

	/** The threads' branches and how many folders the repository is checked out in. */
	function left() {
		const branches = git("for-each-ref", "--format=%(refname:short)", "refs/heads/coordinator/");
		return { branches, folders: git("worktree", "list").split("\n").length };
	}

	function checkoutRoot() {
		return join(dirname(envPathsOn(process.platform, {}, world.t.home).uploads), "worktrees", basename(repository));
	}
	const NOTHING = { branches: "", folders: 1 };

	/** Has the repository run shell script `script` after each checkout. */
	async function afterCheckout(script: string): Promise<void> {
		const hook = join(repository, ".git", "hooks", "post-checkout");
		await mkdir(join(hook, ".."), { recursive: true });
		await writeFile(hook, `#!/bin/sh\n${script}\n`);
		await chmod(hook, 0o755);
	}

	/** Waits until `test` holds; the case's own time limit ends it. */
	async function eventually(test: () => boolean): Promise<void> {
		while (!test()) await sleep(50, context);
	}

	/** This device, as the machine the threads work on. */
	async function thisDevice() {
		const id = (await world.t.host.get(OneThing, { kind: ThisDevice.name }, context)).thing;
		const thing = await until(id, (found) => found !== "", within("This device", context));
		return idOf(Machine, { thing, kind: ThisDevice.name, implements: Machine.name })!;
	}

	/** A coordinator whose threads work in `at`, its worktrees beside scratch folders. */
	async function coordinatorIn(at: string, limit = FIRST_LIMIT): Promise<Tea> {
		const location = { kind: "folder", location: { machine: await thisDevice(), folder: at } } as const;
		const tea = await coordinatorAnswering(world, ["Hi."], { location });
		await coordinating(world, world.owner, tea, (ref, ctx) => withTicks(ref, "configure")!.setLimit({ limit }, ctx));
		return tea;
	}

	/** Starts a thread "Fix login" as the coordinator, answering `answers`. */
	async function started(
		tea: Tea,
		worktree: WorktreeAsk | undefined,
		answers: readonly string[] = ["Done."],
		under?: Context,
	): Promise<Started> {
		const model = await modelAnswering(world, answers);
		return asAgents(
			world,
			tea,
			tea.session,
			(ref, ctx) => ref.start({ title: "Fix login", brief: "Fix it.", model, ...(worktree && { worktree }) }, ctx),
			under,
		);
	}

	/** The names of the sessions at `tea` now. */
	async function names(tea: Tea): Promise<readonly string[]> {
		return [...(await sessionsIn(world, world.owner, tea.place, () => true, "the sessions")).keys()];
	}

	it("works in the threads' folder of its own checkout, on a branch from HEAD, and is told so", async () => {
		const tea = await coordinatorIn(join(repository, "web"));
		const command = "pwd; git branch --show-current; cat page.txt";
		const { thread, worktree } = await started(tea, {}, [callAnswer("bash", { timeout: 90, command }), "Fixed."]);
		const top = join(checkoutRoot(), "fix-login");
		assert.deepEqual(worktree, { folder: top, branch: "coordinator/fix-login", base: "refs/heads/main" });
		const said = await saidIn(world, thread, (text) => text.includes("Fixed."), "the thread's answer");
		assert.match(said, /You work in a git worktree made for you: [^\n]*\n\nFix it\./);
		assert.ok(said.includes(`${join(top, "web")}\ncoordinator/fix-login\none`), said);
		assert.equal(git("branch", "--show-current"), "main");
		assert.doesNotMatch(git("worktree", "list", "--porcelain"), /locked/);
	});

	it("goes in the repository's folder also when the threads work in another worktree of it", async () => {
		const other = join(folder, "elsewhere");
		git("worktree", "add", "--quiet", "-b", "other", other);
		const tea = await coordinatorIn(other);
		const { worktree } = await started(tea, {});
		assert.equal(dirname(worktree!.folder), join(checkoutRoot()));
	});

	it("starts from the base asked for, which stays as it is, at the top where the base lacks the folder", async () => {
		git("switch", "--quiet", "--orphan", "release");
		await writeFile(join(repository, "old.txt"), "old\n");
		const release = commit("Release");
		git("switch", "--quiet", "main");
		const tea = await coordinatorIn(join(repository, "web"));
		const { worktree } = await started(tea, { name: "Hotfix", base: "release" });
		assert.equal(worktree?.branch, "coordinator/hotfix");
		assert.equal(git("rev-parse", "coordinator/hotfix"), release);
		assert.equal(git("rev-parse", "release"), release);
		assert.ok(existsSync(join(worktree!.folder, "old.txt")));
	});

	it("gets a number where a branch or a folder has its name, also for two coordinators at once", async () => {
		const teas = [await coordinatorIn(repository), await coordinatorIn(repository)];
		git("branch", "coordinator/Fix-Login");
		await mkdir(join(checkoutRoot(), "fix-login-2"), {
			recursive: true,
		});
		const both = await Promise.all(teas.map((tea) => started(tea, {})));
		assert.deepEqual(both.map(({ worktree }) => worktree?.branch).sort(), [
			"coordinator/fix-login-3",
			"coordinator/fix-login-4",
		]);
	});

	it("is refused for a base that names no commit, an option among them, and nothing is made", async () => {
		const tea = await coordinatorIn(repository);
		for (const base of ["nowhere", "--help"]) await assert.rejects(started(tea, { base }), /names no commit/);
		assert.deepEqual([left(), await names(tea)], [NOTHING, ["Coordinator"]]);
	});

	it("is refused outside a repository, and where threads have no folder in common", async () => {
		await assert.rejects(started(await coordinatorIn(folder), {}), /git can't work in .*not a git repository/s);
		await assert.rejects(started(await coordinatorAnswering(world, ["Hi."]), {}), /no folder in common/);
	});

	it("is refused at the limit before anything is made", async () => {
		const tea = await coordinatorIn(repository, 1);
		await started(tea, { name: "first" }, [callAnswer("bash", { timeout: 90, command: "sleep 20" }), "Slept."]);
		await assert.rejects(started(tea, { name: "second" }), /as many threads work here/);
		assert.deepEqual(left(), { branches: "coordinator/first", folders: 2 });
	});

	it("goes again when git fails after the checkout, and git's reason is told", async () => {
		const tea = await coordinatorIn(repository);
		await afterCheckout("echo 'the hook says no' >&2; exit 1");
		await assert.rejects(started(tea, {}), /the hook says no/);
		assert.deepEqual([left(), await names(tea)], [NOTHING, ["Coordinator"]]);
		assert.equal(existsSync(join(checkoutRoot(), "fix-login")), false);
	});

	it("leaves a replacement checkout alone when a hook changes its branch and fails", async () => {
		const tea = await coordinatorIn(repository);
		await afterCheckout('git symbolic-ref HEAD refs/heads/replacement; git update-ref HEAD "$2"; exit 1');
		await assert.rejects(started(tea, {}));
		assert.match(git("worktree", "list"), /\[replacement\]/);
	});
	it("goes again when the start is stopped during the checkout", async () => {
		const tea = await coordinatorIn(repository);
		await afterCheckout(`touch '${join(folder, "checking")}'; sleep 30`);
		const { context: under, cancel } = withCancel(context);
		const stopped = assert.rejects(started(tea, {}, ["Done."], under));
		await eventually(() => existsSync(join(folder, "checking")));
		assert.deepEqual(left(), { branches: "coordinator/fix-login", folders: 2 });
		cancel(new Error("stopped"));
		await stopped;
		await eventually(() => left().branches === "");
		assert.deepEqual([left(), await names(tea)], [NOTHING, ["Coordinator"]]);
	});

	it("holds back no other start while it is checked out", async () => {
		const tea = await coordinatorIn(repository);
		const go = join(folder, "go");
		await afterCheckout(`while [ ! -e '${go}' ]; do sleep 0.1; done`);
		const slow = started(tea, {});
		await eventually(() => left().folders === 2);
		assert.equal((await started(tea, undefined)).worktree, undefined);
		await writeFile(go, "");
		assert.equal((await slow).worktree?.branch, "coordinator/fix-login");
	});

	it("is refused where the coordinator's agents may not work on the machine", async () => {
		const tea = await coordinatorIn(repository);
		await showing(world, tea.place, await thisDevice(), false);
		await assert.rejects(started(tea, {}), /is not available to the caller here/);
		assert.deepEqual(left(), NOTHING);
	});

	it("goes again when its session can't be made", async () => {
		const tea = await coordinatorIn(repository);
		const model = { provider: ids.thing("gone", ModelProvider), model: ids.model("none"), thinking: "off" } as const;
		await assert.rejects(
			asAgents(world, tea, tea.session, (ref, ctx) =>
				ref.start({ title: "Fix login", brief: "Fix it.", model, worktree: {} }, ctx),
			),
			/is not offered/,
		);
		assert.deepEqual([left(), await names(tea)], [NOTHING, ["Coordinator"]]);
	});
	it("starts GitHub-only work in scratch even with a folder default and refuses worktrees", async () => {
		const tea = await coordinatorIn(repository);
		const entry = { name: "Docs", purpose: "Read", machine: await thisDevice(), github: "org/docs" };
		await coordinating(world, world.owner, tea, (ref, ctx) =>
			withTicks(ref, "configure")!.saveEntries({ entries: [entry], expected: [] }, ctx),
		);
		await assert.rejects(started(tea, {}), /clone/i);
		assert.deepEqual(await names(tea), ["Coordinator"]);
		const { thread } = await started(tea, undefined, [
			callAnswer("bash", { timeout: 90, command: "test ! -e web/page.txt && echo EMPTY" }),
			"Finished.",
		]);
		const said = await saidIn(world, thread, (t) => t.includes("Finished."), "answer");
		assert.match(said, /org\/docs/);
		assert.match(said, /toolResult: EMPTY/);
		const manual = await coordinating(world, world.owner, tea, (ref, ctx) =>
			withTicks(ref, "configure")!.openRepo({ repo: entry.name }, ctx),
		);
		assert.ok((await names(tea)).includes(entry.github));
		assert.equal(await asAgents(world, tea, manual.thread, async (ref) => ref.online.value), entry.github);
	});
	it("uses the saved local branch unless a worktree base was supplied", async () => {
		const tea = await coordinatorIn(repository);
		git("switch", "--quiet", "-c", "release");
		const entry = {
			name: "Shop",
			machine: await thisDevice(),
			folder: repository as FolderPath,
			purpose: "Shop",
			branch: "release",
			main: "main",
		};
		const save = (expected: (typeof entry)[]) =>
			coordinating(world, world.owner, tea, (ref, ctx) =>
				withTicks(ref, "configure")!.saveEntries({ entries: [entry], expected }, ctx),
			);
		await save([]);
		git("switch", "--quiet", "main");
		await assert.rejects(save([{ ...entry, branch: "main" }]), /Repositories changed/);
		assert.equal((await started(tea, {})).worktree?.base, "refs/heads/release");
		assert.equal((await started(tea, { base: "HEAD" })).worktree?.base, "refs/heads/main");
	});
	it("selects a named folder before the first tool call, rejects ambiguity and lists choices", async () => {
		const tea = await coordinatorIn(folder);
		const machine = await thisDevice();
		const repo = { name: "Shop", machine, folder: repository as FolderPath, purpose: "Storefront" };
		const save = (repos: (typeof repo)[]) =>
			coordinating(world, world.owner, tea, (ref, ctx) => withTicks(ref, "configure")!.setRepos({ repos }, ctx));
		await assert.rejects(save([repo, repo]), /duplicate/i);
		await save([{ ...repo, name: "Hub", folder: folder as FolderPath }, repo]);
		const list = await asAgents(world, tea, tea.session, (ref, ctx) => ref.look({}, ctx));
		assert.deepEqual(
			list.repos.map((r) => r.name),
			["Hub", "Shop"],
		);
		const model = await modelAnswering(world, [
			callAnswer("bash", { timeout: 90, command: "pwd; cat web/page.txt" }),
			"Printed.",
		]);
		const start = (repo: string) =>
			asAgents(world, tea, tea.session, (ref, ctx) =>
				ref.start({ title: "Read", brief: "Print", repo, model }, ctx),
			);
		await assert.rejects(start("unknown"), /Hub, Shop/);
		const { thread } = await start("Shop");
		const said = await saidIn(world, thread, (t) => t.includes("Printed."), "the result");
		assert.ok(said.includes(`${repository}\none`), said);
	});
	it("keeps a resolved checkout and distinguishes dirty from unmerged", async () => {
		const tea = await coordinatorIn(repository);
		const { thread, worktree } = await started(tea, {});
		await saidIn(world, thread, (t) => t.includes("Done."), "done");
		await coordinating(world, world.owner, tea, (ref, ctx) =>
			withTicks(ref, "mark")!.setResolved({ thread, resolved: true }, ctx),
		);
		const inspect = () =>
			coordinating(world, world.owner, tea, (ref, ctx) => withTicks(ref, "mark")!.inspect({ thread }, ctx));
		assert.deepEqual(await inspect(), { dirty: false, unmerged: false });
		const cwd = worktree!.folder;
		await writeFile(join(cwd, "new"), "ok");
		assert.deepEqual(await inspect(), { dirty: true, unmerged: false });
		git("-C", cwd, "add", "new");
		git("-C", cwd, "-c", "user.name=A", "-c", "user.email=a@example.com", "commit", "-qm", "new");
		git("switch", "--quiet", "--detach", worktree!.branch);
		assert.deepEqual(await inspect(), { dirty: false, unmerged: true });
	});
	it("starts by repo name through code mode and returns the new branch", async () => {
		const machine = await thisDevice();
		const model = await modelAnswering(world, ["Fixed."]);
		const tea = await coordinatorAnswering(world, [
			script(
				`const {repos}=await ${TOOLS}look({});return (await ${TOOLS}start({title:'Catalog',brief:'Check',model:${JSON.stringify(model)},repo:repos[0].name,worktree:{}})).worktree.branch`,
			),
			"Started.",
		]);
		await coordinating(world, world.owner, tea, (ref, ctx) =>
			withTicks(ref, "configure")!.setRepos(
				{ repos: [{ name: "Shop", machine, folder: repository as FolderPath, purpose: "Store" }] },
				ctx,
			),
		);
		await say(world, tea.session, "Check the shop");
		const answer = await saidIn(world, tea.session, (t) => t.includes("Started."), "start");
		assert.match(answer, /coordinator\/catalog/);
	});
	it("limits named-folder starts and edits to editor and checks access again at dispatch", async () => {
		const tea = await coordinatorIn(repository);
		const machine = await thisDevice();
		const repos = [{ name: "Store", purpose: "Shop", machine, folder: repository as FolderPath }];
		const editor = await person(world.t, { name: "Erin", role: "editor", in: [tea.place] }, context);
		const member = await person(world.t, { name: "Pat", role: "participant", in: [tea.place] }, context);
		await coordinating(world, world.owner, tea, (ref, ctx) => withTicks(ref, "configure")!.setRepos({ repos }, ctx));
		await coordinating(world, member, tea, async (ref) => {
			assert.equal(withTicks(ref, "configure"), undefined);
			assert.equal(ref.openRepo, undefined);
			assert.equal(ref.setRepos, undefined);
		});
		await coordinating(world, editor, tea, async (ref) => {
			assert.ok(withTicks(ref, "configure"));
		});
		await showing(world, tea.place, machine, false);
		await assert.rejects(started(tea, undefined), /not available/);
		await assert.rejects(
			coordinating(world, world.owner, tea, (ref, ctx) =>
				withTicks(ref, "configure")!.openRepo({ repo: "Store" }, ctx),
			),
			/not available/,
		);
	});
	it("never removes a checkout reclaimed with another lock even on the same commit", async () => {
		const tea = await coordinatorIn(repository);
		await afterCheckout(
			"git worktree unlock . 2>/dev/null || true; git worktree lock --reason someone-else .; exit 1",
		);
		await assert.rejects(started(tea, {}));
		assert.match(git("worktree", "list", "--porcelain"), /locked someone-else/);
		assert.equal(left().branches, "coordinator/fix-login");
	});
	it("never force-removes files introduced during a failed start", async () => {
		const tea = await coordinatorIn(repository);
		await afterCheckout("echo keep > important; exit 1");
		await assert.rejects(started(tea, {}));
		assert.ok(existsSync(join(checkoutRoot(), "fix-login", "important")));
	});
	it("keeps scratch available alongside saved names without taking over a repo named scratch", async () => {
		const machine = await thisDevice();
		const tea = await coordinatorAnswering(world, ["Ready."], { location: { kind: "scratch", machine } });
		const repos = [{ name: "scratch", purpose: "Shop", machine, folder: repository as FolderPath }];
		await coordinating(world, world.owner, tea, (ref, ctx) => withTicks(ref, "configure")!.setRepos({ repos }, ctx));
		const list = await asAgents(world, tea, tea.session, (ref, ctx) => ref.look({}, ctx));
		assert.deepEqual(
			list.repos.map((r) => r.name),
			["scratch", "scratch-2"],
		);
		const model = await modelAnswering(world, [
			callAnswer("bash", { timeout: 90, command: "test ! -e web/page.txt && echo EMPTY" }),
			"Finished.",
		]);
		const { thread } = await asAgents(world, tea, tea.session, (ref, ctx) =>
			ref.start({ title: "No repo", brief: "Check", model, repo: "scratch-2" }, ctx),
		);
		const said = await saidIn(world, thread, (t) => t.includes("Finished."), "answer");
		assert.match(said, /toolResult: EMPTY/);
	});
});
