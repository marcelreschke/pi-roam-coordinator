import {
	imageLinks,
	Markdown,
	type MarkdownLinkProps,
	markdownComponents,
} from "@earendil-works/elanor-markdown/react";
import { Button } from "@earendil-works/elanor-react";
import { type SessionId, uuidv7 } from "@earendil-works/pi-roam/v1";
import { type Access, useAction, useMe, useMessages, usePageSlot, useThing } from "@earendil-works/pi-roam/v1/web";
import { useNearestDefaults } from "@earendil-works/pi-roam/v1/web/sessions";
import { useEffect, useRef, useState } from "react";
import { CoordinatorKind, type Knowledge, type KnowledgeFile } from "./contract.ts";
import styles from "./library.module.css";
import { messages } from "./messages.ts";
import type { PanelProps } from "./panel.tsx";
import type { Route } from "./route.ts";
import { Folds, LibraryOpen, Reading } from "./slots.ts";

type Configure = Access<typeof CoordinatorKind.contract, "configure">;
type Source = { group: string; repo?: string; thread?: SessionId; label: string; key: string; online: boolean };
type Selection = { source: Source; path: string };

export function Library({ route, coordinator, workspace, held, threads, query }: PanelProps & { query: string }) {
	const { t } = useMessages(messages);
	const me = useMe();
	const nearest = useNearestDefaults(workspace);
	const location = nearest.kind === "ready" ? nearest.defaults?.location : undefined;
	const owner = me?.kind === "person" && me.owner;
	const hold = useThing(CoordinatorKind, workspace, owner ? coordinator : undefined, ["entries"] as const);
	if (hold.kind !== "ready" || !held.data.session) return null;
	const api = hold.held.can.configure;
	const entries = hold.held.data.entries;
	if (!api) return null;
	const sources: Source[] = [];
	const seen = new Set<string>();

	const repos = entries.length
		? entries
		: location?.kind === "folder"
			? [{ ...location.location, name: undefined }]
			: [];
	for (const repo of repos) {
		const label = repo.name ?? t("defaultFolder");
		const location = JSON.stringify([repo.machine, repo.folder ?? repo.name]);
		if (seen.has(location)) continue;
		seen.add(location);
		let groupKey = preferenceKey(location);
		while (sources.some((s) => s.group === groupKey)) groupKey += ".";
		const key = JSON.stringify(repo);
		sources.push({ group: groupKey, key, label, repo: repo.name, online: !repo.folder });
		if (threads.kind !== "ready") continue;
		for (const group of threads.groups.values())
			for (const row of group) {
				const target = row.target;
				if (
					(row.resolved && row.mark !== "working") ||
					!target?.checkout ||
					target.source !== repo.folder ||
					target.machine !== repo.machine
				)
					continue;
				sources.push({
					group: groupKey,
					key: key + row.session,
					repo: repo.name,
					thread: row.session,
					label: `${label} · ${row.name}`,
					online: false,
				});
			}
	}
	if (!sources.length) return null;
	return (
		<Shelf
			key={
				workspace +
				sources
					.map((s) => s.key)
					.sort()
					.join()
			}
			api={api}
			route={route}
			workspace={workspace}
			sources={sources}
			query={query}
		/>
	);
}

function Shelf({
	api,
	sources,
	query,
	route,
	workspace,
}: {
	api: Configure;
	sources: Source[];
	query: string;
	route: Route;
	workspace: string;
}) {
	const { t } = useMessages(messages);
	const [open, change] = usePageSlot(LibraryOpen, workspace);
	const show = open || !!query;
	const [generation, refresh] = useState(0);
	const [recent, remember] = usePageSlot(Reading, workspace);
	const id = route.value.kind === "context" ? route.value.file : undefined;
	const reading = recent.find((r) => r.id === id);
	const source = reading && sources.find((s) => s.key === reading.key);
	const selected = reading && source ? { source, path: reading.path } : undefined;
	function select({ source, path }: Selection) {
		const id = uuidv7();
		remember((before) => [{ id, key: source.key, path }, ...before.slice(0, 19)]);
		route.go({ kind: "context", file: id });
	}
	return (
		<section className={styles.library}>
			<div className={styles.bar}>
				{selected ? (
					<h3>{t("knowledge")}</h3>
				) : (
					<button
						data-library=""
						className={styles.fold}
						type="button"
						aria-expanded={show}
						disabled={!!query}
						onClick={() => change(!open)}
					>
						{t("knowledge")} · {t("repositoryCount", sources.filter((s) => !s.thread).length)}
					</button>
				)}
				{(show || selected) && (
					<Button hierarchy="tertiary" onClick={() => refresh(generation + 1)}>
						{t("refresh")}
					</Button>
				)}
			</div>
			{selected ? (
				<Reader
					select={select}
					key={`${id}:${generation}`}
					api={api}
					selected={selected}
					close={() => {
						route.go({ kind: "context" });
					}}
				/>
			) : (
				show && (
					<Index
						workspace={workspace}
						key={generation}
						api={api}
						sources={sources}
						query={query}
						select={select}
					/>
				)
			)}
		</section>
	);
}

// A stable device-local preference key, not a credential. Never put a private name in browser storage.
function preferenceKey(value: string) {
	let key = 0;
	for (const c of value) key = (Math.imul(key, 31) + c.charCodeAt(0)) | 0;
	return key.toString(36);
}

type IndexProps = {
	api: Configure;
	sources: Source[];
	workspace: string;
	query: string;
	select: (s: Selection) => void;
};
function Index({ api, sources, workspace, query, select }: IndexProps) {
	const { t } = useMessages(messages);
	const [folds, save] = usePageSlot(Folds, workspace);
	function toggle(key: string, open: boolean) {
		save((before) => [...before.filter((k) => k !== key && k !== `!${key}`), open ? key : `!${key}`]);
	}
	const { overlap } = useAction(api);
	const [data, setData] = useState(new Map<string, Knowledge | null>());
	// The parent remounts this index when a checkout comes or goes, not on thread activity.
	const [initial] = useState(sources);
	const searching = !!query;
	const requested = useRef(new Map<string, boolean>());
	useEffect(() => {
		let active = true;
		const queue = initial.filter((s) => !s.online).sort((a, b) => Number(!!a.thread) - Number(!!b.thread));
		async function worker() {
			while (active) {
				const source = queue.shift();
				if (!source) return;
				const { repo, thread, key, group } = source;
				const titles = searching || folds.includes(group);
				const previous = requested.current.get(key);
				if (previous || previous === titles) continue;
				requested.current.set(key, titles);
				const answer = await overlap((ctx) => api.knowledge({ repo, thread, titles }, ctx));
				// A later expansion can overtake its count-only request.
				if (requested.current.get(key) === titles)
					setData((before) => new Map(before).set(key, answer.kind === "done" ? answer.value : null));
			}
		}
		void worker();
		void worker();
		return () => {
			active = false;
		};
	}, [initial, folds, searching, api, overlap]);
	const sections = sources
		.filter((s) => !s.thread)
		.map((root) => {
			const copies = sources.filter((s) => s.group === root.group);
			const expanded = searching || folds.includes(root.group);
			const files = copies.flatMap((s) => data.get(s.key)?.files ?? []);
			const busy = copies.some((s) => !s.online && !data.has(s.key));
			const count = new Set(files.map((f) => f.path)).size;
			const label = [
				root.label,
				busy
					? t("reading")
					: root.online
						? t("repoOnline")
						: data.get(root.key) === null
							? t("readFailed")
							: t("fileCount", count),
				files.some((f) => f.local) ? t("uncommitted") : null,
			]
				.filter(Boolean)
				.join(" · ");
			const bodies = expanded
				? copies.map((source) => {
						const result = data.get(source.key);
						const label = [source.label, result?.branch].filter(Boolean).join(" · ");
						if (!result)
							return source.thread && result === null ? (
								<div className={styles.meta} key={source.key}>
									{label} · {t("readFailed")}
								</div>
							) : null;
						if (result.files.some((file) => file.title === undefined))
							return (
								<div className={styles.meta} key={source.key}>
									{t("reading")}
								</div>
							);
						const matches = result.files.filter((file) =>
							`${label} ${file.path} ${file.title}`.toLowerCase().includes(query),
						);
						if (!matches.length) return null;
						return (
							<Files
								matches={matches}
								key={source.key}
								source={source}
								result={result}
								query={query}
								folds={folds}
								toggle={toggle}
								select={select}
							/>
						);
					})
				: [];
			if (query && !busy && !bodies.some(Boolean)) return null;
			return (
				<section key={root.key}>
					<button
						type="button"
						data-library-repo=""
						className={styles.fold}
						aria-expanded={expanded}
						disabled={root.online || searching}
						onClick={() => toggle(root.group, !expanded)}
					>
						{label}
					</button>
					{bodies}
				</section>
			);
		});
	return (
		<>
			{sections}
			{query && !sections.some(Boolean) && <div className={styles.meta}>{t("noMatches")}</div>}
		</>
	);
}
function Files({
	matches,
	result,
	source,
	query,
	folds,
	toggle,
	select,
}: {
	result: Knowledge;
	matches: KnowledgeFile[];
	source: Source;
	query: string;
	folds: string[];
	toggle: (key: string, open: boolean) => void;
	select: IndexProps["select"];
}) {
	const { t } = useMessages(messages);
	const label = [source.label, result.branch].filter(Boolean).join(" · ");

	return (
		<section className={styles.section}>
			<div className={styles.meta}>{source.thread ? label : result.branch}</div>
			{(["glossaries", "adrs", "research"] as const).map((kind) => {
				const group = matches.filter((file) => category(file.path) === kind);
				if (!group.length) return null;
				group.sort((a, b) => Number(!!(b.local || b.difference)) - Number(!!(a.local || a.difference)));
				const pref = `${source.group}:${source.thread ?? ""}:${kind}`;
				const open = !!query || folds.includes(pref) || (group.length <= 4 && !folds.includes(`!${pref}`));
				return (
					<div key={kind}>
						<button
							className={styles.fold}
							type="button"
							aria-expanded={open}
							disabled={!!query}
							onClick={() => toggle(pref, !open)}
						>
							{t(kind)} · {group.length}
						</button>
						{open &&
							group.map((file) => (
								<button
									type="button"
									className={styles.file}
									key={file.path}
									data-knowledge={file.path}
									onClick={(event) => {
										event.currentTarget
											.closest("[data-coordinator-context]")
											?.scrollIntoView({ block: "start" });
										select({ source, path: file.path });
									}}
								>
									<span>{file.title}</span>
									<code>{file.path}</code>
									<Status file={file} base={result.base} />
								</button>
							))}
					</div>
				);
			})}
		</section>
	);
}

function category(path: string) {
	return /GLOSSARY(-MAP)?\.md$/.test(path) ? "glossaries" : path.includes("docs/adr/") ? "adrs" : "research";
}
function Status({ file, base }: { file: KnowledgeFile; base: string }) {
	const { t } = useMessages(messages);
	const status = file.local ?? file.difference;
	if (!status) return null;
	return (
		<span className={styles.meta}>
			{t(status)} · {file.local ? t("uncommitted") : `${t("compared")} ${base}`}
		</span>
	);
}
const tasks = { ticked: new Map<number, boolean>(), onChange: () => {} };
function Reader({
	api,
	selected,
	close,
	select,
}: {
	api: Configure;
	selected: Selection;
	close: () => void;
	select: (s: Selection) => void;
}) {
	const { t } = useMessages(messages);
	const {
		source: { repo, thread, label },
		path,
	} = selected;
	const { run, error } = useAction(api);
	const [result, set] = useState<Knowledge>();
	useEffect(() => {
		void run((ctx) => api.knowledge({ repo, thread, path }, ctx)).then((answer) => {
			if (answer.kind === "done") set(answer.value);
		});
	}, [run, api, repo, thread, path]);
	return (
		<article className={`${styles.section} ${styles.reader}`} data-knowledge-reader="">
			<Button hierarchy="tertiary" onClick={close}>
				← {t("back")}
			</Button>
			<h4>
				{label}
				{result && ` · ${result.branch}`}
			</h4>
			<code>{path}</code>
			{result ? (
				<>
					<Status file={result.files[0]!} base={result.base} />
					{result.text !== undefined && (
						<Markdown
							text={result.text}
							components={{
								...imageLinks,
								link: (props: MarkdownLinkProps) => {
									if (props.target.kind === "local" && path.endsWith("GLOSSARY-MAP.md")) {
										const relative =
											path.slice(0, path.lastIndexOf("/") + 1) + props.target.raw.replace(/^\.\//, "");
										const file = result.files.find(
											(f) => f.path === relative && f.path.endsWith("GLOSSARY.md"),
										);
										if (file)
											return (
												<button
													type="button"
													className={styles.reference}
													data-glossary-link=""
													onClick={() => select({ source: selected.source, path: file.path })}
												>
													{props.children}
												</button>
											);
									}
									return <markdownComponents.link {...props} />;
								},
							}}
							tasks={tasks}
						/>
					)}
					{result.patch && (
						<details>
							<summary>
								{t("compared")} {result.base}
							</summary>
							<Comparison patch={result.patch} />
						</details>
					)}
					{result.localPatch && (
						<details>
							<summary>{t("uncommitted")} · HEAD</summary>
							<Comparison patch={result.localPatch} />
						</details>
					)}
				</>
			) : (
				<div className={styles.meta}>{t(error ? "readFailed" : "reading")}</div>
			)}
		</article>
	);
}

function Comparison({ patch }: { patch: string }) {
	const lines = patch.replace(/\n$/, "").split("\n");
	const start = lines.findIndex((line) => line.startsWith("+++ "));
	return (
		<pre className={styles.diff}>
			{lines
				.slice(start + 1)
				.filter((line, i) => !(i === 0 && line.startsWith("@@")))
				.map((line, i) =>
					line.startsWith("@@") ? (
						<span key={`${i}:${line[0]}`} className={styles.meta}>
							…
						</span>
					) : (
						<span key={`${i}:${line[0]}`} data-change={line[0]}>
							{line}
							{"\n"}
						</span>
					),
				)}
		</pre>
	);
}
