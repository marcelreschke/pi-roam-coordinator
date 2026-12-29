// The coordinator plugin on the server: its store, the coordinated workspace (opening with the app, made with its
// Coordinator and session defaults), the Coordinator (its session made right after it) and the list of what a workspace
// and its threads made.

import {
	type Ctx,
	defineFacet,
	type FolderPath,
	forbidden,
	idOf,
	invalid,
	type PiRoamPrincipal,
	type RequestId,
	type SessionId,
	until,
	Workspace,
} from "@earendil-works/pi-roam/v1";
import { Machine, type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import {
	callerKey,
	callerOf,
	Gives,
	OneThing,
	OwnerAccess,
	RequestOutcomeOf,
	type Requirement,
	ServerRuntime,
	serveRequestTypes,
	serveSelections,
	Things,
	thingServer,
	workspaceServer,
} from "@earendil-works/pi-roam/v1/server";
import {
	checkMachine,
	MachineConnections,
	machineAnswer,
	machineTick,
	placedLocation,
	reachMachine,
} from "@earendil-works/pi-roam/v1/server/environments";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { nearestDefaults, SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import {
	type LocationChoiceOrNull,
	type SessionDefaults,
	SessionDefaultsKind,
} from "@earendil-works/pi-roam/v1/sessions";
import { catalog, cloneRepo, savedCheckouts } from "./catalog.ts";
import {
	COORDINATOR_SWITCHES,
	CoordinatedWorkspace,
	CoordinatorApp,
	CoordinatorKind,
	CoordinatorToolsKind,
	type Entry,
	FIRST_LIMIT,
	Results,
	type ThreadNote,
} from "./contract.ts";
import { Decision, reply } from "./decision.ts";
import { knowledge } from "./knowledge.ts";
import { messages } from "./messages.ts";
import { keepOwnSession, ownSessionRemoved } from "./own-session.ts";
import { coordinatorPlugin } from "./plugin.ts";
import { deliver, ended, serveReports } from "./reports.ts";
import type { Known } from "./standing.ts";
import { CoordinatorStore, effectiveEntries, NOTES_MAX, serveStore, targetsOf } from "./store.ts";
import { answers, inspect, look, note, openRepo, read, resolve, start, stop, tell } from "./threads.ts";
import { Turns } from "./turns.ts";

/** Which of the agents' tools are switched off, per thing. */
const CoordinatorSwitches = coordinatorPlugin.thingValue(
	CoordinatorToolsKind,
	"switches",
	switchesValue(COORDINATOR_SWITCHES),
);

export default defineFacet((host, self) => {
	serveRequestTypes(self, [Decision]);
	const turns = new Turns();
	serveStore(host);
	serveSelections(host, [Results]);
	self.contribute(SessionRemoved, ownSessionRemoved(turns));
	serveReports(host, turns);
	serveToolSwitches(host, CoordinatorToolsKind, COORDINATOR_SWITCHES, CoordinatorSwitches);

	workspaceServer(host, CoordinatedWorkspace, {
		making: async ({ parent, input, by }, ctx) => {
			const above = await nearestDefaults(parent, ctx);
			const caller = callerOf(by);
			const requires: Requirement[] = [];
			let location: LocationChoiceOrNull = above.location;
			if (input.location !== undefined) {
				const chosen = input.location;
				const machine: MachineId = chosen.kind === "folder" ? chosen.location.machine : chosen.machine;
				// A person or agent must pass the machine rule there, now and at the commit.
				if (caller.kind !== "server")
					checkMachine(
						machine,
						caller,
						await machineAnswer(await ctx.get(Things, {}), parent, machine, caller, ctx),
					);
				const tick = machineTick(caller);
				if (tick !== undefined) requires.push({ kind: "answer", workspace: parent, thing: machine, caller, tick });
				location =
					chosen.kind === "scratch"
						? chosen
						: { kind: "folder", location: await placedLocation(parent, chosen.location, ctx) };
			}
			if (location === null && (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value === "")
				throw forbidden("coordinator: no machine to work on", { message: messages.message("noMachine") });
			// Shared: everyone in the workspace sees its sessions; one person's own can still be made Private.
			const defaults: SessionDefaults = { model: above.model, location, shared: true, opensWith: above.opensWith };
			return {
				private: input.private ?? false,
				opensWith: { kind: "app", app: CoordinatorApp },
				requires,
				things: [
					{ kind: SessionDefaultsKind, name: "Session defaults", input: { defaults }, fixed: true },
					{ kind: CoordinatorKind, name: "Coordinator", input: { goal: input.goal ?? "" }, fixed: true },
				],
			};
		},
	});

	thingServer(host, CoordinatorKind, {
		implement: ({ thing: coordinator, workspace, caller, self }) => {
			const store = self.get(CoordinatorStore, {});
			const runtime = self.registry(ServerRuntime);
			const known: Known = { store, coordinator, turns };
			const host = () => runtime.value.host;
			const machines = self.registry(MachineConnections);
			const acting = { ...known, host, caller, heldAt: workspace, keep: () => machines.value };
			const readRow = () => {
				const row = self.liveQuery(store.coordinators.one, { coordinator }, { first: 1 });
				if (caller.kind !== "person") return self.derive([row], ([{ rows }]) => rows[0] ?? null);
				// A guest of one thread holds the Coordinator through that: `null` for them. `above`: where else they are.
				const key = callerKey({ kind: "person", person: caller.person, name: "" });
				const { answers } = self.get(Gives, { workspace, callerKey: key });
				return self.derive([row, answers], ([{ rows }, given]) => {
					const own = rows[0];
					if (own === undefined) return null;
					return own.place === workspace || given[workspace]?.above?.includes(own.place) === true ? own : null;
				});
			};
			let row: ReturnType<typeof readRow> | undefined;
			/** The row, read once for the members below. */
			const theRow = () => {
				row ??= readRow();
				return row;
			};
			async function person(root: Ctx<PiRoamPrincipal>) {
				const own = (await store.coordinators.one.page({ coordinator }, 1, root)).items[0];
				if (own?.place !== workspace || caller.kind !== "person")
					throw forbidden("Edit repos in Coordinator settings");
				return caller;
			}
			async function validate<T extends Entry>(entries: readonly T[], root: Ctx<PiRoamPrincipal>) {
				const who = await person(root);
				const names = new Set<string>();
				const placed: T[] = [];
				for (const entry of entries) {
					const key = entry.name.trim().toLowerCase();
					if (!key || entry.name !== entry.name.trim() || names.has(key))
						throw invalid("args", `Blank or duplicate repo name: ${entry.name}`);
					names.add(key);
					const { machine, folder, github, branch } = entry;
					if (!folder && !github) throw invalid("args", "Choose a folder or a GitHub repository");
					if (
						branch &&
						(/[\s~^:?*[\\]/.test(branch) ||
							branch.startsWith("-") ||
							branch.includes("..") ||
							branch.includes("@{"))
					)
						throw invalid("args", "Invalid branch");
					checkMachine(
						machine,
						who,
						await machineAnswer(await root.get(Things, {}), workspace, machine, who, root),
					);
					placed.push(
						folder ? { ...entry, ...(await placedLocation(workspace, { machine, folder }, root)) } : entry,
					);
				}
				return placed;
			}
			function preference(machine: string, folder: string, base: string, branch: string) {
				return { coordinator, choice: JSON.stringify([machine, folder, base, branch]) };
			}
			async function device(root: Ctx<PiRoamPrincipal>) {
				const who = await person(root);
				const access = await root.get(OwnerAccess, {
					callerKey: callerKey({ kind: "person", person: who.person, name: "" }),
				});
				if (!access.owner.value) throw forbidden("Only the Pi owner may use the machine's GitHub account");
				const thing = (await root.get(OneThing, { kind: ThisDevice.name })).thing.value;
				const machine = thing && idOf(Machine, { thing, kind: ThisDevice.name, implements: Machine.name });
				if (!machine) throw invalid("args", "No local machine");
				const things = await root.get(Things, {});
				checkMachine(machine, who, await machineAnswer(things, workspace, machine, who, root));
				const local = await reachMachine(things, acting.keep(), workspace, machine, root);
				if (!local) throw invalid("args", "Local machine unavailable");
				const saved = (await store.directories.one.page({ coordinator }, 1, root)).items[0]?.repos ?? [];
				const roots: FolderPath[] = saved.filter((r) => r.machine === machine).map((r) => r.folder);
				const { location } = await nearestDefaults(workspace, root);
				if (location?.kind === "folder" && location.location.machine === machine)
					roots.push(location.location.folder);
				return { local, machine, roots };
			}
			return {
				online: () =>
					caller.kind === "agent"
						? self.derive(
								[self.liveQuery(store.online.one, { coordinator, session: caller.session }, { first: 1 })],
								([{ rows }]) => rows[0]?.github ?? null,
							)
						: self.derive([theRow()], () => null),
				entries: () =>
					self.derive(
						[
							theRow(),
							self.liveQuery(store.directories.one, { coordinator }, { first: 1 }),
							self.liveQuery(store.library.one, { coordinator }, { first: 1 }),
						],
						([own, dirs, library]) =>
							own === null || caller.kind !== "person"
								? []
								: effectiveEntries(dirs.rows[0]?.repos ?? [], library.rows[0]?.entries),
					),
				knowledge: ({ repo, thread, path, titles }, ctx) =>
					host().root(async (root) => {
						const who = await person(root);
						const owner = await root.get(OwnerAccess, {
							callerKey: callerKey({ kind: "person", person: who.person, name: "" }),
						});
						if (!owner.owner.value) throw forbidden("Repository access required");
						const unavailable = () => invalid("args", "Repository unavailable");
						const saved = (await store.directories.one.page({ coordinator }, 1, root)).items[0]?.repos ?? [];
						const library = (await store.library.one.page({ coordinator }, 1, root)).items[0]?.entries;
						const entries = effectiveEntries(saved, library);
						const entry = entries.find((e) => e.name === repo);
						const { location } = await nearestDefaults(workspace, root);
						const source =
							entry ?? (!entries.length && !repo && location?.kind === "folder" ? location.location : undefined);
						if (!source?.folder) throw unavailable();
						const { machine, folder } = source;
						const things = await root.get(Things, {});
						checkMachine(machine, who, await machineAnswer(things, workspace, machine, who, root));
						const host = await reachMachine(things, acting.keep(), workspace, machine, root);
						if (!host) throw unavailable();
						const children = (await ctx.get(Workspace, { workspace })).children;
						const visible = async () =>
							(await until(children, () => true, ctx)).rows.some(
								(row) => row.workspace === thread && row.presence.kind === "present",
							);
						let checkout: FolderPath | undefined;
						if (thread) {
							if (!(await visible())) throw unavailable();
							const target = (await store.assignments.one.page({ coordinator, session: thread }, 1, root))
								.items[0]?.target;
							if (!target?.checkout || target.source !== folder || target.machine !== machine)
								throw unavailable();
							checkout = target.checkout.folder;
						}
						const result = await knowledge(host, folder, checkout, entry?.main, path, root, titles).catch(() => {
							throw unavailable();
						});
						if (thread && !(await visible())) throw unavailable();
						return result;
					}, ctx),
				checkouts: ({ folder, machine }, ctx) =>
					host().root(async (root) => {
						const deviceInfo = await device(root);
						if (deviceInfo.machine !== machine || !deviceInfo.roots.includes(folder)) return [];
						return savedCheckouts(deviceInfo.local, folder, root);
					}, ctx),
				keepBranch: ({ machine, folder, base, branch }, ctx) =>
					host().root(async (root) => {
						const info = await device(root);
						if (info.machine !== machine || !info.roots.includes(folder))
							throw invalid("args", "Repository unavailable");
						return store.keep(preference(machine, folder, base, branch), root);
					}, ctx),
				catalog: (_, ctx) =>
					host().root(async (root) => {
						const { local, machine, roots } = await device(root);
						const result = await catalog(local, machine, roots, root);
						for (const c of result.local) {
							if (!c.branch || !c.newer) continue;
							const key = preference(machine, c.folder, c.branch, c.newer);
							if ((await store.kept.one.page(key, 1, root)).items.length) delete c.newer;
						}
						return result;
					}, ctx),
				cloneRepo: ({ github, parent }, ctx) =>
					host().root(async (root) => {
						const { local, machine, roots } = await device(root);
						return cloneRepo(local, machine, roots, github, root, parent);
					}, ctx),
				saveEntries: ({ entries, expected }, ctx) =>
					host().root(async (root) => {
						const placed = await validate(entries, root);
						return store.saveEntries({ coordinator, entries: placed, expected }, root);
					}, ctx),

				repos: () =>
					self.derive(
						[theRow(), self.liveQuery(store.directories.one, { coordinator }, { first: 1 })],
						([own, { rows }]) => (own === null || caller.kind !== "person" ? [] : (rows[0]?.repos ?? [])),
					),
				setRepos: ({ repos, expected }, ctx) =>
					host().root(async (root) => {
						const placed = await validate(repos, root);
						return store.setRepos({ coordinator, repos: placed, expected }, root);
					}, ctx),
				goal: () => self.derive([theRow()], ([own]) => own?.goal ?? null),
				// Cast: `""` until made, else the id the store was given.
				session: () => self.derive([theRow()], ([own]) => (own?.session || null) as SessionId | null),
				limit: () => self.derive([theRow()], ([own]) => own?.limit ?? null),
				threads: () => {
					// The caller's own children list: nobody reads a note on a session they don't see (one made Private).
					const seen = self.derive([self.get(Workspace, { workspace }).children], ([{ rows }]) =>
						// One text, so a turn in a thread, which changes its row, changes nothing here.
						rows
							.flatMap((row) => (row.presence.kind === "present" ? [row.workspace] : []))
							.join(" "),
					);
					const list = self.list("threads", [[store.threads.here, { coordinator }]], { first: NOTES_MAX });
					const assignments = self.liveQuery(store.assignments.all, { coordinator }, { first: NOTES_MAX });
					const watches = self.liveQuery(store.watches.all, { coordinator }, { first: NOTES_MAX });
					return self.derive(
						[list.value, seen, assignments, watches],
						([{ rows, moreAfter }, sessions, assigned, observations]) => {
							const pressure = new Map(observations.rows.map(({ session, state }) => [session, state.pressure]));
							const targetFor = targetsOf(assigned.rows);
							const visible = new Set(sessions.split(" "));
							return {
								rows: rows
									.filter(({ session }) => visible.has(session))
									.map(
										({ session, line, resolved, asking }): ThreadNote => ({
											...targetFor(session),
											...((pressure.get(session) ?? 0) >= 80 ? { pressure: pressure.get(session)! } : {}),
											session,
											line,
											resolved,
											asking,
										}),
									),
								moreAfter,
							};
						},
					);
				},
				setGoal: ({ goal }, ctx) => store.set({ coordinator, goal }, ctx),
				setLimit: async ({ limit }, ctx) => {
					await store.set({ coordinator, limit }, ctx);
					// There may be room now for what was refused.
					await host().root((root) => deliver(known, root), ctx);
					return null;
				},
				openRepo: ({ repo }, ctx) => openRepo(acting, repo, ctx),
				inspect: ({ thread }, ctx) => inspect(acting, thread, ctx),
				setResolved: (args, ctx) => resolve(acting, args, ctx),
				start: (args, ctx) => start(acting, args, ctx),
				tell: (args, ctx) => tell(acting, args, ctx),
				stop: ({ thread }, ctx) => stop(acting, thread, ctx),
				look: (_args, ctx) => look(acting, ctx),
				answers: (args, ctx) => answers(acting, args, ctx),
				messages: ({ thread, ...from }, ctx) =>
					read(acting, thread, (messages, root) => messages.since(from, root), ctx),
				message: ({ thread, ...from }, ctx) =>
					read(acting, thread, (messages, root) => messages.text(from, root), ctx),
				number: ({ call }, ctx) => {
					if (caller.kind !== "agent") throw forbidden("Thread only");
					return store.allocate({ session: caller.session, call }, ctx);
				},
				decision: async ({ request }, ctx) => {
					if (caller.kind !== "agent") throw forbidden("Thread only");
					const outcome = await host().root(
						async (root) => (await root.get(RequestOutcomeOf, { request: request as RequestId })).outcome.value,
						ctx,
					);
					const value = outcome.kind === "resolved" ? reply(outcome.result) : undefined;
					if (
						!value ||
						value.thread !== caller.session ||
						(await store.numbers.one.page({ session: caller.session, number: value.stamp.number }, 1, ctx))
							.items[0]?.key !== value.stamp.key
					)
						throw forbidden("No answer for this thread");
					return `#${value.stamp.number}: ${value.text}`;
				},
				note: ({ line }, ctx) => note(acting, line, ctx),
				ended: async (run) => (caller.kind === "agent" ? ended(host(), known, caller.session, run) : null),
			};
		},
		making: async ({ thing: coordinator, workspace, input }, ctx) => {
			await (await ctx.get(CoordinatorStore, {})).put(
				{ coordinator, place: workspace, goal: input.goal ?? "", limit: FIRST_LIMIT },
				ctx,
			);
		},
		/** Its session, made once: safe to repeat after a stop between the make and its record. */
		made: async ({ thing: coordinator }, ctx) =>
			keepOwnSession({ store: await ctx.get(CoordinatorStore, {}), coordinator, turns }, ctx),
		deleted: async (coordinator, ctx) => {
			await (await ctx.get(CoordinatorStore, {})).clear({ coordinator }, ctx);
		},
	});
});
