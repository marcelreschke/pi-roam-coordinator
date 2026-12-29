// A fresh, read-only view of a connected checkout. Never take a folder, revision or pathspec from the page.
import { appendedPath, BACKGROUND_CONTEXT, type Context, type FolderPath } from "@earendil-works/pi-roam/v1";
import type { MachineHost } from "@earendil-works/pi-roam/v1/server/environments";
import type { Knowledge, KnowledgeFile } from "./contract.ts";

const LIMIT = 1024 * 1024;
const patterns = ["**/GLOSSARY.md", "**/GLOSSARY-MAP.md", "**/docs/adr/**/*.md", "**/docs/research/**/*.md"].map(
	(p) => `:(glob)${p}`,
);
function allowed(path: string) {
	return (
		!/[\\:\p{Cc}]/u.test(path) &&
		path.split("/").every((part) => part && !part.startsWith(".") && part !== "node_modules") &&
		/(?:^|\/)(?:GLOSSARY(?:-MAP)?\.md|docs\/(?:adr|research)\/.+\.md)$/.test(path)
	);
}
function fail(): never {
	throw Error("Knowledge unavailable");
}

// ATX and Setext headings outside front matter and fenced examples. Keep ADR ids searchable.
export function fileTitle(path: string, text = "") {
	const stem = path.slice(path.lastIndexOf("/") + 1, -3);
	const adr = /(?:^|\/)docs\/adr\//.test(path) ? stem.match(/^(?:adr[-_ ]?)?(\d+)(?=[^0-9]|$)/i)?.[1] : undefined;
	let previous = "",
		heading = "",
		fence = "";
	const lines = text.replace(/^---\r?\n[\s\S]*?\n(?:---|\.\.\.)[ \t]*\r?\n/, "").split(/\r?\n/);
	for (const line of lines) {
		const marker = line.match(/^ {0,3}(`{3,}|~{3,})/)?.[1];
		if (fence) {
			if (marker?.startsWith(fence) && line.trim() === marker) fence = "";
			continue;
		}
		if (marker) {
			fence = marker;
			previous = "";
			continue;
		}
		const atx = line.match(/^ {0,3}#{1,6}\s+(.+)/);
		if (atx) {
			heading = atx[1]!.replace(/\s+#+\s*$/, "");
			break;
		}
		if (previous && /^ {0,3}(?:=+|-+)\s*$/.test(line)) {
			heading = previous;
			break;
		}
		previous = line.trim();
	}
	const title =
		heading
			.slice(0, 320)
			.replace(/!?\[([^\]]+)\]\([^)]*\)/g, "$1")
			.replace(/[*`]/g, "")
			.trim() || stem.replace(/[-_]+/g, " ").trim();
	if (!adr) return title.charAt(0).toUpperCase() + title.slice(1);
	const rest = title.replace(new RegExp(`^(?:adr[ _-]*)?0*${Number(adr)}(?:[ .:–—_-]+|$)`, "i"), "");
	return rest ? `${adr} · ${rest.charAt(0).toUpperCase() + rest.slice(1)}` : adr;
}

export async function knowledge(
	host: MachineHost,
	source: FolderPath,
	checkout: FolderPath | undefined,
	main: string | undefined,
	path: string | undefined,
	ctx: Context,
	titles = false,
): Promise<Knowledge> {
	const { env } = host;
	async function canonical(folder: string) {
		const real = await env.canonicalPath(folder, ctx);
		if (!real.ok || real.value !== folder) fail();
	}
	await canonical(source);
	async function git(cwd: string, args: string[], optional = false) {
		let out = "";
		const result = await env.exec(
			["git", "--no-optional-locks", "-c", "core.fsmonitor=false", ...args],
			{
				cwd,
				timeout: 10,
				env: { GIT_NO_LAZY_FETCH: "1", GIT_TERMINAL_PROMPT: "0" },
				onOutput: (s, _, meta) => {
					if (meta.stream === "stdout" && out.length <= LIMIT * 2) out += s;
				},
			},
			ctx,
		);
		if (out.length > LIMIT * 2) fail();
		if (!result.ok || result.value.exitCode !== 0) {
			if (optional) return "";
			fail();
		}
		return out;
	}
	const rev = async (cwd: string, ref: string) =>
		(await git(cwd, ["rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`], true)).trim();
	let cwd: string = source;
	if (checkout) {
		await canonical(checkout);
		const common = (folder: string) => git(folder, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
		if ((await common(source)) !== (await common(checkout))) fail();
		const prefix = (await git(source, ["rev-parse", "--show-prefix"])).trimEnd();
		cwd = prefix ? appendedPath(checkout, prefix)! : checkout;
		await canonical(cwd);
	}
	const head = await rev(cwd, "HEAD");
	const branch = (await git(cwd, ["symbolic-ref", "--short", "-q", "HEAD"], true)).trim() || head.slice(0, 8);
	let base = "",
		commit = "";
	for (const name of new Set(main ? [main] : ["main", "master"])) {
		for (const ref of [`refs/heads/${name}`, `refs/remotes/origin/${name}`]) {
			commit = await rev(source, ref);
			if (commit) {
				base = ref.replace(/^refs\/(heads|remotes)\//, "");
				break;
			}
		}
		if (commit) break;
	}
	if (!commit) {
		commit = checkout ? await rev(source, "HEAD") : head;
		base = commit.slice(0, 8) || branch;
	}
	const names = (text: string) => text.split("\0").filter(allowed);
	const files = new Set(names(await git(cwd, ["ls-files", "--cached", "-z", "--", ...patterns])));
	const added = names(await git(cwd, ["ls-files", "--others", "--exclude-standard", "-z", "--", ...patterns]));
	const diff = ["diff", "--relative", "--no-ext-diff", "--no-textconv", "--no-renames", "--no-color"];
	async function changes(id: string) {
		const result = new Map<string, KnowledgeFile["local"]>();
		if (id) {
			const fields = (await git(cwd, [...diff, "--name-status", "-z", id, "--", ...patterns])).split("\0");
			for (let i = 0; i + 1 < fields.length; i += 2) {
				const name = fields[i + 1]!;
				if (allowed(name))
					result.set(name, fields[i] === "D" ? "deleted" : fields[i] === "A" ? "added" : "modified");
			}
		} else for (const file of files) result.set(file, "added");
		for (const file of added) result.set(file, result.has(file) ? "modified" : "added");
		return result;
	}
	const local = await changes(head);
	const difference = head === commit ? local : await changes(commit);
	const rows = [...new Set([...files, ...local.keys(), ...difference.keys()])]
		.sort()
		.map((path) => ({ path, local: local.get(path), difference: difference.get(path) }));
	async function readFile(row: KnowledgeFile) {
		let text: string | undefined;
		const full = appendedPath(cwd, row.path)!;
		const info = await env.fileInfo(full, ctx);
		if (info.ok) {
			if (info.value.kind !== "file") fail();
			await canonical(full);
			const reader = await env.openBinaryReader(full, { noFollow: true }, ctx);
			if (!reader.ok) fail();
			try {
				const stat = await reader.value.info(ctx);
				if (!stat.ok || stat.value.size > LIMIT) fail();
				const bytes = await reader.value.read(0, stat.value.size, ctx);
				if (!bytes.ok || bytes.value.includes(0)) fail();
				text = new TextDecoder("utf-8", { fatal: true }).decode(bytes.value);
			} finally {
				await reader.value.close(BACKGROUND_CONTEXT);
			}
		} else if (info.error.code !== "not_found" || (row.local !== "deleted" && row.difference !== "deleted")) fail();
		return text;
	}
	if (!path) {
		const listed: KnowledgeFile[] = checkout ? rows.filter((file) => file.local || file.difference) : rows;
		if (titles)
			for (const file of listed) {
				ctx.abortSignal?.throwIfAborted();
				// One unreadable file must not hide its siblings. Recheck access again on open.
				const body = await readFile(file).catch(() => undefined);
				file.title = fileTitle(file.path, body);
			}
		return { branch, base, files: listed };
	}
	const row = rows.find((f) => f.path === path);
	if (!row) fail();
	const text = await readFile(row);
	async function patch(id: string, kind: KnowledgeFile["local"]) {
		if (!kind) return;
		// A file removed from the index but recreated on disk is invisible to git diff.
		if (kind === "modified" && added.includes(row!.path)) {
			const previous = await git(cwd, ["cat-file", "blob", `${id}:./${path}`]);
			if (previous === text) return undefined;
			return `--- ${path}\n+++ ${path}\n${previous.replace(/\n$/, "").replace(/^/gm, "-")}\n${(text ?? "").replace(/\n$/, "").replace(/^/gm, "+")}`;
		}
		if (kind === "added") return `+++ ${path}\n${(text ?? "").replace(/\n$/, "").replace(/^/gm, "+")}`;
		return git(cwd, [...diff, id, "--", `:(literal)${path}`]);
	}
	return {
		branch,
		base,
		files: path.endsWith("GLOSSARY-MAP.md") ? [row, ...rows.filter((f) => f.path.endsWith("GLOSSARY.md"))] : [row],
		text,
		patch: await patch(commit, row.difference),
		localPatch: commit === head ? undefined : await patch(head, row.local),
	};
}
