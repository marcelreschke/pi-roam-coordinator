// A run of the session's main conversation that just ended, as the server is told of it (`runEnded`): read at once, from
// the run's own first entry to its last, so nothing of another run gets into it.

import {
	type Context,
	type EpochMs,
	epochNow,
	NO_TIME,
	Question,
	type RequestId,
	SessionRequests,
} from "@earendil-works/pi-roam/v1";
import { chord, type EntryId, type EntryRecord, type GenerationHooks } from "@earendil-works/pi-roam/v1/worker";
import { Decision } from "./decision.ts";
import { readRun, type Source, saidAt } from "./history.ts";
import { measurement } from "./pulse.ts";
import type { Run } from "./run.ts";

type OnRunEnd = GenerationHooks["onRunEnd"];
type End = Parameters<OnRunEnd>[0];
type Api = Parameters<OnRunEnd>[1];

/** Ends that are nobody's news: a Stop, a fresh context, nothing to answer. */
const STOPPED: ReadonlySet<string> = new Set(["aborted", "reset", "nothing_to_answer"]);

/** How many entries one read takes. */
const PAGE = 100;

/** The run that ended with `end`; `whole` as `Source` has it. `undefined` for one that placed nothing. */
export async function runEnded(end: End, api: Api, whole: Source["whole"], context: Context): Promise<Run | undefined> {
	const endedAt = epochNow();
	const { first, last } = end;
	if (first === undefined || last === undefined) return undefined;
	const back: Source["back"] = async (newest, limit) => {
		// Cast: an entry's id is its number.
		const query = { maxEntryId: newest as EntryId, order: "descending" } as const;
		return (await api.entries(query, limit, undefined, context)).items;
	};
	const isQuestion = async (request: string) =>
		chord(async (ctx) => {
			if (ctx.principal?.kind !== "worker") return false;
			const requests = await ctx.get(SessionRequests, { session: ctx.principal.session });
			const row = await requests.read({ request: request as RequestId }, ctx);
			return row.type === Decision.name || row.type === Question.name;
		}, context);
	const entries = await entriesOf(first, last, api, context);
	const answer = entries.findLast((e) => e.model?.[0]?.role === "assistant")?.model?.[0];
	const { text, ...read } = await readRun(entries, { back, whole, isQuestion });
	const before = await lastSaidBefore(first, back);
	return {
		...read,
		first,
		task: end.taskId,
		...(answer?.role === "assistant" ? measurement(answer, api.models) : {}),
		...outcomeOf(end, text),
		run: last,
		endedAt,
		before,
	};
}

/** How it ended, with its answer or what failed. */
function outcomeOf(end: End, text: string): Pick<Run, "outcome" | "text"> {
	if (end.kind === "answered") return { outcome: "answered", text };
	if (STOPPED.has(end.reason)) return { outcome: "stopped", text: "" };
	return { outcome: "failed", text: end.detail ? `${end.reason}: ${end.detail}` : end.reason };
}

async function entriesOf(first: EntryId, last: EntryId, api: Api, context: Context): Promise<EntryRecord[]> {
	const entries: EntryRecord[] = [];
	const query = { minEntryId: first, maxEntryId: last, order: "ascending" } as const;
	for (let cursor: Parameters<Api["entries"]>[2]; ; ) {
		const page = await api.entries(query, PAGE, cursor, context);
		entries.push(...page.items);
		if (page.next === undefined) return entries;
		cursor = page.next;
	}
}

/** When something was last said before entry `first`: later than the server last heard of, and it missed something. */
async function lastSaidBefore(first: EntryId, back: Source["back"]): Promise<EpochMs> {
	if (first <= 1) return NO_TIME;
	// One page: a run's end is among the newest entries before the next one's start.
	return (await back(first - 1, PAGE)).map(saidAt).find((at) => at !== NO_TIME) ?? NO_TIME;
}
