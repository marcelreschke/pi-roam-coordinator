// The Context tab: the documents, widgets and boards made in the workspace and its threads, the newest first, each a
// link opening it in the panel, and Add for someone who may make one.

import { Button, EmptyState, IconButton } from "@earendil-works/elanor-react";
import type { SelectionRow, ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { DocumentKind } from "@earendil-works/pi-roam/v1/markdown-documents";
import {
	AddIcon,
	AddThing,
	ErrorLine,
	useAction,
	useKindIcon,
	useLinks,
	useMessages,
	useSelection,
	useSheet,
	useTargetNames,
} from "@earendil-works/pi-roam/v1/web";
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import styles from "./app.module.css";
import { Results } from "./contract.ts";
import { resultLink } from "./embedded.ts";
import { HoldState } from "./hold-state.tsx";
import { useMayMakeIn } from "./makes.ts";
import { messages } from "./messages.ts";

/** What was made in `workspace` and its threads (see the file's head). */
export function ContextTab({ workspace }: { readonly workspace: WorkspaceId }) {
	const { t } = useMessages(messages);
	const results = useSelection(Results, { workspace });
	const names = useTargetNames({
		workspaces: results.kind === "ready" ? results.rows.map(({ parent }) => parent) : [],
	});
	const action = useAction();
	if (results.kind !== "ready") return <HoldState hold={results} />;
	return (
		<div className={styles.groups} data-coordinator-context="">
			{results.rows.length === 0 ? (
				<EmptyState.Root>
					<EmptyState.Body>
						<EmptyState.Copy>
							<EmptyState.Title level={3}>{t("noResults")}</EmptyState.Title>
							<EmptyState.Description>{t("noResultsText")}</EmptyState.Description>
						</EmptyState.Copy>
					</EmptyState.Body>
				</EmptyState.Root>
			) : (
				<div className={styles.group}>
					{results.rows.map((row) => (
						<ResultRow
							workspace={workspace}
							from={row.parent === workspace ? undefined : names.workspaces.get(row.parent)?.name}
							key={row.row}
							row={row}
						/>
					))}
				</div>
			)}
			{results.moreAfter ? (
				<Button
					hierarchy="tertiary"
					onClick={() => action.run((ctx) => results.more(ctx))}
					pending={action.pending}
				>
					{t("more")}
				</Button>
			) : null}
			<ErrorLine text={action.error} />
			<Add workspace={workspace} />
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
