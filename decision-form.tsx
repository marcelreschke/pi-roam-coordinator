import { idOf, type SessionId, uuidv7, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import {
	ErrorLine,
	type RequestFormProps,
	useAction,
	useHeld,
	useLinks,
	useMessages,
	useThing,
	useThings,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { useState } from "react";
import { CoordinatorKind } from "./contract.ts";
import styles from "./decision.module.css";
import type { Answer, Card } from "./decision.ts";
import { option, summary } from "./decision.ts";
import { messages } from "./messages.ts";

export function DecisionForm({
	input,
	canAnswer,
	status,
	mine,
	answer,
	decline,
	pending,
	failed,
	refreshing,
	session,
}: RequestFormProps<Card, Answer>) {
	const { t } = useMessages(messages),
		links = useLinks();
	const [selected, select] = useState<number>();
	const [note, setNote] = useState("");
	const { thread, stamp, options, context } = input;
	if (!canAnswer && !refreshing) return status === "resolved" && mine ? <p>{mine.text}</p> : null;
	const text = [selected === undefined ? "" : option(selected, options[selected]!.label), note.trim()]
		.filter(Boolean)
		.join(", ");
	const locked = pending || !canAnswer;
	return (
		<div className={styles.form} data-decision={stamp.number}>
			{context && (
				<a href={links.href({ kind: "thing", workspace: thread, thing: context.thing })}>{context.name}</a>
			)}
			{options.map(({ label, pro, con }, i) => (
				<button
					type="button"
					key={option(i, label)}
					aria-pressed={i === selected}
					disabled={locked}
					onClick={() => select(i === selected ? undefined : i)}
				>
					<strong>{option(i, label)}</strong> {i === 0 && <b data-recommended="">★ {t("recommended")}</b>}
					<span>
						{t("pro")}: {pro}
					</span>
					<span>
						{t("con")}: {con}
					</span>
				</button>
			))}
			<label>
				{t("ownAnswer")}
				<textarea
					rows={2}
					maxLength={7800}
					value={note}
					onChange={(event) => setNote(event.target.value)}
					disabled={pending}
				/>
			</label>
			{failed && <p role="alert">{t("decisionFailed")}</p>}
			<div className={styles.actions}>
				<button
					type="button"
					data-submit-decision=""
					disabled={locked || !text}
					onClick={() => void answer({ thread, stamp, text })}
				>
					{t("sendDecision")}
				</button>
				{session === thread && <Discuss input={input} locked={locked} />}
				<button type="button" disabled={locked} onClick={() => void decline(t("obsolete"))}>
					{t("obsolete")}
				</button>
			</div>
		</div>
	);
}
function Discuss({ input, locked }: { input: Card; locked: boolean }) {
	const hold = useWorkspace(input.thread, ["info"] as const);
	const info = hold.kind === "ready" ? hold.held.data.info : undefined;
	return info?.present && !info.private && info.parent ? (
		<Parent input={input} locked={locked} workspace={info.parent} name={info.name} />
	) : null;
}
const OWN = { kind: CoordinatorKind, from: "here" } as const;
function Parent({
	input,
	locked,
	workspace,
	name,
}: {
	input: Card;
	locked: boolean;
	workspace: WorkspaceId;
	name: string;
}) {
	const things = useThings(workspace, OWN);
	const id = things.kind === "ready" ? things.rows.map((row) => idOf(CoordinatorKind, row)).find(Boolean) : undefined;
	const held = useThing(CoordinatorKind, workspace, id, ["session"] as const);
	const session = held.kind === "ready" ? held.held.data.session : null;
	return session ? <Send session={session} locked={locked} input={input} name={name} /> : null;
}
function Send({ session, input, locked, name }: { session: SessionId; input: Card; locked: boolean; name: string }) {
	const { t } = useMessages(messages),
		links = useLinks();
	const agent = useSessionAgent(session, ["main"] as const);
	const conversation = agent.kind === "ready" ? agent.held.data.main : null;
	const hold = useHeld(AgentConversation, conversation ? { session, conversation } : undefined, [] as const);
	const sender = hold.kind === "ready" ? hold.held.can.send : undefined;
	const action = useAction(sender);
	const [requestId] = useState(() => uuidv7());
	const [sent, setSent] = useState(false);
	if (!sender) return null;
	return (
		<>
			<button
				type="button"
				data-discuss=""
				disabled={locked || action.pending}
				onClick={async () => {
					if (!sent) {
						const result = await action.run((ctx) =>
							sender.submit(
								{
									parts: [t("discussBrief", name, summary(input))],
									to: "agent",
									whenBusy: "followUp",
									requestId,
								},
								ctx,
							),
						);
						if (result.kind !== "done") return;
						setSent(true);
					}
					links.open({ kind: "workspace", workspace: session });
				}}
			>
				{sent ? t("openChat") : t("discuss")}
			</button>
			<ErrorLine text={action.error} />
		</>
	);
}
