// What the plugin's tests on a real server share: a copy of the plugin a test server loads, a coordinated workspace whose
// coordinator and threads answer scripts on faux models, and its Coordinator, sessions and transcripts read as someone.

import { cp, mkdir, mkdtemp, readdir, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
	type AnyKind,
	type Context,
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type FolderPath,
	type IdOf,
	idOf,
	type KindName,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	type Reference,
	RequestInbox,
	type RequestView,
	RolePlaces,
	type SessionId,
	sessionOf,
	sleep,
	type ThingId,
	ThingsList,
	until,
	uuidv7,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { inputMentions, type ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { makeWorkspace, OneThing, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import {
	AgentConversation,
	AgentKind,
	type LocationChoiceInput,
	SessionDefaultsKind,
	SessionWorkspace,
} from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	ids,
	owner as machineOwner,
	type PagePerson,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView, EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { CoordinatedWorkspace, type CoordinatorId, CoordinatorKind, type ThreadNote } from "../contract.ts";
import { coordinatorPlugin } from "../plugin.ts";

// Source-switch tests hold the same contract as the page served at each step.
let active = CoordinatorKind;
export async function readRelease(folder?: string) {
	active = CoordinatorKind;
	if (!folder) return;
	// Chord registers contracts per module instance. The old page's contract must use this test client's Chord.
	const copy = await pluginCopy(folder);
	try {
		await symlink(join(ROOT, "node_modules"), join(copy, "node_modules"), "dir");
		active = (await import(join(copy, "contract.ts"))).CoordinatorKind;
	} finally {
		await rm(copy, { recursive: true, force: true });
	}
}
const ROOT = fileURLToPath(new URL("../", import.meta.url));

/** The tools' names in a script, up to their verb. */
export const TOOLS = "tools.badlogic__coordinator__coordinator__";

/**
 * The plugin's own files in a folder of their own: the repository can't be a test server's plugin, as Pi Roam's
 * built-in plugins under its `node_modules` would lie inside it. `root` another plugin's repository, flat as this one; `to` a folder
 * there is.
 */
export async function pluginCopy(root = ROOT, to?: string): Promise<string> {
	const copy = to ?? (await mkdtemp(join(tmpdir(), "coordinator-plugin-")));
	for (const name of await readdir(root))
		if (/\.(ts|tsx|css|json|md)$/.test(name) && name !== "package-lock.json")
			await cp(join(root, name), join(copy, name));
	return copy;
}

/** A code mode answer running `code`. */
export function script(code: string): string {
	return callAnswer("codemode", { code });
}

/** A test's server, its owner and its Pi. */
export type World = { readonly t: TestServer; readonly owner: PagePerson; readonly pi: WorkspaceId };

/** The world of server `t`. */
export async function worldOf(t: TestServer): Promise<World> {
	const pi = await t.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
	return { t, owner: await machineOwner(t, context), pi };
}

/** A coordinated workspace: its place, its Coordinator and the coordinator's session. */
export type Tea = {
	readonly place: WorkspaceId;
	readonly coordinator: CoordinatorId;
	readonly session: SessionId;
};

/** Runs `fn` as `who`, over a link signed in as them. */
export async function as<T>({ t }: World, who: PagePerson, fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return (await t.client(who, context)).root(fn, context);
}

/** A model whose conversations answer `answers` in turn. */
export async function modelAnswering({ t, owner, pi }: World, answers: readonly string[]): Promise<ModelChoice> {
	const provider = await testModelProvider(t, { workspace: pi, by: owner, script: answers }, context);
	return { provider, model: ids.model("faux-1"), thinking: "off" };
}

/** New sessions in Pi, and in projects made from now on, start on `model`. */
export async function startOn(world: World, model: ModelChoice): Promise<void> {
	const defaults = await seeded(world, SessionDefaultsKind);
	await holding(world, world.owner, SessionDefaultsKind, world.pi, defaults, (ref, ctx) =>
		withTicks(ref, "edit")!.setFields({ model }, ctx),
	);
}

/** The thing of `Kind` that Pi was made with. */
export async function seeded({ t }: World, Kind: AnyKind): Promise<ThingId> {
	const { thing } = await t.host.get(OneThing, { kind: Kind.name }, context);
	return (await until(thing, (id) => id !== "", within(`Pi's ${Kind.name}`, context))) as ThingId;
}

/** Shows or disables `thing` at `workspace`. */
export function showing(world: World, workspace: WorkspaceId, thing: ThingId, shown: boolean): Promise<unknown> {
	return as(world, world.owner, async (ctx) =>
		withTicks(await ctx.get(Workspace, { workspace }), "hide")!.hideThing({ thing, shown }, ctx),
	);
}

/** Runs `fn` on `thing` of `Kind` held at `workspace` as `who`. */
export function holding<K extends AnyKind, T>(
	world: World,
	who: PagePerson,
	Kind: K,
	workspace: WorkspaceId,
	thing: ThingId,
	fn: (ref: Reference<K["contract"]>, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
): Promise<T> {
	return as(world, who, async (ctx) => {
		// Casts: the caller names the thing's kind, and a generic kind's contract isn't resolved.
		const at = { workspace, thing: thing as IdOf<K> };
		return fn((await ctx.get(Kind.contract, at)) as Reference<K["contract"]>, ctx);
	});
}

/** A coordinated workspace named "Tea", made by the owner, its coordinator answering `answers`, once its session is there. */
export async function coordinatorAnswering(
	world: World,
	answers: readonly string[],
	{
		in: parent,
		...input
	}: {
		readonly in?: WorkspaceId;
		readonly goal?: string;
		readonly private?: boolean;
		readonly location?: LocationChoiceInput;
	} = {},
): Promise<Tea> {
	await startOn(world, await modelAnswering(world, answers));
	return teaAt(world, await makePlace(world, parent ?? world.pi, CoordinatedWorkspace.name, "Tea", input));
}

/** A place of `kind` named `name` in `parent`, made by the owner over their page's link. */
export function makePlace(
	world: World,
	parent: WorkspaceId,
	kind: KindName,
	name: string,
	input: object = {},
): Promise<WorkspaceId> {
	return as(world, world.owner, async (ctx) => {
		const at = withTicks(await ctx.get(Workspace, { workspace: parent }), "make")!;
		return (await at.makeWorkspace({ kind, name, input }, ctx)).workspace;
	});
}

/** The coordinated workspace at `place`, read as the owner once its coordinator's session is made. */
function teaAt(world: World, place: WorkspaceId): Promise<Tea> {
	return as(world, world.owner, async (ctx) => {
		const things = await ctx.get(ThingsList, { workspace: place, kind: CoordinatorKind.name, from: "here" });
		const [row] = (await until(things.list, (list) => list.rows.length > 0, within("the Coordinator", ctx))).rows;
		const coordinator = idOf(CoordinatorKind, row!)!;
		const ref = withTicks(await ctx.get(active.contract, { workspace: place, thing: coordinator }), "read")!;
		const session = (await until(ref.session, (id) => id !== null, within("the coordinator's session", ctx)))!;
		return { place, coordinator, session };
	});
}

/** Runs `fn` on the Coordinator of `tea`, held as `who`. */
export function coordinating<T>(
	world: World,
	who: PagePerson,
	{ place, coordinator }: Tea,
	fn: (ref: Awaited<ReturnType<typeof heldAt>>, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
): Promise<T> {
	return as(world, who, async (ctx) => fn(await heldAt(place, coordinator, ctx), ctx));
}

/** Runs `fn` on the Coordinator of `tea`, held with Coordinate as the agents of session `session`, until `under` ends. */
export async function asAgents<T>(
	{ t }: World,
	{ coordinator }: Tea,
	session: SessionId,
	fn: (ref: Awaited<ReturnType<typeof heldByAgents>>, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
	under: Context = context,
): Promise<T> {
	return (await t.client({ kind: "worker", session }, context)).root(
		async (ctx) => fn(await heldByAgents(session, coordinator, ctx), ctx),
		under,
	);
}

async function heldByAgents(session: SessionId, thing: CoordinatorId, ctx: Ctx<PiRoamPrincipal>) {
	return withTicks(await heldAt(session, thing, ctx), "coordinate")!;
}

/** Coordinator `thing` held at `workspace`. */
function heldAt(workspace: WorkspaceId, thing: CoordinatorId, ctx: Ctx<PiRoamPrincipal>) {
	return ctx.get(active.contract, { workspace, thing });
}

/** The notes on `tea`'s threads as `who` reads them, once `test` holds. */
export function notesOf(
	world: World,
	who: PagePerson,
	tea: Tea,
	test: (notes: readonly ThreadNote[]) => boolean,
	what: string,
): Promise<readonly ThreadNote[]> {
	return coordinating(
		world,
		who,
		tea,
		async (ref, ctx) =>
			(await until(withTicks(ref, "read")!.threads, ({ rows }) => test(rows), within(what, ctx))).rows,
	);
}

/** A new session in `workspace`, made by the owner by hand. */
export function newSession(
	{ t, owner }: World,
	workspace: WorkspaceId,
	name: string,
	input: { readonly model?: ModelChoice; readonly shared?: boolean } = {},
): Promise<SessionId> {
	return t.host.root(async (ctx) => {
		const by = { kind: "person", person: owner.person } as const;
		const args = { workspace, name, input, by };
		return sessionOf((await makeWorkspace(await ctx.get(Things, {}), SessionWorkspace, args, ctx)).workspace);
	}, context);
}

/** Session `session`'s agent thing and its main conversation. */
async function mainOf(session: SessionId, ctx: Ctx<PiRoamPrincipal>) {
	const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
	const [row] = (await until(things.list, (list) => list.rows.length > 0, within("the agent's row", ctx))).rows;
	const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
	const main = (await until(agent.main, (key) => key !== null, within("the agent's main", ctx)))!;
	return { agent, feed: await ctx.get(AgentConversation, { session, conversation: main }) };
}

/** Runs `fn` on session `session`'s agent and main conversation as `who`, as the session's screen holds them. */
export function steering<T>(
	world: World,
	who: PagePerson,
	session: SessionId,
	fn: (held: Awaited<ReturnType<typeof mainOf>>, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
): Promise<T> {
	return as(world, who, async (ctx) => fn(await mainOf(session, ctx), ctx));
}

/** Sends `text` to session `session`'s agent as `who` (the owner), while it works as `whenBusy` says. */
export function say(
	world: World,
	session: SessionId,
	text: string,
	who = world.owner,
	whenBusy: "steer" | "followUp" = "followUp",
): Promise<void> {
	return steering(world, who, session, async ({ feed }, ctx) => {
		await withTicks(feed, "send")!.submit({ parts: [text], whenBusy, requestId: uuidv7() }, ctx);
	});
}

/** Mentions in the visible history, without their model-only expansions. */
export function mentionsIn(world: World, session: SessionId) {
	return as(world, world.owner, async (ctx) => {
		const feed = withTicks((await mainOf(session, ctx)).feed, "read")!;
		const view = await until(feed.view, (v) => v !== null, within("mentions", ctx));
		return (view as ConversationView).entries.flatMap((entry) => inputMentions(entry));
	});
}
/** Session `session`'s main conversation as text, once `test` holds of it. */
export function saidIn(
	world: World,
	session: SessionId,
	test: (text: string) => boolean,
	what: string,
): Promise<string> {
	return as(world, world.owner, async (ctx) => {
		const feed = withTicks((await mainOf(session, ctx)).feed, "read")!;
		const textOf = (view: unknown) =>
			((view as ConversationView | null)?.entries ?? []).map((entry) => lineOf(entry)).join("\n");
		return textOf(await until(feed.view, (view) => test(textOf(view)), within(what, ctx)));
	});
}

/** An entry as a line: its role, then its words or, for a tool's result, all of it. */
function lineOf(entry: EntryRecord): string {
	return (entry.model ?? []).map((message) => `${message.role}: ${wordsOf(message.content)}`).join("\n");
}

function wordsOf(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	// Messages' parts: text ones, and calls shown as their JSON.
	return content
		.map((part: { readonly type: string; readonly text?: string }) =>
			part.type === "text" ? part.text : JSON.stringify(part),
		)
		.join("");
}

/** The open questions `who` may answer, once there is one. */
export function questionsFor(world: World, who: PagePerson): Promise<readonly RequestView[]> {
	return as(world, who, async (ctx) => {
		const inbox = await ctx.get(RequestInbox, {});
		for (;;) {
			const { rows } = await inbox.actionablePage({ limit: 10 }, ctx);
			if (rows.length > 0) return rows;
			await sleep(50, ctx);
		}
	});
}

/** The coordinated workspaces `who` sees anywhere in Pi, as the app at home lists them: name and path. */
export function listedFor(world: World, who: PagePerson): Promise<readonly string[]> {
	return as(world, who, async (ctx) => {
		const places = await ctx.get(RolePlaces, {
			under: PI_WORKSPACE,
			kind: CoordinatedWorkspace.name,
			containers: false,
			makes: "",
			activity: true,
		});
		const { rows } = await until(places.list, () => true, within("the list", ctx));
		return rows.map(({ path }) => path.map(({ name }) => name).join("/"));
	});
}

/** The sessions right below `place` that `who` sees, by name, the coordinator's among them. */
export function sessionsIn(
	world: World,
	who: PagePerson,
	place: WorkspaceId,
	test: (names: readonly string[]) => boolean,
	what: string,
): Promise<ReadonlyMap<string, SessionId>> {
	return as(world, who, async (ctx) => {
		const { children } = await ctx.get(Workspace, { workspace: place });
		const { rows } = await until(children, (list) => test(list.rows.map(({ name }) => name)), within(what, ctx));
		return new Map(rows.map((row) => [row.name, sessionOf(row.workspace)]));
	});
}

/** A server that has this plugin as people do, in its plugins folder: it can be switched off, and applied when changed. */
export async function installedServer(): Promise<{ readonly t: TestServer; readonly plugin: string }> {
	const dataDir = await mkdtemp(join(tmpdir(), "coordinator-pi-"));
	const plugin = join(dataDir, "plugins", "coordinator");
	await mkdir(plugin, { recursive: true });
	await pluginCopy(ROOT, plugin);
	return { t: await testServer({ dataDir, plugins: [TEST_MODEL_PROVIDER] }, context), plugin };
}

/** Switches this plugin on or off, as someone does while people and agents work. */
export async function switchPlugin({ t }: World, on: boolean): Promise<void> {
	const runtime = await t.host.registry(ServerRuntime, context);
	const request = { plugins: [coordinatorPlugin.name], on };
	const answer = await runtime.value!.plugins.change({ kind: "switch", request }, context);
	if (answer.kind !== "delivered") throw new Error(`could not switch the plugin: ${JSON.stringify(answer)}`);
}

/** Runs `fn` on workspace `workspace` as the owner, who may move, archive and remove what is right below it. */
export function moving<T>(
	world: World,
	workspace: WorkspaceId,
	fn: (at: Awaited<ReturnType<typeof movable>>, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
): Promise<T> {
	return as(world, world.owner, async (ctx) => fn(await movable(workspace, ctx), ctx));
}

async function movable(workspace: WorkspaceId, ctx: Ctx<PiRoamPrincipal>) {
	return withTicks(await ctx.get(Workspace, { workspace }), "move")!;
}

/** A second repo on the test Pi and a shared thread in its own checkout. */
export async function addShop(world: World, tea: Tea) {
	const { execFileSync } = await import("node:child_process");
	const { ThisDevice, Machine } = await import("@earendil-works/pi-roam/v1/environments");
	const thing = await seeded(world, ThisDevice);
	const machine = idOf(Machine, { thing, kind: ThisDevice.name, implements: Machine.name })!;
	const folder = await mkdtemp(join(world.t.home, "shop-"));
	const git = (...args: string[]) => execFileSync("git", args, { cwd: folder });
	git("init", "-q", "-b", "main");
	git("-c", "user.name=A", "-c", "user.email=a@example.com", "commit", "--allow-empty", "-qm", "Initial");
	const repos = [
		{ name: "Shop", machine, folder: folder as FolderPath, purpose: "Storefront" },
		{ name: "Notes", machine, folder: world.t.home as FolderPath, purpose: "Notes" },
	];
	await coordinating(world, world.owner, tea, (ref, ctx) => withTicks(ref, "configure")!.setRepos({ repos }, ctx));
	const model = await modelAnswering(world, ["Fixed."]);
	const started = await asAgents(world, tea, tea.session, (ref, ctx) =>
		ref.start({ repo: "Shop", worktree: { base: "main" }, title: "Login", brief: "Fix login", model }, ctx),
	);
	await saidIn(world, started.thread, (t) => t.includes("Fixed."), "login");
	return started;
}
