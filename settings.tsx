// The Coordinator's Settings part: its goal, saved with Save, and how many threads may work at once, saved at the pick;
// read only for a reader who doesn't configure it.

import { Button, Field, Input, Stack, TextArea } from "@earendil-works/elanor-react";
import { lastName, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import {
	type Access,
	AddIcon,
	EditIcon,
	ErrorLine,
	FolderIcon,
	PickRow,
	RowList,
	RowNote,
	SwitchRow,
	TextRow,
	type ThingSettingsProps,
	useAction,
	useMessages,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { LocationPicker, useNearestDefaults } from "@earendil-works/pi-roam/v1/web/sessions";
import { useLayoutEffect, useRef, useState } from "react";
import styles from "./app.module.css";
import { type CoordinatorKind, GOAL_MAX, LIMIT_MAX, PURPOSE_MAX, REPO_NAME_MAX, type Repo } from "./contract.ts";
import { messages } from "./messages.ts";

/** What the part reads. */
export const SETTINGS_READ = ["goal", "limit", "repos"] as const;

/** A Coordinator as Configure gives it. */
type Configure = Access<typeof CoordinatorKind.contract, "configure">;

/** The limits offered: each up to ten, then in steps; the one in effect is always among them. */
const LIMITS = [1, 2, 3, 4, 5, 6, 8, 10, 15, LIMIT_MAX];

/** The Settings part (see the file's head). */
export function CoordinatorSettings({
	held,
	workspace,
	readOnly,
}: ThingSettingsProps<typeof CoordinatorKind, typeof SETTINGS_READ>) {
	const { t } = useMessages(messages);
	const { goal, limit, repos } = held.data;
	const nearest = useNearestDefaults(workspace);
	if (goal === null || limit === null)
		return <RowNote data={{ "data-coordinator-settings": "" }}>{t("guestNote")}</RowNote>;
	const configure = readOnly ? undefined : held.can.configure;
	return (
		<Stack align="stretch" data-coordinator-settings="" gap="medium">
			{configure ? (
				<>
					<GoalField configure={configure} goal={goal} />
					<LimitPick configure={configure} limit={limit} />
				</>
			) : (
				<RowList>
					<TextRow empty={t("goalNone")} text={goal} whole />
					<ValueRow label={t("limit")} value={`${limit}`} />
				</RowList>
			)}
			<Folders nearest={nearest} workspace={workspace} repos={repos} configure={configure} />
		</Stack>
	);
}

/** The goal: what is typed stays until it is saved, also when a save is refused. */
function GoalField({ goal, configure }: { readonly goal: string; readonly configure: Configure }) {
	const { t } = useMessages(messages);
	const action = useAction(configure);
	const [draft, setDraft] = useState<string>();
	const save = async () => {
		if (draft === undefined) return;
		const saved = await action.run((ctx) => configure.setGoal({ goal: draft.trim() }, ctx));
		if (saved.kind === "done") setDraft((now) => (now === draft ? undefined : now));
	};
	return (
		<div className={styles.goalField}>
			<Field.Root>
				<Field.Label>{t("goalLabel")}</Field.Label>
				<TextArea
					data-coordinator-goal=""
					maxLength={GOAL_MAX}
					onValueChange={setDraft}
					rows={4}
					value={draft ?? goal}
				/>
				<Field.Description>{t("goalUse")}</Field.Description>
			</Field.Root>
			<ErrorLine text={action.error} />
			{draft === undefined || draft.trim() === goal ? null : (
				<Button data-coordinator-save="" onClick={() => void save()} pending={action.pending}>
					{t("save")}
				</Button>
			)}
		</div>
	);
}

/** How many threads may work at once. */
function LimitPick({ limit, configure }: { readonly limit: number; readonly configure: Configure }) {
	const { t } = useMessages(messages);
	const action = useAction(configure);
	const offered = [...new Set([...LIMITS, limit])].sort((a, b) => a - b);
	return (
		<div>
			<RowList>
				<PickRow
					data={{ "data-coordinator-limit": "" }}
					description={t("limitUse")}
					label={t("limit")}
					onPick={(value) => void action.run((ctx) => configure.setLimit({ limit: Number(value) }, ctx))}
					options={offered.map((value) => ({ value: `${value}`, label: `${value}` }))}
					pending={action.pending}
					presentation="dropdown"
					value={`${limit}`}
				/>
			</RowList>
			<ErrorLine text={action.error} />
		</div>
	);
}

function suggestedName(folder: string) {
	const name = lastName(folder)
		.replace(/[\r\n]/g, " ")
		.trim();
	return name.slice(0, REPO_NAME_MAX).trimEnd() || "default";
}

// A single editor owns the list it opened on. Never merge an incoming list into a pending save.
type Draft = {
	index: number;
	expected: Repo[];
	rows: Repo[];
	name: string;
	purpose: string;
	location: Location | null;
	first: boolean;
	remove: boolean;
};
function Folders({
	nearest,
	workspace,
	repos,
	configure,
}: {
	nearest: ReturnType<typeof useNearestDefaults>;
	workspace: WorkspaceId;
	repos: readonly Repo[];
	configure: Configure | undefined;
}) {
	const { t } = useMessages(messages);
	const [draft, setDraft] = useState<Draft>();
	const section = useRef<HTMLElement>(null);
	const restore = useRef<number | null>(null);
	useLayoutEffect(() => {
		if (draft || restore.current === null) return;
		const buttons = section.current?.querySelectorAll<HTMLButtonElement>("[data-edit-repo], [data-add-repo]");
		buttons?.[Math.min(restore.current, buttons.length - 1)]?.focus();
		restore.current = null;
	}, [draft]);
	const location = nearest.kind === "ready" ? nearest.defaults?.location : undefined;
	const inherited = location?.kind === "folder" ? location.location : undefined;
	const rows =
		draft?.rows ??
		(!repos.length && inherited
			? [{ ...inherited, name: suggestedName(inherited.folder), purpose: "" }]
			: [...repos]);
	function edit(index: number) {
		const row = rows[index];
		setDraft({
			index,
			expected: [...repos],
			rows,
			name: row?.name ?? "",
			purpose: row?.purpose ?? "",
			location: row ? { machine: row.machine, folder: row.folder } : null,
			first: index === 0,
			remove: false,
		});
	}
	const editor =
		draft && configure ? (
			<RepoEditor
				key="editor"
				workspace={workspace}
				configure={configure}
				draft={draft}
				update={setDraft}
				close={(index = draft.index) => {
					restore.current = index;
					setDraft(undefined);
				}}
			/>
		) : null;
	const saved = (draft?.expected ?? repos).length > 0;
	return (
		<section ref={section} className={styles.repoSection}>
			<strong>{t("repos")}</strong>
			{saved ? (
				<RowNote>{t("repoOrder")}</RowNote>
			) : nearest.kind === "failed" ? (
				<ErrorLine text={nearest.error} />
			) : nearest.kind === "ready" ? (
				<RowNote data={inherited ? { "data-session-folder": "" } : { "data-session-scratch": "" }}>
					{t(inherited ? "repoInherited" : location?.kind === "scratch" ? "repoScratch" : "repoUnset")}
				</RowNote>
			) : null}
			{rows.map((repo, i) => {
				if (draft?.index === i) return editor;
				const details = (
					<>
						<FolderIcon />
						<span className={styles.repoDetails}>
							<span className={styles.repoTitle}>
								<strong>{repo.name}</strong>
								{i === 0 ? <span className={styles.repoDefault}>{t("repoDefault")}</span> : null}
								{repo.purpose ? <span>{repo.purpose}</span> : null}
							</span>
							<span className={styles.repoPath} title={repo.folder}>
								<LocationPicker workspace={workspace} value={repo} look="row" />
							</span>
						</span>
					</>
				);
				return configure ? (
					<button
						type="button"
						className={styles.repoSummary}
						title={t("repoEdit")}
						data-edit-repo={repo.name}
						key={`repo:${repo.name}`}
						disabled={!!draft}
						onClick={() => edit(i)}
					>
						{details}
						<EditIcon />
					</button>
				) : (
					<div className={styles.repoSummary} key={repo.name}>
						{details}
					</div>
				);
			})}
			{!configure ? null : draft ? (
				draft.index === rows.length ? (
					editor
				) : null
			) : (
				<Button
					iconStart={<AddIcon />}
					data-add-repo=""
					hierarchy="tertiary"
					disabled={!saved && nearest.kind !== "ready"}
					onClick={() => edit(rows.length)}
				>
					{t("repoAdd")}
				</Button>
			)}
		</section>
	);
}
function RepoEditor({
	draft,
	update,
	close,
	workspace,
	configure,
}: {
	draft: Draft;
	update: (d: Draft) => void;
	close: (index?: number) => void;
	workspace: WorkspaceId;
	configure: Configure;
}) {
	const { t } = useMessages(messages);
	const action = useAction(configure);
	const { index, rows, expected, name, purpose, location, first, remove } = draft;
	function change(patch: Partial<Draft>) {
		if (!action.pending) update({ ...draft, ...patch });
	}
	async function save() {
		const repos = rows.filter((_, i) => i !== index);
		if (!remove) {
			if (!location || !name.trim()) return;
			repos.splice(first ? 0 : index, 0, { name: name.trim(), purpose: purpose.trim(), ...location });
		}
		const result = await action.run((ctx) => configure.setRepos({ repos, expected }, ctx));
		if (result.kind === "done") close(!remove && first ? 0 : index);
	}
	return (
		<div className={styles.repoEditor}>
			{remove ? (
				<strong>
					{rows[index]?.name} · {t("repoConfirm")}
				</strong>
			) : (
				<RepoFields workspace={workspace} draft={draft} change={change} pending={action.pending} />
			)}
			<ErrorLine text={action.error} />
			<div className={styles.repoActions}>
				{!remove && expected[index] ? (
					<Button
						data-remove-repo=""
						hierarchy="tertiary"
						disabled={action.pending}
						onClick={() => change({ remove: true })}
					>
						{t("repoRemove")}
					</Button>
				) : null}
				<Button
					hierarchy="secondary"
					autoFocus={remove}
					key={remove ? "back" : "cancel"}
					data-cancel-repo=""
					disabled={action.pending}
					onClick={() => (remove ? change({ remove: false }) : close())}
				>
					{t("repoCancel")}
				</Button>
				<Button
					data-confirm-remove={remove ? "" : undefined}
					data-save-repos={remove ? undefined : ""}
					pending={action.pending}
					disabled={!remove && (!name.trim() || !location)}
					onClick={() => void save()}
				>
					{t(remove ? "repoRemove" : "save")}
				</Button>
			</div>
		</div>
	);
}

function RepoFields({
	draft,
	change,
	workspace,
	pending,
}: {
	draft: Draft;
	change: (patch: Partial<Draft>) => void;
	workspace: WorkspaceId;
	pending: boolean;
}) {
	const { t } = useMessages(messages);
	const { index, name, purpose, location, first } = draft;
	return (
		<>
			<div className={styles.repoFields}>
				<Field.Root>
					<Field.Label>{t("repoName")}</Field.Label>
					<Input
						autoFocus
						data-repo-name=""
						maxLength={REPO_NAME_MAX}
						value={name}
						disabled={pending}
						onValueChange={(name) => change({ name })}
					/>
				</Field.Root>
				<Field.Root>
					<Field.Label>{t("purpose")}</Field.Label>
					<Input
						data-repo-purpose=""
						maxLength={PURPOSE_MAX}
						value={purpose}
						disabled={pending}
						onValueChange={(purpose) => change({ purpose })}
					/>
				</Field.Root>
			</div>
			<RowList>
				<ValueRow
					label={t("repoFolder")}
					control={
						<LocationPicker
							workspace={workspace}
							empty={messages.message("repoChoose")}
							look="row"
							value={location}
							onChange={pending ? undefined : (location) => change({ location })}
						/>
					}
				/>
				{index > 0 ? (
					<SwitchRow
						label={t("repoMakeDefault")}
						data={{ "data-repo-default": "" }}
						checked={first}
						disabled={pending}
						onChange={(first) => change({ first })}
					/>
				) : null}
			</RowList>
		</>
	);
}
