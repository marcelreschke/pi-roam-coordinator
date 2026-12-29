import {
	arr,
	checkValue,
	int,
	obj,
	opt,
	participant,
	SessionId,
	type Static,
	str,
	type ThingId,
} from "@earendil-works/pi-roam/v1";
import { coordinatorPlugin } from "./plugin.ts";

const words = (max: number) => str({ min: 1, max, pattern: "\\S" });
export const DecisionFields = {
	question: words(480),
	options: arr(obj({ label: words(65), pro: words(125), con: words(125) }), { min: 2, max: 6 }),
	context: opt(obj({ thing: str<ThingId>({ min: 1, max: 128 }), name: words(120) })),
};
export const DecisionArgs = obj(DecisionFields);
// The server allocates the same number on a retry. The stamp binds the checked answer to the asking worker.
export const Stamp = obj({ number: int({ min: 1 }), key: str({ min: 36, max: 36 }) });
export const Invocation = obj({ call: words(512) });
const Reply = obj({ stamp: Stamp, thread: SessionId, text: words(8000) });
export const Decision = coordinatorPlugin.request("decision", {
	version: 1,
	input: obj({ ...DecisionFields, stamp: Stamp, thread: SessionId }),
	answer: Reply,
	raisedBy: "agents",
	workerRaise: true,
	answeredBy: { atLeast: participant },
	describe: ({ stamp, question }) => `#${stamp.number} · ${question}`,
	validateAnswer(input, answer) {
		if (
			answer.thread !== input.thread ||
			answer.stamp.number !== input.stamp.number ||
			answer.stamp.key !== input.stamp.key
		)
			throw Error("Wrong question");
	},
});
export type Card = Static<typeof Decision.input>;
export type Answer = Static<typeof Reply>;
export function reply(value: unknown): Answer | undefined {
	return checkValue(Reply, value) === undefined ? (value as Answer) : undefined;
}
export function option(index: number, label: string) {
	return `${String.fromCharCode(97 + index)}) ${label}`;
}
export function summary(input: Card) {
	return [
		`#${input.stamp.number} · ${input.question}`,
		...input.options.map(
			({ label, pro, con }, i) => `${option(i, label)}${i === 0 ? " ★" : ""} (+ ${pro} / − ${con})`,
		),
	].join("\n");
}
