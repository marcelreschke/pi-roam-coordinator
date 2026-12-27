import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, type TestContext } from "node:test";
import { BACKGROUND_CONTEXT as ctx, type FolderPath } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { NodeExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import type { MachineHost } from "@earendil-works/pi-roam/v1/server/environments";
import { catalog, cloneRepo } from "../catalog.ts";

const machine = "device" as MachineId;
async function fixture(t: TestContext) {
	const home = (await realpath(await mkdtemp(join(tmpdir(), "catalog-")))) as FolderPath;
	t.after(() => rm(home, { recursive: true, force: true }));
	const config = { HOME: home, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: join(home, "empty") };
	const env = new NodeExecutionEnv({ cwd: home, shellEnv: config });
	const exec = env.exec.bind(env);
	const fake = join(home, "gh.cjs");
	const calls: string[][] = [];
	env.exec = (command, options, context) => {
		if (typeof command === "string") throw Error("unexpected shell");
		const [program, ...args] = command;
		if (program === "git") return exec(command, options, context);
		assert.equal(program, "gh");
		calls.push(args);
		return exec([process.execPath, fake, ...args], options, context);
	};
	const host: MachineHost = {
		home,
		env,
		platform: "posix",
		uploads: home,
		hidden: [],
		fetch: async () => assert.fail("unexpected fetch"),
	};
	function git(cwd: string, ...args: string[]) {
		execFileSync("git", args, { cwd, env: { ...process.env, ...config } });
	}
	async function repo(path: string) {
		await mkdir(path, { recursive: true });
		git(path, "init", "-q", "-b", "trunk");
	}
	return { home, host, git, repo, fake, calls };
}

it("groups branches by primary checkout, skips nested and symlinked projects, and counts projects not branches", async (t) => {
	const { host, home, git, repo } = await fixture(t);
	const main = join(home, "dev/projects/shop");
	await repo(main);
	git(main, "remote", "add", "origin", "git@github.com:Team/shop.git");
	git(main, "-c", "user.name=A", "-c", "user.email=a@example.org", "commit", "-qm", "first", "--allow-empty");
	const linked = join(home, "elsewhere");
	git(main, "worktree", "add", "-q", "-b", "feature/a", linked);
	await repo(join(main, "nested"));
	await repo(join(home, "outside"));
	await symlink(join(home, "outside"), join(home, "dev/projects/link"));
	const saved = join(home, "other/one") as FolderPath;
	await repo(saved);
	await repo(join(home, "other/two"));
	const result = await catalog(host, machine, [saved, join(home, "dev/projects") as FolderPath], ctx);
	assert.equal(result.parent, join(home, "other"));
	assert.equal(result.local.length, 4);
	assert.deepEqual(
		result.local.filter((x) => x.group === main).map((x) => [x.folder, x.branch, x.github]),
		[
			[main, "trunk", "Team/shop"],
			[linked, "feature/a", "Team/shop"],
		],
	);
});

const gh = `
const args=process.argv.slice(2);
if(args[0]==='api' && args.includes('user')) console.log('me');
else if(args[0]==='api'&&args.includes('--paginate')&&args.includes('github.com')&&args.some(x=>x.startsWith('user/repos?')&&x.includes('sort=pushed'))){
 for (const row of [
 {github:'Me/shop',description:null,main:'trunk',push:false},
 {github:'Org/private',description:'Private',main:'master',push:true},
 {github:'Else/read',description:'Read only',main:'main',push:false}
 ])console.log(JSON.stringify(row));
}else process.exit(1);`;

it("lists owned and writable repositories in API order, retaining local info for read-only clones", async (t) => {
	const { host, home, git, repo, fake, calls } = await fixture(t);
	await writeFile(fake, gh);
	const folder = join(home, "projects/read");
	await repo(folder);
	git(folder, "remote", "add", "origin", "https://user:secret@github.com/Else/read.git");
	const result = await catalog(host, machine, [], ctx);
	assert.equal(result.status, "ok");
	assert.deepEqual(result.remote, [
		{ github: "Me/shop", description: "", main: "trunk" },
		{ github: "Org/private", description: "Private", main: "master" },
	]);
	assert.equal(result.local[0]?.github, "Else/read");
	assert.ok(!JSON.stringify(result).includes("secret"));
	assert.ok(calls.every((call) => call[0] === "api"));
});

it("distinguishes missing gh, signed out and API failure without exposing output", async (t) => {
	const { host, fake, home } = await fixture(t);
	const check = async (status: string) =>
		assert.deepEqual(await catalog(host, machine, [], ctx), { machine, status, parent: home, local: [], remote: [] });
	await writeFile(fake, "console.error('secret');process.exit(4)");
	await check("signedOut");
	await writeFile(fake, "console.log('secret');process.exit(1)");
	await check("failed");
	const exec = host.env.exec.bind(host.env);
	host.env.exec = (_, opts, context) => exec(["git", "--version"], { ...opts, cwd: join(home, "missing") }, context);
	await check("missing");
});

it("clones only listed names into a fresh destination beside projects and never reuses it", async (t) => {
	const { host, home, fake, calls } = await fixture(t);
	const parent = join(home, "dev/projects");
	await mkdir(parent, { recursive: true });
	await writeFile(
		fake,
		`if(process.argv[2]==='repo'){
 const git=(...args)=>require('node:child_process').execFileSync('git',args,{cwd:process.argv[5]});
 git('init','-q','-b','trunk');git('remote','add','origin','https://github.com/Me/shop.git');
 }else{${gh}}`,
	);
	const clone = (name: string) => cloneRepo(host, machine, [], name, ctx);
	for (const name of ["-x/shop", "Me/..", "Me/.", "Me/../../x", "Me/--help", "Me/shop\\x"])
		await assert.rejects(clone(name));
	assert.equal(calls.length, 0);
	await assert.rejects(clone("Else/read"));
	await symlink(join(home, "gone"), join(parent, "private"));
	await assert.rejects(clone("Org/private"));
	const folder = join(parent, "shop");
	assert.deepEqual(await clone("Me/shop"), {
		folder,
		group: folder,
		github: "Me/shop",
		branch: "trunk",
		main: "trunk",
	});
	await writeFile(join(folder, "keep"), "safe");
	await assert.rejects(clone("Me/shop"));
	assert.equal(await readFile(join(folder, "keep"), "utf8"), "safe");
	assert.deepEqual(
		calls.filter((args) => args[0] === "repo"),
		[["repo", "clone", "https://github.com/Me/shop", folder]],
	);
});

it("suggests the latest of up to three ahead branches only against a clean default baseline", async (t) => {
	const { host, home, git, repo, fake } = await fixture(t);
	await writeFile(fake, gh.replaceAll("main:'trunk'", "main:'other'"));
	const folder = join(home, "projects/shop");
	await repo(folder);
	git(folder, "remote", "add", "origin", "https://github.com/Me/shop");
	const commit = (where: string) =>
		git(where, "-c", "user.name=A", "-c", "user.email=a@example.org", "commit", "-qm", "Work", "--allow-empty");
	commit(folder);
	git(folder, "update-ref", "refs/remotes/origin/trunk", "HEAD");
	git(folder, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/trunk");
	const add = (name: string) => {
		const path = join(home, name);
		git(folder, "worktree", "add", "-qb", name, path);
		commit(path);
		return path;
	};
	commit(add("first"));
	async function read() {
		return (await catalog(host, machine, [], ctx)).local;
	}
	const [primary, linked] = await read();
	assert.equal(primary?.newer, "first");
	assert.equal(linked?.ahead, 2);
	assert.ok(linked?.timestamp);
	commit(folder);
	assert.equal((await read())[0]?.newer, undefined);
	git(folder, "update-ref", "refs/remotes/origin/trunk", "HEAD");
	const second = add("second");
	execFileSync(
		"git",
		["-c", "user.name=A", "-c", "user.email=a@example.org", "commit", "--allow-empty", "-qm", "New"],
		{ cwd: second, env: { ...process.env, GIT_COMMITTER_DATE: "2030-01-03T10:00:00Z" } },
	);
	add("third");
	assert.equal((await read())[0]?.newer, "second");
	add("fourth");
	assert.equal((await read())[0]?.newer, undefined);
});
