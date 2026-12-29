// Wire mirror of konni.tasks/coordinator-contract.ts v1. No import from, or dependency on, the optional plugin.
import {
	arr,
	bool,
	method,
	nullable,
	obj,
	oneOf,
	opt,
	plugin,
	Server,
	type Static,
	str,
	WorkspaceId,
	whileFollowed,
} from "@earendil-works/pi-roam/v1";

import { defineMentionType } from "@earendil-works/pi-roam/v1/mentions";
import { coordinatorPlugin } from "./plugin.ts";

const uuid = {
	max: 36,
	pattern: "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$",
} as const;
const id = str(uuid);
export const TaskMention = defineMentionType(coordinatorPlugin.id("task"), obj({ taskId: id }));
const title = str({ min: 1, max: 500, pattern: "\\S" });
const status = oneOf("open", "inProgress", "done");
const task = obj({
	priority: opt(nullable(oneOf("urgent", "high", "medium", "low"))),
	assignee: opt(
		nullable(
			obj({
				kind: oneOf("person", "agent", "thread"),
				name: str({ min: 1, max: 160, pattern: "\\S" }),
				id: opt(str({ min: 1, max: 256 })),
			}),
		),
	),
	originId: opt(str()),
	tagIds: opt(arr(id)),
	taskId: id,
	title,
	sectionId: nullable(id),
	status,
	dueDate: nullable(str({ max: 10, pattern: "^[0-9]{4}-[0-9]{2}-[0-9]{2}$" })),
	parentId: opt(id),
	statusSource: opt(
		obj({ provider: str({ min: 1, max: 128 }), context: str({ max: 400 }), id: str({ min: 1, max: 400 }) }),
	),
});
export type Task = Static<typeof task>;
const reference = obj({ workspace: str<WorkspaceId>(uuid), document: opt(id), taskId: opt(id) });
export const CoordinatorTasks = plugin("konni.tasks").remote("coordinator", {
	version: 1,
	params: { workspace: WorkspaceId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: {
		source: whileFollowed(WorkspaceId),
		tasks: whileFollowed(nullable(arr(task))),
		references: whileFollowed(nullable(arr(reference))),
	},
	methods: {
		share: method(obj({ source: WorkspaceId })),
		create: method(obj({ taskId: id, title })),
		update: method(obj({ taskId: id, status })),
		reorder: method(obj({ taskId: id, before: nullable(id) })),
		setReference: method(obj({ target: reference, linked: bool() })),
	},
});
export { id as TaskId, title as TaskTitle, status as TaskStatus };
