import { bool, int, obj, opt, type Static, str } from "@earendil-works/pi-roam/v1";
import type { Run } from "./run.ts";

// Only the latest observation per thread survives. Never persist output or shell arguments.
export const Watch = obj({
	lastTask: int(),
	pressure: int(),
	alerted: str(),
	first: int(),
	failure: int(),
	due: int(),
	origin: str(),
});
export type Watch = Static<typeof Watch>;
export const emptyWatch: Watch = { lastTask: 0, pressure: 0, alerted: "", first: 0, failure: 0, due: 0, origin: "" };
export const Pulse = obj({ active: bool(), key: str(), command: str(), started: int(), pressure: opt(int()) });
export type Pulse = Static<typeof Pulse>;
export const quiet: Pulse = { active: false, key: "", command: "", started: 0 };
export const STALL = 20 * 60_000;
export type Sample = { key: string; since: number };
export function observe(previous: Sample | undefined, pulse: Pulse, now: number): Sample | undefined {
	if (!pulse.active) return undefined;
	return previous?.key === pulse.key ? previous : { key: pulse.key, since: now };
}
export function failureKind(text: string) {
	if (
		/compact(?:ion|ing)? (?:was |has )?(?:abort|fail|interrupt)|context (?:window|length|overflow)|context_length_exceeded|prompt is too long/i.test(
			text,
		)
	)
		return "compaction";
	if (
		/\b(401|402|403|407|429)\b|auth|api.?key|credential|billing|payment|credit|quota|forbidden|account|token expired|invalid.token|insufficient.funds|usage.limit|subscription|permission|balance|sign.?in|log.?in/i.test(
			text,
		)
	)
		return "other";
	return /^model_error:/i.test(text) &&
		/fetch failed|failed to fetch|network|stream disconnected|stream closed|websocket (?:error|closed)|other side closed|stream ended before|connection to the provider was reset|EPIPE|ECONNABORTED|connection (?:error|lost|reset|closed|terminated|refused|timed out)|socket hang up|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|ENETUNREACH|UND_ERR_(?:CONNECT_TIMEOUT|SOCKET)/i.test(
			text,
		)
		? "network"
		: "other";
}

export function afterRun(previous: Watch, run: Run, now: number, eligible: boolean) {
	const pressure = run.pressure ?? previous.pressure;
	const state = { ...emptyWatch, lastTask: run.task ?? previous.lastTask, pressure, first: previous.first };
	const failure = run.outcome === "failed" ? failureKind(run.text) : undefined;
	if (eligible && failure === "network" && run.task && run.first && run.first !== previous.first) {
		return {
			state: { ...state, first: run.first, failure: run.task, due: now + 15_000, origin: run.origin ?? "" },
			run: { ...run, news: false },
		};
	}
	if (failure === "compaction")
		return {
			state,
			run: {
				...run,
				text: `Compaction failed. Start a fresh thread with a progress summary, the branch and the last commit.\n${run.text}`,
			},
		};
	return { state, run };
}
