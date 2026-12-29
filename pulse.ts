import { createHash } from "node:crypto";
import { createConnection } from "node:net";
import type { Context } from "@earendil-works/pi-roam/v1";
import { type AssistantMessage, type Conversation, LiveDoc, type Models } from "@earendil-works/pi-roam/v1/worker";
import { type Pulse, quiet } from "./watch.ts";

export function measurement(
	message: AssistantMessage,
	models: Models,
	ref?: { provider: string; modelId: string },
): { origin?: string; pressure?: number } {
	const model = models.getModel(ref?.provider ?? message.provider, ref?.modelId ?? message.model);
	if (!model) return {};
	let origin = "";
	try {
		const url = new URL(model.baseUrl);
		if (url.port !== "0" && ["http:", "https:"].includes(url.protocol)) origin = url.origin;
	} catch {
		/* A provider need not use HTTP. */
	}
	const pressure =
		model.contextWindow > 0 && message.usage.totalTokens > 0
			? Math.floor((100 * message.usage.totalTokens) / model.contextWindow)
			: undefined;
	return { origin, ...(pressure === undefined ? {} : { pressure }) };
}

// Read live slots, not the age of the session. A parked nested call can hold its parent open.
export async function pulse(main: Conversation, ctx: Context): Promise<Pulse> {
	return main.commit(async (tx) => {
		const live = await tx.doc(LiveDoc, main.id);
		if (
			!live.run ||
			live.run.afterRun ||
			live.run.yield ||
			live.generation?.retry ||
			live.compactions?.some((c) => c.retry)
		)
			return quiet;
		const tools = [...(live.tools ?? []), ...(live.nestedTools ?? [])];
		const running = tools.filter(
			(t) =>
				t.status === "running" &&
				!live.nestedTools?.some((child) => child.parentTaskId === t.taskId && child.status !== "done"),
		);
		if (!running.length && tools.some((t) => t.status === "waiting" || t.status === "sleeping")) return quiet;
		const slot = running.find((t) => t.name === "bash" || t.name === "powershell") ?? running[0];
		const task = await tx.task(slot?.taskId ?? live.run.taskId);
		const entries = await tx.scanEntries({ conversationId: main.id, order: "descending" }, 12);
		const answer = entries.items.find((e) => e.model?.[0]?.role === "assistant")?.model?.[0];
		const call =
			answer?.role === "assistant"
				? answer.content.find((c) => c.type === "toolCall" && c.id === slot?.callId)
				: undefined;
		const args =
			slot && "arguments" in slot ? slot.arguments : call?.type === "toolCall" ? call.arguments : undefined;
		const command =
			typeof args?.command === "string"
				? args.command.slice(0, 240)
				: (slot?.name ?? (live.compactions?.length ? "compaction" : "model request"));
		const key = createHash("sha256")
			.update(
				JSON.stringify([
					live.run.taskId,
					live.run.turns,
					entries.items[0]?.id,
					tools,
					live.generation,
					live.compactions,
				]),
			)
			.digest("hex");
		return { active: true, key, command, started: task?.startedAt ?? 0 };
	}, ctx);
}

// No prompt, credentials or application data. Test only the configured provider's socket.
async function reachable(origin: string) {
	if (!origin) return true;
	const url = new URL(origin);
	if (!["http:", "https:"].includes(url.protocol)) return true;
	return new Promise<boolean>((resolve) => {
		const socket = createConnection({
			host: url.hostname,
			port: Number(url.port) || (url.protocol === "https:" ? 443 : 80),
		});
		const finish = (ok: boolean) => {
			clearTimeout(timer);
			socket.destroy();
			resolve(ok);
		};
		const timer = setTimeout(() => finish(false), 2500);
		socket.once("connect", () => finish(true));
		socket.once("error", () => finish(false));
	});
}
export async function resume(main: Conversation, task: number, origin: string, ctx: Context) {
	if (!(await reachable(origin))) return "offline" as const;
	return main.commit(async (tx) => {
		const live = await tx.doc(LiveDoc, main.id);
		if (live.run || live.runFailure?.taskId !== task || live.runFailure.reason !== "model_error")
			return "stale" as const;
		await main.admit(tx, { type: "continue", requestId: `coordinator:continue:${task}` });
		return "continued" as const;
	}, ctx);
}
