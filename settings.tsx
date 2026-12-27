// The Coordinator's Settings part: its goal, saved with Save, and how many threads may work at once, saved at the pick;
// read only for a reader who doesn't configure it.

import { Button, Field, IconButton, Input, Stack, TextArea } from "@earendil-works/elanor-react";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import {
	type Access,
	AddIcon,
	ArrowUpwardIcon,
	CloudIcon,
	DeleteIcon,
	EditIcon,
	ErrorLine,
	FolderIcon,
	Menu,
	MoreHorizIcon,
	PickRow,
	RowList,
	RowNote,
	SwitchRow,
	TextRow,
	type ThingSettingsProps,
	useAction,
	useMe,
	useMessages,
	usePopup,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { LocationPicker, useNearestDefaults } from "@earendil-works/pi-roam/v1/web/sessions";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import styles from "./app.module.css";
import {
	type Checkout,
	type CoordinatorKind,
	type Entry,
	GOAL_MAX,
	LIMIT_MAX,
	PURPOSE_MAX,
	REPO_NAME_MAX,
	uniqueEntry,
} from "./contract.ts";
import { messages } from "./messages.ts";
import { CheckoutList, RepoSearch, suggestedName } from "./repo-search.tsx";

/** What the part reads. */
export const SETTINGS_READ = ["goal", "limit", "entries"] as const;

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
	const { goal, limit, entries: repos } = held.data;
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

// A single editor owns the list it opened on. Never merge an incoming list into a pending save.
type Draft = {
	index: number;
	expected: Entry[];
	rows: Entry[];
	name: string;
	purpose: string;
	location: Location | null;
	first: boolean;
	remove: boolean;
	search: boolean;
	branch: string;
	switching: boolean;
	checkout?: Checkout | undefined;
};
function Folders({
	nearest,
	workspace,
	repos,
	configure,
}: {
	nearest: ReturnType<typeof useNearestDefaults>;
	workspace: WorkspaceId;
	repos: readonly Entry[];
	configure: Configure | undefined;
}) {
	const { t } = useMessages(messages);
	const [draft, setDraft] = useState<Draft>();
	const [hint, setHint] = useState<Checkout>();
	const reorder = useAction(configure);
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
	const rows: Entry[] =
		draft?.rows ??
		(!repos.length && inherited
			? [{ ...inherited, name: suggestedName(inherited.folder), purpose: "" }]
			: [...repos]);
	function edit(index: number, mode: "edit" | "remove" | "search" | "switch" = "edit") {
		const row = rows[index];
		setHint(undefined);
		setDraft({
			index,
			expected: [...repos],
			rows,
			name: row?.name ?? "",
			purpose: row?.purpose ?? "",
			location: row?.folder ? { machine: row.machine, folder: row.folder } : null,
			first: index === 0,
			switching: mode === "switch",
			remove: mode === "remove",
			search: mode === "search",
			branch: row?.branch ?? "",
		});
	}
	async function keep(index: number, branch: string) {
		const repo = rows[index];
		const folder = repo?.folder,
			base = repo?.branch;
		if (!configure || !repo || !folder || !base) return;
		const saved = await reorder.run((ctx) =>
			configure.keepBranch({ machine: repo.machine, folder, base, branch }, ctx),
		);
		if (saved.kind === "done") {
			setHint(undefined);
			section.current?.querySelectorAll<HTMLButtonElement>("[data-edit-repo]")[index]?.focus();
		}
	}
	async function switchTo(index: number, copy: Checkout) {
		const repo = rows[index];
		const folder = repo?.folder;
		if (!configure || !repo || !folder) return;
		const result = await reorder.run(async (ctx) => {
			const copies = await configure.checkouts({ folder, machine: repo.machine }, ctx);
			const found = copies.find((c) => c.folder === copy.folder && c.branch === copy.branch && c.group === folder);
			if (!found) return false;
			const entries = rows.map((entry, i) =>
				i === index ? { ...repo, folder: found.folder, branch: found.branch } : entry,
			);
			await configure.saveEntries({ entries, expected: [...repos] }, ctx);
			return true;
		});
		if (result.kind === "done") {
			setHint(undefined);
			if (!result.value) edit(index, "switch");
			else section.current?.querySelectorAll<HTMLButtonElement>("[data-edit-repo]")[index]?.focus();
		}
	}
	const editor =
		draft && configure ? (
			<RepoEditor
				key="editor"
				workspace={workspace}
				configure={configure}
				draft={draft}
				update={setDraft}
				suggest={setHint}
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
				const suggestion =
					repo.folder &&
					hint?.group === repo.folder &&
					repo.branch &&
					repo.branch === hint.main &&
					hint.branch &&
					hint.ahead
						? hint
						: undefined;
				const details = (
					<>
						{repo.folder ? <FolderIcon /> : <CloudIcon />}
						<span className={styles.repoDetails}>
							<span className={styles.repoTitle}>
								<strong>{repo.name}</strong>
								{i === 0 ? <span className={styles.repoDefault}>{t("repoDefault")}</span> : null}
								{repo.purpose ? <span>{repo.purpose}</span> : null}
							</span>
							{repo.github || repo.branch ? (
								<span className={styles.repoPath}>
									{repo.github}
									{repo.branch ? `${repo.github ? " · " : ""}${repo.branch}` : null}
									{!repo.folder ? ` · ${t("repoOnline")}` : null}
								</span>
							) : null}
							{repo.folder ? (
								<span className={styles.repoPath} title={repo.folder}>
									<LocationPicker
										workspace={workspace}
										value={{ machine: repo.machine, folder: repo.folder }}
										look="row"
									/>
								</span>
							) : null}
							{suggestion && repo.branch && suggestion.branch && suggestion.ahead ? (
								<span data-newer="" className={styles.repoHint}>
									{t("repoNewer", repo.branch, suggestion.branch, suggestion.ahead)}
								</span>
							) : null}
						</span>
					</>
				);
				return configure ? (
					<div data-repo-line="" className={styles.repoLine} key={`repo:${repo.name}`}>
						<button
							type="button"
							className={styles.repoSummary}
							title={t("repoEdit")}
							data-edit-repo={repo.name}
							disabled={!!draft || reorder.pending}
							onClick={() => edit(i)}
						>
							{details}
						</button>
						<RepoMenu
							entry={repo}
							disabled={!!draft || reorder.pending}
							edit={() => edit(i)}
							getCopy={() => edit(i, "search")}
							remove={saved ? () => edit(i, "remove") : undefined}
							promote={
								i > 0
									? () =>
											void reorder.run((ctx) =>
												configure.saveEntries(
													{
														entries: [repo, ...rows.filter((_, index) => index !== i)],
														expected: [...repos],
													},
													ctx,
												),
											)
									: undefined
							}
						/>
						{suggestion?.branch && repo.branch ? (
							<div className={styles.hintActions}>
								<Button
									hierarchy="secondary"
									data-start-branch=""
									disabled={!!draft || reorder.pending}
									onClick={() => void switchTo(i, suggestion)}
								>
									{t("repoStart", suggestion.branch)}
								</Button>
								<Button
									hierarchy="tertiary"
									data-keep-branch=""
									disabled={!!draft || reorder.pending}
									onClick={() => void keep(i, suggestion.branch!)}
								>
									{t("repoKeep", repo.branch)}
								</Button>
							</div>
						) : null}
					</div>
				) : (
					<div className={styles.repoSummary} key={repo.name}>
						{details}
					</div>
				);
			})}
			<ErrorLine text={reorder.error} />
			{!configure ? null : draft ? (
				draft.index === rows.length ? (
					editor
				) : null
			) : (
				<Button
					iconStart={<AddIcon />}
					data-add-repo=""
					hierarchy="tertiary"
					disabled={reorder.pending || (!saved && nearest.kind !== "ready")}
					onClick={() => edit(rows.length, "search")}
				>
					{t("repoAdd")}
				</Button>
			)}
		</section>
	);
}
function RepoEditor({
	suggest,
	draft,
	update,
	close,
	workspace,
	configure,
}: {
	draft: Draft;
	update: (d: Draft) => void;
	suggest: (hint: Checkout) => void;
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
	const prior = rows[index];
	async function save(chosen?: Entry, newer?: Checkout) {
		const entries = rows.filter((_, i) => i !== index);
		if (!remove) {
			let next: Entry;
			if (chosen) next = prior ? { ...chosen, name: prior.name, purpose: prior.purpose } : uniqueEntry(rows, chosen);
			else {
				if (!prior || !name.trim()) return;
				const changed = location && (location.machine !== prior.machine || location.folder !== prior.folder);
				next = {
					...(changed
						? draft.checkout
							? { ...prior, ...location, github: draft.checkout.github, main: draft.checkout.main }
							: location
						: prior),
					name: name.trim(),
					purpose: purpose.trim(),
					branch: draft.branch.trim() || undefined,
				};
			}
			entries.splice(first ? 0 : index, 0, next);
		}
		const result = await action.run((ctx) => configure.saveEntries({ entries, expected }, ctx));
		if (result.kind === "done") {
			if (newer && chosen?.folder) suggest(newer);
			close(!remove && first ? 0 : index);
		}
	}
	if (draft.search)
		return (
			<>
				<RepoSearch
					workspace={workspace}
					configure={configure}
					existing={prior}
					rows={rows}
					pending={action.pending}
					choose={(entry, newer) => void save(entry, newer)}
					cancel={() => close()}
				/>
				<ErrorLine text={action.error} />
			</>
		);
	return (
		<div className={styles.repoEditor}>
			{remove ? (
				<strong>
					{rows[index]?.name} · {t("repoConfirm")}
				</strong>
			) : (
				<RepoFields
					configure={configure}
					workspace={workspace}
					draft={draft}
					change={change}
					pending={action.pending}
				/>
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
					disabled={!remove && (!name.trim() || (!location && !prior?.github))}
					onClick={() => void save()}
				>
					{t(remove ? "repoRemove" : "save")}
				</Button>
			</div>
		</div>
	);
}

function RepoFields({
	configure,
	draft,
	change,
	workspace,
	pending,
}: {
	draft: Draft;
	configure: Configure;
	change: (patch: Partial<Draft>) => void;
	workspace: WorkspaceId;
	pending: boolean;
}) {
	const { t } = useMessages(messages);
	const { index, name, purpose, location, first } = draft;
	const prior = draft.rows[index];
	const me = useMe();
	const owner = me?.kind === "person" && me.owner;
	const { run } = useAction(configure);
	const [copies, setCopies] = useState<Checkout[]>([]);
	useEffect(() => {
		const folder = prior?.folder;
		if (!owner || !folder) return;
		let active = true;
		void run((ctx) => configure.checkouts({ folder, machine: prior.machine }, ctx)).then((result) => {
			if (active && result.kind === "done") setCopies(result.value);
		});
		return () => {
			active = false;
		};
	}, [prior, configure, run, owner]);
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
			{location ? (
				<Field.Root>
					<Field.Label>{t("repoBranch")}</Field.Label>
					<Input
						data-repo-branch=""
						maxLength={255}
						value={draft.branch}
						placeholder={t("repoCurrent")}
						disabled={pending}
						onValueChange={(branch) => change({ branch })}
					/>
				</Field.Root>
			) : null}
			<RowList>
				{location ? (
					<ValueRow
						label={t("repoFolder")}
						control={
							<LocationPicker
								workspace={workspace}
								empty={messages.message("repoChoose")}
								look="row"
								value={location}
								onChange={
									pending
										? undefined
										: (location) => change({ location, branch: "", checkout: undefined, switching: false })
								}
							/>
						}
					/>
				) : null}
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
			{location &&
			copies.length > 1 &&
			copies.some((c) => c.folder === location.folder) &&
			prior?.machine === location.machine ? (
				<>
					<button
						type="button"
						className={styles.repoDisclosure}
						data-switch-checkout=""
						aria-expanded={draft.switching}
						disabled={pending}
						onClick={() => change({ switching: !draft.switching })}
					>
						{t("repoSwitch")}
						<span aria-hidden="true" />
					</button>
					{draft.switching ? (
						<CheckoutList
							current={prior.folder!}
							busy={pending}
							workspace={workspace}
							machine={location.machine}
							copies={copies}
							select={(checkout) =>
								change({
									checkout,
									location: { machine: location.machine, folder: checkout.folder },
									branch: checkout.branch ?? "",
									switching: false,
								})
							}
						/>
					) : null}
				</>
			) : null}
		</>
	);
}

function RepoMenu({
	entry,
	edit,
	remove,
	promote,
	getCopy,
	disabled,
}: {
	entry: Entry;
	edit: () => void;
	remove?: (() => void) | undefined;
	promote?: (() => void) | undefined;
	getCopy: () => void;
	disabled: boolean;
}) {
	const popup = usePopup();
	const { t } = useMessages(messages);
	return (
		<Menu.Root popup={popup}>
			<Menu.Trigger
				render={
					<IconButton
						data-repo-menu={entry.name}
						hierarchy="tertiary"
						disabled={disabled}
						aria-label={`${t("repoActions")}: ${entry.name}`}
					>
						<MoreHorizIcon />
					</IconButton>
				}
			/>
			<Menu.Portal>
				<Menu.Positioner align="end" sideOffset={4}>
					<Menu.Popup>
						<Menu.Item icon={<EditIcon />} onClick={edit}>
							{t("repoEdit")}
						</Menu.Item>
						{promote ? (
							<Menu.Item data-make-default="" icon={<ArrowUpwardIcon />} onClick={promote}>
								{t("repoMakeDefault")}
							</Menu.Item>
						) : null}
						{!entry.folder ? (
							<Menu.Item data-get-copy="" icon={<FolderIcon />} onClick={getCopy}>
								{t("repoGet")}
							</Menu.Item>
						) : null}
						{remove ? (
							<Menu.Item data-remove-repo="" icon={<DeleteIcon />} onClick={remove}>
								{t("repoRemove")}
							</Menu.Item>
						) : null}
					</Menu.Popup>
				</Menu.Positioner>
			</Menu.Portal>
		</Menu.Root>
	);
}
