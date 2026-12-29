// The coordinator plugin on a session's worker: a part on the Coordinator of the workspace the session is in (the nearest
// one held, living right above the session). It gives the coordinator's own session the thread tools (`tools.ts`), any
// other shared session there tools for notes and decisions, each its prompt section (`prompts.ts`), and tells the server
// when a run of the main conversation ended; as it reads it off the conversation (`run-end.ts`).
//
// A session elsewhere (also one in a place below the Coordinator's) gets nothing of that, and so do subagents: they
// work for their session's main agent. One someone made Private is told where it is; its reports wait until it is shared. Every
// session whose place allows it gets the tool that makes a coordinator (`make-tool.ts`).

import {
	agentKind,
	agentTool,
	contribute,
	defineFacet,
	type NativeWatchable,
	sessionOf,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { chord, GenerationTask, hook, type PromptSection, ToolTask } from "@earendil-works/pi-roam/v1/worker";
import {
	againAll,
	againWhen,
	getThingWith,
	type HarnessPart,
	type HeldThing,
	KindTools,
	type SessionObjects,
	switchedTools,
	switchesTools,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { mentionExpander } from "@earendil-works/pi-roam/v1/worker/mentions";
import { COORDINATOR_SWITCHES, CoordinatedWorkspace, CoordinatorKind, CoordinatorToolsKind } from "./contract.ts";
import { makeTool } from "./make-tool.ts";
import { coordinatorPlugin } from "./plugin.ts";
import { coordinatorText, privateText, threadText } from "./prompts.ts";
import { measurement } from "./pulse.ts";
import { runEnded } from "./run-end.ts";
import { TaskMention } from "./task-remote.ts";
import { taskTools } from "./task-tools.ts";
import { serveThreadMessages } from "./thread-messages.ts";
import { coordinatorTools, decisionTools, noteTool } from "./tools.ts";
import { Turns } from "./turns.ts";

type HeldCoordinator = HeldThing<typeof CoordinatorKind>;

const bounded = hook(ToolTask, {
	beforeTool: (call) => {
		if (call.name === "bash" || call.name === "powershell") {
			const { timeout } = call.arguments;
			if (typeof timeout !== "number" || !Number.isFinite(timeout) || timeout <= 0)
				return {
					block: "Coordinator thread: set timeout in seconds (a positive number) on each shell call, including calls inside Code Mode.",
				};
		}
		return undefined;
	},
});

/** The namespace of the tool making a coordinator: its workspace kind's agent form. */
const COORDINATORS = {
	name: agentKind(CoordinatedWorkspace.name),
	description: "Coordinators: places where one conversation hands work to threads.",
};

/** The tool that asks a person something. */
const ASK = agentTool(Workspace.name, "ask");

/** The most questions remembered whole: those of the run under way; the history keeps the start of older ones. */
const QUESTIONS_MAX = 50;

export default defineFacet((host, self) => {
	/** Runs are told in the order they ended. */
	const turns = new Turns();
	mentionExpander(self, TaskMention, {
		ids: ({ taskId }) => [["taskId", taskId]],
		available: async () => ({ kind: "readable" }),
		expand: async ({ taskId }) => ({
			kind: "expanded",
			attributes: [],
			content: [
				{ type: "text", text: `konni.tasks taskId: ${taskId}. Verify against the current list before starting.` },
			],
		}),
	});
	/** The whole arguments of the calls that asked a person something, by the call: the history cuts long ones. */
	const questions = new Map<string, string>();
	const remember = (call: string, args: string) => {
		questions.set(call, args);
		for (const oldest of questions.keys()) if (questions.size > QUESTIONS_MAX) questions.delete(oldest);
	};
	const whole = (call: string) => questions.get(call);
	let pressure: number | undefined;
	serveThreadMessages(host, whole, () => pressure);
	const asked = hook(ToolTask, {
		beforeTool: (call) => {
			if (call.name !== ASK) return undefined;
			remember(call.id, JSON.stringify(call.arguments));
			return undefined;
		},
	});
	let here: SessionObjects["here"] | undefined;
	switchedTools(self, CoordinatorToolsKind, [makeTool(() => here)], COORDINATORS);
	switchesTools(self, CoordinatorToolsKind, {
		description: "Which tools for making coordinators the agents of a place have.",
		names: COORDINATOR_SWITCHES,
		seed: "Coordinator tools",
		// No tool of its own: the place where a part is handed the session's objects, which `make` needs. (A second part
		// on the same kind is refused, and a function for the switched tools came after Pi Roam 1.12.)
		own: (objects) => {
			here = objects.here;
			return [];
		},
	});
	contribute(host, coordinatorPlugin.id("thread-part"), (part) => {
		const available = part.derive(
			[part.registry(KindTools)],
			([tools]) => tools.get("konni.tasks.tasks")?.value.instructions?.startsWith("Coordinator tasks v1:") === true,
		);
		thingHarness(part, CoordinatorKind, (things, objects) => {
			const held = things.at(-1);
			return held === undefined || held.depth !== 1
				? {}
				: partOf(
						held,
						objects,
						asked,
						ending(held, objects, whole, turns, (value) => {
							pressure = value;
						}),
						available,
						remember,
					);
		});
	});
});

type Hook = NonNullable<HarnessPart["hooks"]>[number];

/**
 * What a session right below the Coordinator `held` gets, by its role there; `asked` remembers a thread's questions,
 * `ending` tells of its runs.
 */
function partOf(
	held: HeldCoordinator,
	objects: SessionObjects,
	asked: Hook,
	ending: Hook,
	tasks: NativeWatchable<boolean>,
	remember: (call: string, args: string) => void,
): HarnessPart {
	const session = withTicks(held.ref, "read")?.session;
	// Not read yet, or taken away: nothing until the grant gives it.
	if (session === undefined) return {};
	const role = roleOf(held, objects);
	// The role follows whose session is the coordinator's, known once it is made, and whether this one is Private.
	const again = againAll(
		againWhen([session], (now) => now),
		againWhen([objects.here.info], (info) => info.present && info.private),
	);
	switch (role) {
		case "none":
			return { again };
		case "private":
			// Its runs too: the coordinator hears of them once the session is shared again.
			return { again, prompt: [sectionOf(held, objects)], hooks: [asked, ending] };
		case "coordinator": {
			const parent = objects.here.info.value.parent;
			const optional = tasks.value && parent ? taskTools(parent) : undefined;
			return {
				again: againAll(
					again,
					againWhen([tasks], (x) => x),
				),
				...(optional ? { ownNamespace: optional.ownNamespace } : {}),
				description: "The workspace's threads: start one for a piece of work, tell it more, look, stop, resolve.",
				tools: [...coordinatorTools(held.thing), ...(optional?.tools ?? [])],
				prompt: [sectionOf(held, objects)],
				hooks: [ending],
			};
		}
		case "thread":
			return {
				again,
				description:
					"The workspace's coordinator: ask a person for a decision, read their answer, note where your work stands.",
				tools: [noteTool(held.thing), ...decisionTools(held.thing, remember)],
				prompt: [sectionOf(held, objects)],
				hooks: [bounded, asked, ending],
			};
	}
}

/**
 * Whether the session is the coordinator's own, one of its threads, one its people made Private, or none of these yet
 * (`none`: no coordinator known).
 */
function roleOf({ ref }: HeldCoordinator, { here }: SessionObjects): "coordinator" | "thread" | "private" | "none" {
	const session = withTicks(ref, "read")?.session.value ?? null;
	const info = here.info.value;
	if (session === null) return "none";
	if (session === sessionOf(info.workspace)) return "coordinator";
	return info.present && info.private ? "private" : "thread";
}

/** The main conversation's section: how the coordinator works, or what a thread is there. */
function sectionOf(held: HeldCoordinator, objects: SessionObjects): PromptSection {
	return {
		key: "coordinator",
		render: ({ conversationId }) => {
			const read = withTicks(held.ref, "read");
			if (read === undefined || !isMain(conversationId, objects)) return undefined;
			const goal = read.goal.value ?? "";
			switch (roleOf(held, objects)) {
				case "none":
					return undefined;
				case "private":
					return privateText({ goal });
				case "coordinator":
					return coordinatorText({ goal });
				case "thread":
					return threadText({ goal }, read.online.value);
			}
		},
	};
}

/** Tells the server of each run of the session's main conversation as it ends. */
function ending(
	held: HeldCoordinator,
	objects: SessionObjects,
	whole: (call: string) => string | undefined,
	turns: Turns,
	measured: (value: number | undefined) => void,
): Hook {
	let latest: { task: number; usage: ReturnType<typeof measurement> } | undefined;
	return hook(GenerationTask, {
		afterResponse: async (message, api, context) => {
			if (!isMain(api.conversationId, objects)) return;
			const usage = measurement(message, api.models, (await api.agent(context)).model);
			latest = { task: api.taskId, usage };
			measured(usage.pressure);
		},
		onRunEnd: async (end, api, context) => {
			if (!isMain(api.conversationId, objects)) return;
			const current = latest?.task === end.taskId ? latest.usage : {};
			const reading = runEnded(end, api, whole, context);
			await turns.in("ended", async () => {
				const run = await reading;
				if (run === undefined) return;
				await chord(
					async (ctx) =>
						(await getThingWith(CoordinatorKind, held.thing, "report", ctx)).ended({ ...run, ...current }, ctx),
					context,
				);
			});
		},
	});
}

/** Whether `conversation` is the session's main one: a subagent works for its session, never for the coordinator. */
function isMain(conversation: Parameters<typeof conversationKey>[0], { agent }: SessionObjects): boolean {
	return agent.main.value === conversationKey(conversation);
}
