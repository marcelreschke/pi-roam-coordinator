// The Coordinator's Settings part: its goal, saved with Save, and how many threads may work at once, saved at the pick;
// read only for a reader who doesn't configure it.

import { Button, Field, Stack, TextArea } from "@earendil-works/elanor-react";
import { lastName, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import {
	type Access,
	ErrorLine,
	PickRow,
	RowList,
	RowNote,
	TextRow,
	type ThingSettingsProps,
	useAction,
	useMessages,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { LocationPicker, useNearestDefaults } from "@earendil-works/pi-roam/v1/web/sessions";
import { useState } from "react";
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
	if (configure === undefined)
		return (
			<RowList data={{ "data-coordinator-settings": "" }}>
				<TextRow empty={t("goalNone")} text={goal} whole />
				<ValueRow label={t("limit")} value={`${limit}`} />
				{!repos.length && nearest.kind === "ready" ? (
					<ValueRow
						label={t("repoSource")}
						control={
							<LocationPicker
								workspace={workspace}
								look="row"
								takes="choice"
								value={nearest.defaults?.location ?? null}
							/>
						}
					/>
				) : null}
				{repos.map((repo) => (
					<ValueRow key={repo.name} label={repo.name} value={repo.folder} />
				))}
			</RowList>
		);
	return (
		<Stack align="stretch" data-coordinator-settings="" gap="medium">
			<GoalField configure={configure} goal={goal} />
			<LimitPick configure={configure} limit={limit} />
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

type Draft = { key: string; name: string; purpose: string; location: Location | null };
function Folders({
	nearest,
	workspace,
	repos,
	configure,
}: {
	nearest: ReturnType<typeof useNearestDefaults>;
	workspace: WorkspaceId;
	repos: readonly Repo[];
	configure: Configure;
}) {
	const { t } = useMessages(messages);
	const action = useAction(configure);

	const [draft, update] = useState<{ rows: Draft[]; expected: Repo[] }>();
	function setDraft(rows: Draft[]) {
		update((current) => ({ rows, expected: current?.expected ?? [...repos] }));
	}
	const source = draft?.expected ?? repos;
	const location = nearest.kind === "ready" ? nearest.defaults?.location : undefined;
	// Keep the inherited folder in the first draft as well. Merely viewing it never writes a directory.
	const inherited = !source.length && location?.kind === "folder" ? location.location : undefined;
	const initial = inherited ? [{ ...inherited, name: suggestedName(inherited.folder), purpose: "" }] : source;
	const rows =
		draft?.rows ??
		initial.map(({ name, purpose, machine, folder }) => ({
			key: name,
			name,
			purpose,
			location: { machine, folder },
		}));
	function edit(i: number, patch: Partial<Draft>) {
		setDraft(rows.map((row, index) => (index === i ? { ...row, ...patch } : row)));
	}
	async function save() {
		const repos = rows.flatMap(({ name, purpose, location }) =>
			location ? [{ name: name.trim(), purpose: purpose.trim(), ...location }] : [],
		);
		if (repos.length !== rows.length) return;
		const result = await action.run((ctx) => configure.setRepos({ repos, expected: draft?.expected }, ctx));
		if (result.kind === "done") update((current) => (current === draft ? undefined : current));
	}
	return (
		<Stack align="stretch" gap="medium">
			<strong>{t("repos")}</strong>
			<RowNote>{t("repoOrder")}</RowNote>
			{!source.length && nearest.kind === "failed" ? <ErrorLine text={nearest.error} /> : null}
			{!source.length && nearest.kind === "ready" && !inherited ? (
				<RowNote data={{ "data-session-scratch": "" }}>
					{t(location?.kind === "scratch" ? "repoScratch" : "repoUnset")}
				</RowNote>
			) : null}
			{inherited ? <RowNote data={{ "data-session-folder": "" }}>{t("repoInherited")}</RowNote> : null}
			{rows.map((row, i) => (
				<div data-repo-row={i} className={styles.repoEdit} key={row.key}>
					<Field.Root>
						<Field.Label>{t("repoName")}</Field.Label>
						<TextArea
							data-repo-name=""
							rows={1}
							maxLength={REPO_NAME_MAX}
							value={row.name}
							onValueChange={(name) => edit(i, { name })}
						/>
					</Field.Root>
					<Field.Root>
						<Field.Label>{t("purpose")}</Field.Label>
						<TextArea
							rows={1}
							data-repo-purpose=""
							maxLength={PURPOSE_MAX}
							value={row.purpose}
							onValueChange={(purpose) => edit(i, { purpose })}
						/>
					</Field.Root>
					<div className={styles.repoFolder}>
						<LocationPicker
							workspace={workspace}
							look="row"
							value={row.location}
							onChange={(location) => edit(i, { location })}
						/>
					</div>
					<Button
						data-remove-repo=""
						hierarchy="tertiary"
						onClick={() => setDraft(rows.filter((_, index) => index !== i))}
					>
						{t("repoRemove")}
					</Button>
				</div>
			))}
			<ErrorLine text={action.error} />
			<Button
				hierarchy="secondary"
				data-add-repo=""
				disabled={!source.length && nearest.kind !== "ready"}
				onClick={() => setDraft([...rows, { key: crypto.randomUUID(), name: "", purpose: "", location: null }])}
			>
				{t("repoAdd")}
			</Button>
			{draft ? (
				<Button
					data-save-repos=""
					pending={action.pending}
					disabled={rows.some((row) => !row.name.trim() || !row.location)}
					onClick={() => void save()}
				>
					{t("save")}
				</Button>
			) : null}
		</Stack>
	);
}
