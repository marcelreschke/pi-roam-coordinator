// The coordinator plugin on the page: the coordinated workspace's look and make form, the Coordinator's Settings part
// (its goal and limit), the app (a chat beside its threads, or at home the reader's coordinators), its tile on Home,
// how reports and the agents' tools look in a transcript, and the plugin's texts.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	appView,
	CallSplitIcon,
	CheckRow,
	PluginTexts,
	requestForm,
	thingPage,
	workspacePage,
} from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { homePart } from "@earendil-works/pi-roam/v1/web/home";
import { mentionType } from "@earendil-works/pi-roam/v1/web/mentions";
import { entryRenderer, SessionParts } from "@earendil-works/pi-roam/v1/web/transcript";
import { CoordinatorAppView } from "./app.tsx";
import { coordinatorCards } from "./cards.ts";
import { CodingView } from "./coding-view.tsx";
import {
	COORDINATOR_SWITCHES,
	CoordinatedWorkspace,
	CoordinatorApp,
	CoordinatorKind,
	CoordinatorToolsKind,
	ReportEntry,
} from "./contract.ts";
import { Decision } from "./decision.ts";
import { DecisionForm } from "./decision-form.tsx";
import { CoordinatorTile } from "./home-tile.tsx";
import { CoordinatorMake } from "./make.tsx";
import { messages } from "./messages.ts";
import { coordinatorPlugin } from "./plugin.ts";
import { ReportBody } from "./report-entry.tsx";
import { appRoute, SETTINGS } from "./route.ts";
import { CoordinatorSettings, SETTINGS_READ } from "./settings.tsx";
import { TaskMention } from "./task-remote.ts";
import { ThreadHeadItem } from "./thread-head.tsx";

export default defineFacet((_host, self) => {
	mentionType(self, TaskMention, { title: messages.message("tasks"), icon: CallSplitIcon });
	requestForm(self, Decision, DecisionForm, {
		title: messages.message("decision"),
		icon: CallSplitIcon,
		keepDraft: true,
	});
	self.contribute(Translations, messages.translations);
	self.contribute(PluginTexts, [
		{
			locale: "de",
			plugins: {
				[coordinatorPlugin.name]: {
					title: "Koordinator",
					description:
						"Eine Unterhaltung, die die Arbeit koordiniert: Sie teilt sie in Threads auf, jeder eine eigene Sitzung, " +
						"und alle sehen, welche arbeiten, auf sie warten oder fertig sind.",
				},
			},
		},
	]);
	workspacePage(self, CoordinatedWorkspace, {
		title: messages.message("workspace"),
		icon: CallSplitIcon,
		make: { component: CoordinatorMake },
		views: [
			{
				id: coordinatorPlugin.view("embedded"),
				title: messages.message("app"),
				read: ["info"],
				component: CodingView,
				route: appRoute,
			},
		],
	});
	thingPage(self, CoordinatorKind, {
		title: messages.message("coordinator"),
		icon: CallSplitIcon,
		views: [],
		configuration: true,
		settings: { component: CoordinatorSettings, read: SETTINGS_READ },
	});
	switchesPage(self, CoordinatorToolsKind, {
		makeRow: CheckRow,
		title: messages.message("toolsTitle"),
		icon: CallSplitIcon,
		switches: COORDINATOR_SWITCHES,
		note: messages.message("toolsNote"),
		hiddenLine: messages.message("toolsHidden"),
		labels: { make: { label: messages.message("toolMake") } },
	});
	appView(self, {
		id: CoordinatorApp,
		title: messages.message("app"),
		icon: CallSplitIcon,
		component: CoordinatorAppView,
		route: appRoute,
		settingsPiece: SETTINGS,
	});
	self.contribute(SessionParts, [
		{ slot: "header", part: coordinatorPlugin.id("thread-head"), component: ThreadHeadItem },
	]);
	entryRenderer(self, ReportEntry, ReportBody);
	coordinatorCards(self);
	homePart(self, { slot: "tile", part: coordinatorPlugin.id("tile"), component: CoordinatorTile });
});
