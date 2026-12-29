// The worker lends the task tools only to the same conversation that may start threads.
// Keep their previous names so existing prompts and sessions continue to work.
import { agentKind, agentTool, arr, obj, plugin, uuidv7, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool, type HarnessTool } from "@earendil-works/pi-roam/v1/worker/harness";
import { CoordinatorTasks, TaskId, TaskStatus, TaskTitle } from "./task-remote.ts";

const kind = plugin("konni.tasks").kindName("coordinator");
const namespace = {
	name: agentKind(kind),
	description: "Tasks of this coordinator. Read and create tasks, update their status and link threads.",
};
const change = obj({ taskId: TaskId, status: TaskStatus });
const link = obj({ taskId: TaskId, thread: WorkspaceId });

export function taskTools(workspace: WorkspaceId): { ownNamespace: string; tools: readonly HarnessTool[] } {
	const at = { workspace };
	const options = (verb: string) => ({ name: agentTool(kind, verb), scope: "main" as const, namespace });
	return {
		ownNamespace: namespace.name,
		tools: [
			defineTool({
				...options("list"),
				description: "List tasks here and their linked thread IDs.",
				parameters: obj({}),
				structuredOutputSchema: obj({
					tasks: arr(obj({ taskId: TaskId, title: TaskTitle, status: TaskStatus, threads: arr(WorkspaceId) })),
				}),
				replay: "safe",
				execute: async (_, __, context) =>
					chord(async (ctx) => {
						const ref = await ctx.get(CoordinatorTasks, at);
						const list = await ref.tasks.watch(ctx);
						try {
							const links = await ref.references.watch(ctx);
							try {
								const tasks = list.value;
								const references = links.value;
								if (!tasks || !references) throw new Error("Cannot read this task list.");
								return answered({
									tasks: tasks.map(({ taskId, title, status }) => ({
										taskId,
										title,
										status,
										threads: references
											.filter((r) => r.taskId === taskId && !r.document)
											.map((r) => r.workspace),
									})),
								});
							} finally {
								await links.stop();
							}
						} finally {
							await list.stop();
						}
					}, context),
			}),
			defineTool({
				...options("create"),
				description: "Create an open task and return its taskId.",
				parameters: obj({ title: TaskTitle }),
				structuredOutputSchema: obj({ taskId: TaskId }),
				execute: async ({ title }, _, context) =>
					chord(async (ctx) => {
						const taskId = uuidv7();
						await (await ctx.get(CoordinatorTasks, at)).create({ taskId, title: title.trim() }, ctx);
						return answered({ taskId });
					}, context),
			}),
			defineTool({
				...options("update"),
				description:
					"Change the status of a task. Mark it done only after reviewing the report, never just because a run ended.",
				parameters: change,
				structuredOutputSchema: change,
				execute: async (args, _, context) =>
					chord(async (ctx) => {
						await (await ctx.get(CoordinatorTasks, at)).update(args, ctx);
						return answered(args);
					}, context),
			}),
			defineTool({
				...options("link"),
				description: "Link the thread returned by start to an existing task.",
				parameters: link,
				structuredOutputSchema: link,
				execute: async ({ taskId, thread }, _, context) =>
					chord(async (ctx) => {
						await (await ctx.get(CoordinatorTasks, at)).setReference(
							{ target: { taskId, workspace: thread }, linked: true },
							ctx,
						);
						return answered({ taskId, thread });
					}, context),
			}),
		],
	};
}
