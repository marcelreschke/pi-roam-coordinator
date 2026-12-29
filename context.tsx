// Context keeps read-only repository files separate from the results shared in the workspace.

import { Button, IconButton, Input } from "@earendil-works/elanor-react";
import type { ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { type SelectionRow, sessionOf } from "@earendil-works/pi-roam/v1";
import { DocumentKind } from "@earendil-works/pi-roam/v1/markdown-documents";
import {
	AddIcon,
	AddThing,
	ErrorLine,
	useAction,
	useKindIcon,
	useLinks,
	useMessages,
	usePageSlot,
	useSelection,
	useSheet,
	useTargetNames,
} from "@earendil-works/pi-roam/v1/web";
import { panesOf } from "@earendil-works/pi-roam/v1/web/layout";
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import { useEffect, useState } from "react";
import styles from "./app.module.css";
import { Results } from "./contract.ts";
import { resultLink } from "./embedded.ts";
import { HoldState } from "./hold-state.tsx";
import { Library } from "./library.tsx";
import { useMayMakeIn } from "./makes.ts";
import { messages } from "./messages.ts";
import type { PanelProps } from "./panel.tsx";
import { RECENT_MS, Reading, RecentResults, ResultsOpen, ResultTabs, thingOf } from "./slots.ts";

export function ContextTab(props: PanelProps) {
	const { workspace, threads } = props;
	const { t } = useMessages(messages);
	const [search, setSearch] = useState("");
	const query = search.trim().toLowerCase();
	const results = useSelection(Results, { workspace });
	const names = useTargetNames({ workspaces: results.kind === "ready" ? results.rows.map((row) => row.parent) : [] });
	const action = useAction();
	const [tabs] = usePageSlot(ResultTabs, workspace);
	const [recent] = usePageSlot(RecentResults, workspace);
	const [expanded, expand] = usePageSlot(ResultsOpen, workspace);
	const cutoff = Date.now() - RECENT_MS;
	const keep = new Set([
		...panesOf(tabs).flatMap((id) => thingOf(id) ?? []),
		...recent.filter((e) => e.at > cutoff).map((e) => e.thing),
	]);
	const [readings] = usePageSlot(Reading, workspace);
	const file = props.route.value.kind === "context" ? props.route.value.file : undefined;
	const reading = readings.some((item) => item.id === file);
	// Do not lose a recent or open result just because it falls outside the first page.
	const loaded = new Set(results.kind === "ready" ? results.rows.map((row) => row.row) : []);
	const missing = [...keep].some((id) => !loaded.has(id));
	useEffect(() => {
		if (
			(query || missing || expanded) &&
			results.kind === "ready" &&
			results.moreAfter &&
			!action.pending &&
			!action.error
		)
			void action.run((ctx) => results.more(ctx));
	}, [query, missing, expanded, results, action]);
	if (results.kind !== "ready") return <HoldState hold={results} />;
	const resolved = new Set(
		threads.kind === "ready"
			? threads.groups
					.get("resolved")
					?.filter((row) => row.resolved)
					.map((row) => row.session)
			: [],
	);
	const rows = results.rows.filter((row) =>
		[row.name, names.workspaces.get(row.parent)?.name].some((value) => value?.toLowerCase().includes(query)),
	);
	function render(row: SelectionRow<ThingId>) {
		return (
			<ResultRow
				key={row.row}
				workspace={workspace}
				row={row}
				from={row.parent === workspace ? undefined : names.workspaces.get(row.parent)?.name}
			/>
		);
	}
	const active = rows.filter((row) => !resolved.has(sessionOf(row.parent)) || keep.has(row.row));
	const old = rows.filter((row) => resolved.has(sessionOf(row.parent)) && !keep.has(row.row));
	const visible = expanded || query ? active : active.filter((row, i) => i < 5 || keep.has(row.row));
	return (
		<div className={styles.groups} data-coordinator-context="">
			{!reading && (
				<>
					<Input
						data-context-search=""
						aria-label={t("contextSearch")}
						placeholder={t("contextSearch")}
						value={search}
						onValueChange={setSearch}
					/>

					<div className={styles.group}>
						<h3 className={styles.heading}>{t("created")}</h3>
						{visible.map(render)}
						{!query && (visible.length < active.length || results.moreAfter || expanded) && (
							<Button hierarchy="tertiary" onClick={() => expand(!expanded)}>
								{expanded
									? t("showLess")
									: results.moreAfter
										? t("more")
										: t("moreResults", active.length - visible.length)}
							</Button>
						)}
						{old.length > 0 && (
							<details key={query ? "matches" : "all"} open={!!query} data-old-results="">
								<summary className={styles.heading}>
									{t("resolvedResults")} · {old.length}
								</summary>
								{old.map(render)}
							</details>
						)}
						{!rows.length && !results.moreAfter && (
							<span className={styles.count}>{t(query ? "noMatches" : "noResultsText")}</span>
						)}
						{results.moreAfter && action.error && (
							<Button
								hierarchy="tertiary"
								onClick={() => action.run((ctx) => results.more(ctx))}
								pending={action.pending}
							>
								{t("more")}
							</Button>
						)}
						<ErrorLine text={action.error} />
					</div>
				</>
			)}
			<Library {...props} query={query} />
			{!reading && <Add workspace={workspace} />}
		</div>
	);
}

/** One result: its kind's icon, its name, the thread it is from and when it was made. */
function ResultRow({
	workspace,
	row,
	from,
}: {
	readonly workspace: WorkspaceId;
	readonly row: SelectionRow<ThingId>;
	readonly from: string | undefined;
}) {
	const links = useLinks();
	const Icon = useKindIcon()(row.kind);
	return (
		<a
			className={styles.row}
			data-coordinator-result={row.row}
			href={links.href(...resultLink(workspace, row.parent, row.row))}
		>
			<span className={styles.mark}>
				<Icon />
			</span>
			<span className={styles.words}>
				<span className={styles.name}>{row.name}</span>
				{from === undefined ? null : <span className={styles.line}>{from}</span>}
			</span>
			<TimeAgo at={row.touchedAt} className={styles.time} />
		</a>
	);
}

/** Add, for someone who may put something here. */
export function Add({
	workspace,
	plus = false,
	onMade,
}: {
	readonly workspace: WorkspaceId;
	readonly plus?: boolean;
	readonly onMade?: (thing: ThingId) => void;
}) {
	const { t } = useMessages(messages);
	const sheet = useSheet();
	const links = useLinks();
	if (!useMayMakeIn(workspace, DocumentKind)) return null;
	return (
		<>
			{plus ? (
				<IconButton
					data-coordinator-plus=""
					aria-label={t("add")}
					hierarchy="tertiary"
					onClick={() => sheet.open(ADD)}
				>
					<AddIcon />
				</IconButton>
			) : (
				<div className={styles.add}>
					<Button
						data-coordinator-add=""
						hierarchy="secondary"
						iconStart={<AddIcon />}
						onClick={() => sheet.open(ADD)}
					>
						{t("add")}
					</Button>
				</div>
			)}
			{sheet.isOpen(ADD) ? (
				<AddThing
					workspace={workspace}
					onClose={sheet.close}
					onAdded={(made) => {
						sheet.close();
						if (made.kind === "thing") {
							onMade?.(made.thing);
							links.open(...resultLink(workspace, workspace, made.thing));
						} else links.open({ kind: "workspace", workspace: made.workspace });
					}}
				/>
			) : null}
		</>
	);
}
const ADD = "add";
