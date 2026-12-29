// What a thread's worker answers the server (`ThreadMessages`): what was said in the thread, read off the session's own
// history when the coordinator asks to read it.

import { bool, int, method, obj, oneOf, opt, Session, SessionId, str } from "@earendil-works/pi-roam/v1";
import { EntryText, MessagesFrom, TextFrom, ThreadWords } from "./contract.ts";
import { coordinatorPlugin } from "./plugin.ts";
import { Pulse } from "./watch.ts";

/** A session's messages for the coordinator's server code, served on the session's worker for the server alone. */
export const ThreadMessages = coordinatorPlugin.remote("thread-messages", {
	version: 2,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: {
		pulse: method(obj({ confirm: opt(bool()) }), Pulse),
		resume: method(obj({ task: int(), origin: str() }), oneOf("stale", "offline", "continued")),
		/** What was said after an entry, the oldest first. */
		since: method(obj(MessagesFrom), ThreadWords),
		/** One message whole. */
		text: method(obj(TextFrom), EntryText),
	},
});
