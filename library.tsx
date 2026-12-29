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
import { useEffect, useState } from "react";
import { CoordinatorKind, type Knowledge, type KnowledgeFile } from "./contract.ts";
import styles from "./library.module.css";
import { messages } from "./messages.ts";
import type { PanelProps } from "./panel.tsx";
import type { Route } from "./route.ts";
import { Reading } from "./slots.ts";

type Configure = Access<typeof CoordinatorKind.contract, "configure">;
type Source = { repo?: string; thread?: SessionId; label: string; key: string; online: boolean };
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

	const repos = entries.length
		? entries
		: location?.kind === "folder"
			? [{ ...location.location, name: undefined }]
			: [];
	for (const repo of repos) {
		const label = repo.name ?? t("defaultFolder");
		const key = JSON.stringify(repo);
		sources.push({ key, label, repo: repo.name, online: !repo.folder });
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
				<h3>{t("knowledge")}</h3>
				<Button hierarchy="tertiary" onClick={() => refresh(generation + 1)}>
					{t("refresh")}
				</Button>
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
				<Index key={generation} api={api} sources={sources} query={query} select={select} />
			)}
		</section>
	);
}

function Index({
	api,
	sources,
	query,
	select,
}: {
	api: Configure;
	sources: Source[];
	query: string;
	select: (s: Selection) => void;
}) {
	const { t } = useMessages(messages);
	const { overlap } = useAction(api);
	const [data, setData] = useState(new Map<string, Knowledge | null>());
	// Shelf remounts when the set of connected sources changes, but not when threads reorder.
	const [initial] = useState(sources);
	useEffect(() => {
		let active = true;
		// Read the connected repos before their thread variants. At most two scans at a time.
		const queue = initial.filter((s) => !s.online).sort((a, b) => Number(!!a.thread) - Number(!!b.thread));
		async function worker() {
			while (active) {
				const next = queue.shift();
				if (!next) return;
				const { repo, thread, key } = next;
				const answer = await overlap((ctx) => api.knowledge({ repo, thread }, ctx));
				if (active) setData((before) => new Map(before).set(key, answer.kind === "done" ? answer.value : null));
			}
		}
		void worker();
		void worker();
		return () => {
			active = false;
		};
	}, [api, initial, overlap]);
	const pending = sources.some((s) => !s.online && !data.has(s.key));
	const sections = sources.map((source) => {
		const result = data.get(source.key);
		const label = [source.label, result?.branch].filter(Boolean).join(" · ");
		if (!result)
			return query ? null : (
				<div className={styles.meta} key={source.key}>
					{label} · {t(source.online ? "repoOnline" : result === null ? "readFailed" : "reading")}
				</div>
			);
		const files = result.files.filter((file) => `${label} ${file.path}`.toLowerCase().includes(query));
		if (!files.length && (query || source.thread)) return null;
		return (
			<section key={source.key} className={styles.section}>
				<h4>{label}</h4>
				{!files.length && <div className={styles.meta}>{t("noKnowledge")}</div>}
				{(["glossaries", "adrs", "research"] as const).map((kind) => {
					const group = files.filter((f) => category(f.path) === kind);
					if (!group.length) return null;
					group.sort((a, b) => Number(!!(b.local || b.difference)) - Number(!!(a.local || a.difference)));
					return (
						<details key={kind + !!query} open={!!query || group.length <= 4}>
							<summary>
								{t(kind)} · {group.length}
								{!query && group.length > 4 && group.some((f) => f.local) ? ` · ${t("uncommitted")}` : ""}
							</summary>
							{group.map((file) => (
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
									<code>{file.path}</code>
									<Status file={file} base={result.base} />
								</button>
							))}
						</details>
					);
				})}
			</section>
		);
	});
	return (
		<>
			{sections}
			{query && !sections.some(Boolean) && <div className={styles.meta}>{t(pending ? "reading" : "noMatches")}</div>}
		</>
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
		<article className={styles.section} data-knowledge-reader="">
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
					{result.patch && (
						<details open={result.text === undefined}>
							<summary>
								{t("compared")} {result.base}
							</summary>
							<pre>{result.patch}</pre>
						</details>
					)}
					{result.localPatch && (
						<details>
							<summary>{t("uncommitted")} · HEAD</summary>
							<pre>{result.localPatch}</pre>
						</details>
					)}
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
				</>
			) : (
				<div className={styles.meta}>{t(error ? "readFailed" : "reading")}</div>
			)}
		</article>
	);
}
