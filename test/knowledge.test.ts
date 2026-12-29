import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as ctx, type FolderPath } from "@earendil-works/pi-roam/v1";
import { NodeExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import type { MachineHost } from "@earendil-works/pi-roam/v1/server/environments";
import { fileTitle, knowledge } from "../knowledge.ts";

it(
	"reads only allowed files under the connected subfolder, including new, staged and deleted files",
	{ timeout: 15000 },
	async (t) => {
		const home = (await realpath(await mkdtemp(join(tmpdir(), "knowledge-")))) as FolderPath;
		t.after(() => rm(home, { recursive: true, force: true }));
		const config = { HOME: home, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: join(home, "empty") };
		const host: MachineHost = {
			home,
			platform: "posix",
			uploads: home,
			hidden: [],
			env: new NodeExecutionEnv({ cwd: home, shellEnv: config }),
			fetch: async () => assert.fail("network"),
		};
		const git = (...args: string[]) =>
			execFileSync("git", ["-c", "user.name=A", "-c", "user.email=a@example.com", ...args], {
				cwd: home,
				timeout: 3000,
				env: { ...process.env, ...config },
			});
		const source = join(home, "module") as FolderPath;
		const read = (path?: string) => knowledge(host, source, undefined, "trunk", path, ctx);
		const write = (path: string, text: string) => writeFile(join(source, path), text);
		await mkdir(join(source, "docs/adr"), { recursive: true });
		await mkdir(join(source, "docs/research"));
		git("init", "-q", "-b", "trunk");
		await write("GLOSSARY.md", "# Old\n");
		await write("docs/adr/first.md", "# Previous\n");
		await write("../GLOSSARY.md", "outside");
		await write(".gitignore", "ignored.md\n");
		git("add", ".");
		git("commit", "-qm", "Initial");
		await rm(join(source, "docs/adr/first.md"));
		await write("GLOSSARY.md", "# Staged\n");
		git("add", "module/GLOSSARY.md");
		await write("docs/research/new [1].md", "# New\n");
		await write("docs/research/ignored.md", "ignored");
		await write("docs/private.md", "other");
		const before = git("status", "--porcelain");
		assert.deepEqual(
			(await read()).files.map((f) => [f.path, f.local]),
			[
				["GLOSSARY.md", "modified"],
				["docs/adr/first.md", "deleted"],
				["docs/research/new [1].md", "added"],
			],
		);
		assert.match((await read("docs/adr/first.md")).patch!, /-# Previous/);
		assert.match((await read("GLOSSARY.md")).patch!, /\+# Staged/);
		assert.match((await read("docs/research/new [1].md")).patch!, /\+# New/);
		assert.deepEqual(git("status", "--porcelain"), before);
		git("rm", "--cached", "-fq", "module/GLOSSARY.md");
		assert.match((await read("GLOSSARY.md")).patch!, /\+# Staged/);
		await symlink(join(home, "GLOSSARY.md"), join(source, "docs/adr/link.md"));
		await write("docs/adr/large.md", "x".repeat(1024 * 1024 + 1));
		await write("docs/adr/binary.md", "a\0b");
		for (const path of [
			"../GLOSSARY.md",
			"docs/adr/link.md",
			"docs/private.md",
			"docs/research/ignored.md",
			"docs/adr/binary.md",
			"docs/adr/large.md",
		])
			await assert.rejects(read(path));
	},
);

it("chooses the first real heading and keeps an ADR number once", () => {
	const adr = "docs/adr/0012-order-status.md";
	assert.equal(fileTitle(adr, "---\nid: 9\n---\n```sh\n# ignored\n```\n## **Order** status"), "0012 · Order status");
	assert.equal(fileTitle(adr, "# ADR 12: Order status"), "0012 · Order status");
	assert.equal(fileTitle(adr), "0012 · Order status");
	assert.equal(fileTitle("docs/research/checkout-rules.md", "Choices\n=======\n"), "Choices");
	assert.equal(fileTitle("docs/research/checkout-rules.md"), "Checkout rules");
});
