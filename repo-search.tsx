// A catalog is requested only when the owner opens this picker. A choice, not a search, starts a clone.
import { Button, Input } from "@earendil-works/elanor-react";
import { appendedPath, type FolderPath, lastName, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import {
	type Access,
	CloudIcon,
	ErrorLine,
	FolderIcon,
	RowList,
	useAction,
	useMe,
	useMessages,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { LocationPicker } from "@earendil-works/pi-roam/v1/web/sessions";
import { useEffect, useState } from "react";
import styles from "./app.module.css";
import {
	type Catalog,
	type Checkout,
	type CoordinatorKind,
	type Entry,
	PURPOSE_MAX,
	REPO_NAME_MAX,
} from "./contract.ts";
import { messages } from "./messages.ts";

type Configure = Access<typeof CoordinatorKind.contract, "configure">;
type Candidate = { github?: string; description: string; main?: string; copies: Checkout[] };
function candidates({ remote, local }: Catalog) {
	const result = new Map<string, Candidate>();
	for (const repo of remote) result.set(repo.github.toLowerCase(), { ...repo, copies: [] });
	for (const copy of local) {
		const key = copy.github?.toLowerCase() ?? copy.group;
		const item = result.get(key) ?? {
			github: copy.github,
			main: copy.main,
			description: "",
			copies: [] as Checkout[],
		};
		item.copies.push(copy);
		result.set(key, item);
	}
	return [...result.values()].map((item) => {
		const primaries = new Set(item.copies.filter((c) => c.group === c.folder).map((c) => c.group));
		const copies = item.copies.filter((c) => c.group === c.folder || !primaries.has(c.group));
		return { ...item, copies: copies.sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0)) };
	});
}
function label(item: Candidate) {
	return item.github ?? lastName(item.copies[0]?.group ?? "");
}
function clean(text: string, max: number) {
	return text
		.replace(/[\r\n]+/g, " ")
		.trim()
		.slice(0, max)
		.trimEnd();
}
export function suggestedName(folder: string) {
	return clean(lastName(folder), REPO_NAME_MAX) || "default";
}
function fromCopy(machine: Entry["machine"], copy: Checkout, repo?: Candidate) {
	const { folder, branch, github, main } = copy;
	return {
		machine,
		folder,
		branch,
		github,
		main,
		name: suggestedName(github ?? folder),
		purpose: clean(repo?.description ?? "", PURPOSE_MAX),
	};
}
export function RepoSearch({
	workspace,
	configure,
	existing,
	rows,
	choose,
	cancel,
	pending,
}: {
	workspace: WorkspaceId;
	configure: Configure;
	existing?: Entry;
	rows: readonly Entry[];
	choose: (entry: Entry, newer?: Checkout) => void;
	cancel: () => void;
	pending: boolean;
}) {
	const { t } = useMessages(messages);
	const me = useMe();
	const owner = me?.kind === "person" && me.owner;
	const [catalog, setCatalog] = useState<Catalog>();
	const [search, setSearch] = useState("");
	const [selection, select] = useState<Candidate>();
	const loading = useAction(configure);
	const clone = useAction(configure);
	const [failed, setFailed] = useState(false);
	const busy = pending || clone.pending;
	const { run } = loading;
	useEffect(() => {
		if (!owner) return;
		void run((ctx) => configure.catalog({}, ctx)).then((result) => {
			if (result.kind === "done") setCatalog(result.value);
		});
	}, [run, owner, configure]);
	const items = catalog ? candidates(catalog) : [];
	const selected = existing?.github
		? (items.find((item) => item.github?.toLowerCase() === existing.github?.toLowerCase()) ?? {
				github: existing.github,
				description: existing.purpose,
				main: existing.main,
				copies: [],
			})
		: selection;
	function folder(location: Location) {
		const copy =
			catalog?.machine === location.machine ? catalog.local.find((c) => c.folder === location.folder) : undefined;
		choose(
			copy
				? fromCopy(
						location.machine,
						copy,
						items.find((item) => item.copies.some((other) => other.group === copy.group)),
					)
				: { ...location, name: suggestedName(location.folder), purpose: "" },
		);
	}
	function newer(copy: Checkout) {
		return copy.newer ? catalog?.local.find((c) => c.group === copy.folder && c.branch === copy.newer) : undefined;
	}
	function pick(item: Candidate) {
		const [copy] = item.copies;
		if (catalog && copy && copy.folder === copy.group && item.copies.length === 1)
			choose(fromCopy(catalog.machine, copy, item), newer(copy));
		else {
			setFailed(false);
			select(item);
		}
	}
	const matches = items.filter((item) =>
		[label(item), item.description, ...item.copies.map((c) => c.folder)]
			.join(" ")
			.toLowerCase()
			.includes(search.trim().toLowerCase()),
	);
	const github = selected?.github;
	async function download() {
		if (!github || !catalog) return;
		setFailed(false);
		const result = await clone.run((ctx) => configure.cloneRepo({ github, parent: catalog.parent }, ctx));
		if (result.kind === "done") choose(fromCopy(catalog.machine, result.value, selected));
		else if (result.kind === "failed") setFailed(true);
	}
	return (
		<div className={styles.repoEditor}>
			{!selected && owner ? (
				<Input
					autoFocus
					aria-label={t("repoSearch")}
					placeholder={t("repoSearch")}
					data-repo-search=""
					value={search}
					onValueChange={setSearch}
				/>
			) : null}
			{!owner ? (
				<span>{t("repoLocalOnly")}</span>
			) : !catalog && !loading.error ? (
				<output>{t("repoLoading")}</output>
			) : null}
			<ErrorLine text={loading.error} />
			{catalog && catalog.status !== "ok" ? (
				<span className={styles.repoPath}>
					{t(
						catalog.status === "missing"
							? "repoMissing"
							: catalog.status === "signedOut"
								? "repoSignedOut"
								: "repoFailed",
					)}
				</span>
			) : null}
			{!selected && catalog ? (
				<div className={styles.repoResults}>
					{matches.length === 0
						? t("repoEmpty")
						: matches.map((item) => {
								const local = item.copies[0];
								const used = rows.some((row) =>
									item.github
										? row.github?.toLowerCase() === item.github.toLowerCase()
										: item.copies.some(
												(copy) => copy.folder === row.folder && row.machine === catalog.machine,
											),
								);
								return (
									<button
										key={item.github ?? local?.folder}
										type="button"
										className={styles.repoSummary}
										data-candidate={label(item)}
										disabled={busy || used}
										onClick={() => pick(item)}
									>
										{item.github ? <CloudIcon /> : <FolderIcon />}
										<span className={styles.repoDetails}>
											<strong>{label(item)}</strong>
											{item.description ? (
												<span className={styles.repoPath}>{item.description}</span>
											) : !item.github && local ? (
												<span className={styles.repoPath}>
													<LocationPicker
														workspace={workspace}
														value={{ machine: catalog.machine, folder: local.folder }}
														look="row"
													/>
												</span>
											) : null}
										</span>
										{used ? (
											<span>{t("repoAlready")}</span>
										) : local ? (
											<span className={styles.repoPath}>{t("repoLocal")}</span>
										) : null}
									</button>
								);
							})}
				</div>
			) : null}
			{selected && catalog ? (
				<>
					<strong>{label(selected)}</strong>
					{selected.copies.length ? (
						<>
							<span className={styles.repoPath}>{t("repoPick")}</span>
							<CheckoutList
								workspace={workspace}
								machine={catalog.machine}
								copies={selected.copies}
								busy={busy}
								select={(copy) => choose(fromCopy(catalog.machine, copy, selected), newer(copy))}
							/>
						</>
					) : github ? (
						<>
							<span className={styles.repoPath}>{t("repoNoCopy")}</span>
							<button
								type="button"
								data-clone=""
								disabled={busy || catalog.status !== "ok"}
								className={styles.repoSummary}
								onClick={() => void download()}
							>
								<FolderIcon />
								<span className={styles.repoDetails}>
									<strong>{t(clone.pending ? "repoCloning" : "repoClone")}</strong>
									<span className={styles.repoPath}>
										<LocationPicker
											workspace={workspace}
											value={{
												machine: catalog.machine,
												folder: appendedPath(catalog.parent, lastName(github))! as FolderPath,
											}}
											look="row"
										/>
									</span>
								</span>
							</button>
							{clone.pending ? <progress aria-label={t("repoCloning")} /> : null}
							{failed ? (
								<div role="alert" data-clone-failed="">
									{t("repoCloneError")}
								</div>
							) : null}
							{!existing ? (
								<button
									type="button"
									className={styles.repoSummary}
									data-online=""
									disabled={busy}
									onClick={() =>
										choose({
											machine: catalog.machine,
											github,
											main: selected.main,
											name: suggestedName(github),
											purpose: clean(selected.description, PURPOSE_MAX),
										})
									}
								>
									<CloudIcon />
									<span className={styles.repoDetails}>
										<strong>{t("repoOnline")}</strong>
										<span className={styles.repoPath}>{t("repoOnlineNote")}</span>
									</span>
								</button>
							) : null}
						</>
					) : null}
				</>
			) : null}
			{!selected ? (
				<RowList>
					<ValueRow
						label={t("repoOther")}
						control={
							<LocationPicker
								workspace={workspace}
								look="row"
								empty={messages.message("repoChoose")}
								value={null}
								onChange={busy ? undefined : folder}
							/>
						}
					/>
				</RowList>
			) : null}
			<div className={styles.repoActions}>
				{selection ? (
					<Button hierarchy="tertiary" disabled={busy} onClick={() => select(undefined)}>
						{t("repoBack")}
					</Button>
				) : null}
				<Button hierarchy="secondary" data-cancel-search="" disabled={busy} onClick={cancel}>
					{t("repoCancel")}
				</Button>
			</div>
		</div>
	);
}

export function CheckoutList({
	current,
	workspace,
	machine,
	copies,
	busy,
	select,
}: {
	workspace: WorkspaceId;
	machine: Entry["machine"];
	copies: Checkout[];
	current?: string;
	busy: boolean;
	select: (copy: Checkout) => void;
}) {
	const { t } = useMessages(messages);
	return (
		<div className={styles.repoResults}>
			{copies.map((copy) => (
				<button
					type="button"
					key={copy.folder}
					className={styles.repoSummary}
					aria-current={copy.folder === current ? true : undefined}
					data-linked={copy.group !== copy.folder ? "" : undefined}
					data-checkout={copy.branch ?? "HEAD"}
					disabled={busy}
					onClick={() => select(copy)}
				>
					<FolderIcon />
					<span className={styles.repoDetails}>
						<span className={styles.repoTitle}>
							<strong>{copy.branch ?? "HEAD"}</strong>
							{copy.folder === current ? <span className={styles.repoDefault}>{t("repoInUse")}</span> : null}
						</span>
						{copy.timestamp !== undefined ? (
							<span className={styles.repoPath}>
								{new Date(copy.timestamp * 1000).toLocaleDateString(undefined, {
									year: "numeric",
									month: "short",
									day: "numeric",
								})}
								{copy.ahead && copy.main ? ` · ${t("repoAhead", copy.ahead, copy.main)}` : null}
							</span>
						) : null}
						<span className={styles.repoPath}>
							<LocationPicker
								workspace={workspace}
								value={{ machine: machine, folder: copy.folder }}
								look="row"
							/>
						</span>
					</span>
				</button>
			))}
		</div>
	);
}
