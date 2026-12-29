import { BoardKind } from "@earendil-works/pi-roam/v1/canvas";
// The app in a browser on a real server with faux models, at desktop and phone width: a coordinator with threads that
// ask, work, are done and resolved. What a person does there goes through the page: a question answered in the overview,
// a thread opened, written to and resolved, and Back from each step. With `COORDINATOR_SHOTS` naming a folder it leaves
// screenshots there. Runs only with `CHROMIUM_BIN`.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	type FolderPath,
	idOf,
	MyMarks,
	type SessionId,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { Machine, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { WidgetKind } from "@earendil-works/pi-roam/v1/html-widgets";
import { ServerRuntime, type Submitted } from "@earendil-works/pi-roam/v1/server";
import { ReadAt } from "@earendil-works/pi-roam/v1/sessions";
import {
	type Browser,
	callAnswer,
	DESKTOP,
	owner as machineOwner,
	type OpenedPage,
	openPage,
	PHONE,
	person,
	TEST_MODEL_PROVIDER,
	type Viewport,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import {
	addShop,
	as,
	coordinating,
	coordinatorAnswering,
	makePlace,
	mentionsIn,
	modelAnswering,
	moving,
	newSession,
	notesOf,
	pluginCopy,
	questionsFor,
	readRelease,
	saidIn,
	say,
	script,
	seeded,
	sessionsIn,
	startOn,
	type Tea,
	TOOLS,
	type World,
	worldOf,
} from "./world.ts";

const tasksPlugin = process.env.TASKS_PLUGIN;
const SHOTS = process.env.COORDINATOR_SHOTS;

const BROWSER = {
	timeout: 120_000,
	skip: process.env.CHROMIUM_BIN === undefined ? "no CHROMIUM_BIN" : false,
};

let plugin: string;
let page: OpenedPage;

beforeEach(async () => {
	plugin = await pluginCopy();
	// Never run the signed-in gh in a browser test. The copied plugin invokes only this fixture.
	const file = join(plugin, "catalog.ts");
	const source = await readFile(file, "utf8");
	const fake = join(plugin, "gh.cjs");
	await writeFile(
		fake,
		`const [verb,sub,url,folder]=process.argv.slice(2);
if(verb==='api'){
if(process.argv.includes('user'))console.log('marcel');else for(const [github,description] of [['studio/shop','Webshop'],['studio/mobile','Mobile App'],['marcel/notes','Dokumentation'],['studio/broken','Testprojekt']])console.log(JSON.stringify({github,description,push:true,main:'main'}));
}else if(verb==='repo'&&sub==='clone'&&url.endsWith('studio/mobile')&&folder.includes('/pi-roam-test-')){
const git=(...args)=>require('node:child_process').execFileSync('git',args,{cwd:folder});git('init','-q','-b','main');git('remote','add','origin',url);
}else process.exit(1);`,
	);
	const patched = source.replaceAll('["gh",', `[${JSON.stringify(process.execPath)},${JSON.stringify(fake)},`);
	assert.ok(!patched.includes('"gh"'));
	await writeFile(file, patched);
});

afterEach(async () => {
	const { errors } = page.browser;
	await page.close(context);
	await rm(plugin, { recursive: true, force: true });
	assert.deepEqual(errors, []);
});

/** Opens a page as the owner at `viewport`, in `colorScheme`; the world of its server. */
async function opened(viewport: Viewport, colorScheme: "light" | "dark" = "light", more: readonly string[] = []) {
	page = await openPage(
		{ plugins: [plugin, TEST_MODEL_PROVIDER, ...more], as: machineOwner, viewport, colorScheme },
		context,
	);
	return worldOf(page.server);
}

const shown = (selector: string) =>
	`document.querySelector(${JSON.stringify(selector)})?.checkVisibility({ visibilityProperty: true, opacityProperty: true }) === true`;

/** A coordinator whose threads ask, work, are done and resolved. */
async function busy(
	world: World,
	command = "sleep 240",
): Promise<Tea & { readonly black: SessionId; readonly green: SessionId }> {
	const green = await modelAnswering(world, [
		script(
			"return await tools.pi__markdown_documents__document__make({ name: 'Green tea', markdown: '# Green tea\\n\\nHeat water to 70-80 °C. Use 2-3 g of leaves per cup. Steep for 2-3 minutes.' });",
		),
		"The green tea note is written, with the three lines.\n\nIt is the document **Green tea**.",
		"Lemon is in the note now.",
	]);
	const black = await modelAnswering(world, [
		script(
			"return await tools.pi__things__workspace__ask({ question: 'Which black tea strength do you prefer?', choices: ['Light (recommended)', 'Strong'], why: 'The note names one amount of leaves.' });",
		),
		"I asked how strong it should be.",
		"The black tea note is written: 2 g, three minutes.",
	]);
	const slow = await modelAnswering(world, [callAnswer("bash", { timeout: 90, command }), "Prices checked."]);
	const start = (title: string, brief: string, model: object) =>
		`${TOOLS}start({ title: '${title}', brief: '${brief}', words: 'Notes on green and black tea, and check the shop prices', model: ${JSON.stringify(model)} })`;
	const tea = await coordinatorAnswering(
		world,
		[
			script(
				`return await Promise.all([${start("Write the green tea note", "Write it", green)}, ` +
					`${start("Write the black tea note", "Ask how strong, then write it", black)}, ` +
					`${start("Compare the shop prices", "Compare them", slow)}]);`,
			),
			"Three threads are on it: the green tea note, the black tea note and the shop prices. The black tea one will ask you how strong you like it.",
			"The green tea note is done: the document **Green tea** has the three lines. The black tea note waits for your answer beside this chat.",
		],
		{ goal: "Short brewing notes for the kitchen wall, one per tea" },
	);
	const old = await newSession(world, tea.place, "Pick a font for the wall", {
		model: await modelAnswering(world, ["Set in the serif you liked."]),
	});
	await say(world, old, "Pick a font");
	await notesOf(world, world.owner, tea, ([note]) => (note?.line ?? "") !== "", "the old thread");
	await coordinating(world, world.owner, tea, (ref, ctx) =>
		withTicks(ref, "mark")!.setResolved({ thread: old, resolved: true }, ctx),
	);
	// Read: a resolved thread nobody looked into yet still counts as new.
	await as(world, world.owner, async (ctx) => {
		const marks = await ctx.get(MyMarks, {});
		await marks.set({ workspace: old, row: old, mark: ReadAt.name, value: Date.now() }, ctx);
	});
	await say(world, tea.session, "Notes on green and black tea, and check the shop prices");
	await questionsFor(world, world.owner);
	await saidIn(world, tea.session, (text) => text.includes("The green tea note is done"), "the report");
	const sessions = await sessionsIn(world, world.owner, tea.place, (names) => names.length === 5, "the threads");
	return {
		...tea,
		black: sessions.get("Write the black tea note")!,
		green: sessions.get("Write the green tea note")!,
	};
}

async function expectEmbedded(b: Browser, tea: Tea) {
	await b.wait(
		shown(
			`[data-coding-hosted-view] [data-coordinator-screen="${tea.place}"] [data-transcript-session="${tea.session}"] [data-composer]`,
		),
	);
	await b.wait(shown("[data-coding-sidebar]"));
}

const codingRow = (id: string) => `[data-coding-row="${id}"]`;

describe("the app", () => {
	const threadRail = process.env.THREADS_PLUGIN;
	const contextTab = '[data-pane-tab="context"] [role=tab], [data-coordinator-tab="context"]';
	const resultRow = (thing: string) => `[data-coordinator-result="${thing}"]`;

	for (const mode of ["light", "dark"] as const)
		it(
			`edits a coordinator task in ${mode} and requests a linked thread`,
			{ ...BROWSER, skip: BROWSER.skip || !tasksPlugin },
			async () => {
				const world = await opened({ ...DESKTOP, width: 1440 }, mode, [tasksPlugin!]);
				const tools = "tools.konni__tasks__coordinator__";
				const model = await modelAnswering(world, [
					script(
						`if (['list','create','update','link'].some(verb=>('konni__tasks__coordinator__'+verb) in tools)) throw Error('Task tools leaked into a child session');
 return await tools.pi__things__workspace__ask({question:"Which tea should we brew?",choices:["Green","Black"]});`,
					),
					"Waiting for your choice.",
				]);
				const tea = await coordinatorAnswering(
					world,
					[
						script(
							`const {tasks}=await ${tools}list({});const {taskId}=tasks.find(t=>t.title==='Choose a tea');const cups=await ${tools}create({title:'Prepare tasting cups'});await ${tools}update({taskId:cups.taskId,status:'inProgress'});const {thread}=await ${TOOLS}start({title:'Taste test',brief:'Ask about the tea.',model:${JSON.stringify(model)}});await ${tools}link({taskId,thread});return await ${tools}update({taskId,status:'inProgress'});`,
						),
						"The tasting is underway.",
						"The tasting needs your answer.",
					],
					{ goal: "Write a brewing guide for the kitchen." },
				);
				const b = page.browser;
				await page.open(`/at/w/${tea.place}`);
				await expectEmbedded(b, tea);
				const tab = '[data-pane-tab="tasks"] [role=tab]';
				await b.wait(shown(tab));
				await b.click(tab);
				const input = "input[data-task-new],[data-task-new] input";
				await b.wait(shown(input));
				for (const title of ["Choose a tea", "Check brewing times", "Print the kitchen guide"]) {
					await b.type(input, title);
					await b.click("[data-coordinator-tasks] form button");
					await b.wait(`document.querySelector('[data-coordinator-tasks]').innerText.includes('${title}')`);
				}
				const item = "[data-task-row]";
				const titles = "[data-task-row] [data-done]";
				const first = await b.text(titles);
				await b.click(`${item} button[aria-label="Nach unten"], [data-task-row] button[aria-label="Move down"]`);
				await b.wait(`document.querySelector('${titles}').innerText!==${JSON.stringify(first)}`);
				await b.click(`${item} input`);
				await b.wait(shown("[data-done=true]"));
				await b.click(`${item} input`);
				await b.wait(`!document.querySelector('[data-done=true]')`);
				await b.evaluate(
					`Array.from(document.querySelectorAll('${titles}')).find(el=>el.innerText==='Choose a tea').click()`,
				);
				await b.wait(shown("[data-task-start]"));
				await shot(b, `task-detail-${mode}`);
				const taskId = await b.evaluate<string>(
					`Array.from(document.querySelectorAll('${titles}')).find(el=>el.innerText==='Choose a tea').closest('[data-task-row]').dataset.taskRow`,
				);
				await b.click("[data-task-start]");
				await b.wait(shown("[data-coordinator-tasks] aside [data-waiting=true]"));
				assert.match(await b.text("[data-coordinator-tasks] aside"), /Taste test/);
				const chat = await b.text(`[data-transcript-session="${tea.session}"]`);
				assert.match(chat, /Choose a tea/);
				assert.ok(!chat.includes(taskId));
				const mention = (await mentionsIn(world, tea.session)).find((m) => m.label === "Choose a tea");
				assert.deepEqual(mention?.subject, { taskId });
				assert.equal(
					await b.evaluate(`document.querySelector('[data-coordinator-tasks] select').value`),
					"inProgress",
				);
				await b.click("[data-coordinator-tasks] aside button");
				await b.wait(shown(input));
				await b.wait(shown('input[aria-label="Prepare tasting cups"]'));
				await b.click('input[aria-label="Check brewing times"]');
				await b.wait(shown("[data-done=true]"));
				await b.settled("[data-coordinator-tasks]");
				await shot(b, `task-desktop-${mode}`);
				for (const [name, size] of [
					["ipad", { ...DESKTOP, width: 1024, height: 768 }],
					["phone", PHONE],
				] as const) {
					await b.size(size);
					await b.wait(shown(input));
					await b.settled("[data-coordinator-tasks]");
					await shot(b, `task-${name}-${mode}`);
				}
			},
		);
	it(
		"shares a coordinator task list explicitly and restores the local list",
		{ ...BROWSER, skip: BROWSER.skip || !tasksPlugin },
		async () => {
			const world = await opened({ ...DESKTOP, width: 1440 }, "light", [tasksPlugin!]);
			const first = await coordinatorAnswering(world, ["Ready"]);
			const { CoordinatedWorkspace } = await import("../contract.ts");
			const other = await makePlace(world, world.pi, CoordinatedWorkspace.name, "Kitchen", {});
			const b = page.browser;
			const input = "input[data-task-new],[data-task-new] input";
			const go = async (place: WorkspaceId) => {
				await page.open(`/at/w/${place}/-/~tasks?app=pi.coding.app`);
				await b.wait(shown(input));
			};
			const add = async (title: string) => {
				await b.type(input, title);
				await b.click("[data-coordinator-tasks] form button");
				await b.wait(`document.querySelector('[data-coordinator-tasks]').innerText.includes('${title}')`);
			};
			await go(first.place);
			await add("Order mint");
			await go(other);
			await add("Clean cups");
			async function change(source: WorkspaceId) {
				await b.wait(shown("[data-coordinator-tasks] summary"));
				await b.click("[data-coordinator-tasks] summary");
				await b.wait(shown("[data-task-source]"));
				await b.evaluate(
					`(()=>{const select=document.querySelector('[data-task-source]'); select.value='${source}';select.dispatchEvent(new Event('change',{bubbles:true}))})()`,
				);
				await b.click("[data-coordinator-tasks] details button");
			}
			await change(first.place);
			await b.wait(shown('input[aria-label="Order mint"]'));
			assert.doesNotMatch(await b.text("[data-coordinator-tasks]"), /Clean cups/);
			await add("Buy ginger");
			await b.wait(shown("[data-coordinator-screen] [data-composer]"));
			await shot(b, "task-sharing");
			await change(other);
			await b.wait(shown('input[aria-label="Clean cups"]'));
			assert.doesNotMatch(await b.text("[data-coordinator-tasks]"), /Buy ginger/);
			await go(first.place);
			await b.wait(shown('input[aria-label="Buy ginger"]'));
		},
	);
	it("adds a tab when the coordinator shows a document without switching away from Threads", BROWSER, async () => {
		const world = await opened(DESKTOP);
		const tea = await coordinatorAnswering(world, [
			script(
				'const { document } = await tools.pi__markdown_documents__document__make({name:"Kitchen plan",markdown:"# Steep"});return await tools.pi__things__workspace__open({thing:document});',
			),
			"Ready.",
		]);
		const b = page.browser;
		await page.open(`/at/w/${tea.place}`);
		await expectEmbedded(b, tea);
		await b.wait(shown("[data-pane-tabs]"));
		assert.equal(await b.evaluate(`document.querySelector('[data-pane-tab="tasks"]')===null`), true);
		await say(world, tea.session, "Show the plan.");
		await saidIn(world, tea.session, (t) => t.includes("Ready."), "shown");
		await b.settled("[data-pane-tabs]");
		assert.match(await b.text("[data-pane-tabs]"), /Kitchen plan/);
		await b.click('[data-pane-tab^="item:"] [role=tab]');
		await b.wait(shown("[data-pane-layout] [data-markdown-documents-view]"));
		await expectEmbedded(b, tea);
	});
	it("refuses another coordinator’s widget and a mismatched home even on a phone", BROWSER, async () => {
		const world = await opened(DESKTOP);
		const tea = await coordinatorAnswering(world, ["Ready."]);
		const other = await coordinatorAnswering(world, ["Ready."]);
		const widget = await makeWidget(world, other.place);
		const b = page.browser;
		for (const home of [other.place, tea.place]) {
			await page.open(`/at/w/${tea.place}/-/~result/${home}/${widget}?app=pi.coding.app`);
			await expectEmbedded(b, tea);
			await b.wait(shown("[data-coordinator-screen] [data-things-not-available]"));
			await b.size(PHONE);
			await b.settled("[data-coordinator-screen]");
			assert.equal(await b.evaluate(shown("[data-coordinator-screen] [data-things-not-available]")), true);
			await b.size(DESKTOP);
		}
	});
	it("makes a widget with + and a board with Add without leaving Coding", BROWSER, async () => {
		const world = await opened(DESKTOP);
		const tea = await coordinatorAnswering(world, ["Ready."]);
		const b = page.browser;
		await page.open(`/at/w/${tea.place}`);
		await expectEmbedded(b, tea);
		await b.wait(shown("[data-coordinator-new]"));
		const plus = "[data-pane-group-end] [data-coordinator-plus]";
		assert.equal(await b.evaluate(shown(plus)), true);
		await b.click(plus);
		const pick = (kind: string) => `[data-things-make="${kind}"]`;
		await b.wait(shown(pick(WidgetKind.name)));

		await b.click(pick(WidgetKind.name));
		await b.wait(shown("[data-html-widgets-make] textarea"));
		await b.type("[data-html-widgets-make] textarea", "<h1>Tea</h1>");
		await b.click("[data-things-make-go]");
		await b.wait(shown("[data-pane-layout] [data-html-widgets-frame]"));
		await expectEmbedded(b, tea);
		await b.click(contextTab);
		await b.wait(shown("[data-coordinator-add]"));
		await b.click("[data-coordinator-add]");
		await b.wait(shown(pick(BoardKind.name)));
		await b.click(pick(BoardKind.name));
		await b.wait(shown("[data-pane-layout] [data-canvas-surface]"));
		await expectEmbedded(b, tea);
	});
	async function makeWidget(world: World, workspace: WorkspaceId) {
		return as(
			world,
			world.owner,
			async (ctx) =>
				(
					await withTicks(await ctx.get(Workspace, { workspace }), "make")!.makeThing(
						{
							kind: WidgetKind.name,
							name: "Tea timer",
							input: {
								html: `<style>body{background:#f7f5ea;color:#164436;padding:36px;font:18px system-ui} b{font-size:52px;display:block;margin:20px 0}button{background:#164436;color:white;padding:10px 24px;border:0;border-radius:20px;font:inherit}</style><small>GREEN TEA · 75 °C</small><b>02:30</b><button>Start timer</button>`,
							},
						},
						ctx,
					)
				).thing,
		);
	}
	it("opens a thread widget in a Context tab beside the chat", BROWSER, async () => {
		const world = await opened({ ...DESKTOP, width: 1450 }, "dark", threadRail ? [threadRail] : []);
		const tea = await coordinatorAnswering(world, ["Use water at 75 °C. I've put the timer in Context."], {
			goal: "Tea notes for the kitchen",
		});
		const thread = await newSession(world, tea.place, "Green tea");
		const widget = await makeWidget(world, thread);
		await say(world, tea.session, "How should I brew green tea?");
		await saidIn(world, tea.session, (t) => t.includes("timer"), "chat");
		const b = page.browser;
		await page.open(`/at/w/${tea.place}`);
		await expectEmbedded(b, tea);
		await b.click(contextTab);
		await b.wait(shown(resultRow(widget)));
		await b.click(resultRow(widget));
		await b.wait(shown("[data-html-widgets-view]"));
		assert.equal(await b.evaluate(shown("[data-coordinator-screen] [data-html-widgets-view]")), true);
		await expectEmbedded(b, tea);
		assert.match(await b.text("[data-pane-tabs]"), /Tea timer/);
		assert.equal(await b.evaluate(shown("[data-pane-layout] [data-html-widgets-view]")), true);
		await b.settled("[data-html-widgets-view]");
		await b.wait(shown("[data-html-widgets-view] iframe"));
		await b.settled("iframe");
		await shot(b, "context-widget");
		const other = await makeWidget(world, tea.place);
		const select = (id: string) => `[data-pane-tab="item:${id}"] [role=tab]`;
		const close = (id: string) => `[data-pane-close="item:${id}"]`;
		await b.click(contextTab);
		await b.wait(shown(resultRow(other)));
		await b.click(resultRow(other));
		await b.wait(shown(close(other)));
		assert.equal(await b.evaluate(shown(select(widget))), true);
		await b.back();
		await b.wait(shown(resultRow(widget)));
		await b.forward();
		await b.wait(shown(close(other)));
		await b.reload();
		await expectEmbedded(b, tea);
		await b.wait(shown(select(widget)));
		await b.wait(shown(close(other)));
		await b.click(contextTab);
		await b.wait(shown(resultRow(widget)));
		await b.click(resultRow(widget));
		await b.wait(shown(close(widget)));
		assert.equal(await b.evaluate('document.querySelectorAll("[data-pane-close]").length'), 2);
		await coordinating(world, world.owner, tea, (ref, ctx) =>
			withTicks(ref, "mark")!.setResolved({ thread, resolved: true }, ctx),
		);
		await b.click(close(widget));
		await b.wait(shown(close(other)));
		await b.click(close(other));
		await b.wait(shown(resultRow(widget)));
		assert.equal(await b.evaluate('document.querySelectorAll("[data-pane-close]").length'), 0);
		await b.reload();
		await b.wait(shown(resultRow(widget)));
		assert.equal(
			await b.evaluate(`!!document.querySelector('${resultRow(widget)}').closest('[data-old-results]')`),
			false,
		);
	});

	it("switches projects in Coding and keeps the coordinator when navigating threads", BROWSER, async () => {
		const world = await opened({ ...DESKTOP, width: 1500 });
		const b = page.browser;
		const project = async (name: string) => {
			const folder = join(world.t.home, name);
			await mkdir(folder);
			return makePlace(world, world.pi, Project.name, name, { folder });
		};
		await startOn(
			world,
			await modelAnswering(world, ["The first note is about green tea. We can add black tea next."]),
		);
		const kitchen = await project("Kitchen");
		const garden = await project("Garden");
		const kitchenCoordinator = await coordinatorAnswering(world, ["Ready."], {
			in: kitchen,
			goal: "Prepare brewing notes for the kitchen",
		});
		await say(world, kitchenCoordinator.session, "Which note should we start with?");
		await saidIn(world, kitchenCoordinator.session, (text) => text.includes("first note"), "chat");
		const gardenCoordinator = await coordinatorAnswering(world, ["Ready."], {
			in: garden,
			goal: "Plan the herb garden",
		});
		const thread = await newSession(world, kitchenCoordinator.place, "Green tea", {
			model: await modelAnswering(world, ["Use water at 75 °C."]),
		});
		await say(world, thread, "What water temperature should I use?");
		await saidIn(world, thread, (text) => text.includes("75"), "the temperature");
		const open = async (parent: string, tea: Tea) => {
			await b.wait(shown(codingRow(parent)));
			if (!(await b.evaluate(shown(codingRow(tea.place))))) await b.click(`[data-coding-fold="${parent}"]`);
			await b.wait(shown(codingRow(tea.place)));
			await b.click(codingRow(tea.place));
			await expectEmbedded(b, tea);
		};
		const list = "[data-coordinator-overview]";
		const detail = `[data-coordinator-thread="${thread}"] [data-composer]`;
		try {
			await page.open("/?app=pi.coding.app");
			await open(kitchen, kitchenCoordinator);
			await open(garden, gardenCoordinator);
			await b.back();
			await expectEmbedded(b, kitchenCoordinator);
			await b.forward();
			await expectEmbedded(b, gardenCoordinator);
			await b.reload();
			await expectEmbedded(b, gardenCoordinator);
			await open(kitchen, kitchenCoordinator);
			const link = `[data-coordinator-thread-row="${thread}"] a`;
			await b.wait(shown(link));
			await b.wait(`document.body.innerText.includes("The first note")`);
			await b.settled(link);
			await shot(b, "coding");
			await b.click(link);
			await b.wait(shown(detail));
			await expectEmbedded(b, kitchenCoordinator);
			await b.settled(detail);
			await shot(b, "coding-thread");
			await b.back();
			await b.wait(shown(list));
			await b.forward();
			await b.wait(shown(detail));
			await b.reload();
			await b.wait(shown(detail));
			await expectEmbedded(b, kitchenCoordinator);
			await b.open(await b.evaluate<string>("location.href"));
			await b.wait(shown(detail));
			await expectEmbedded(b, kitchenCoordinator);
			await b.click("[data-coordinator-close]");
			await b.wait(shown(list));
			await expectEmbedded(b, kitchenCoordinator);
			await openStandalone(b, kitchenCoordinator);
			await b.wait(`${shown(list)} && !document.querySelector("[data-coding-sidebar]")`);
			await b.click(link);
			await b.wait(shown(detail));
			await page.open(`/at/w/${thread}`);
			await b.wait(shown(detail));
		} catch (e) {
			console.log(await b.evaluate("[location.href,document.body.innerText.slice(0,600)]"));
			await shot(b, "failure");
			throw e;
		}
	});

	for (const standalone of [true, false])
		it(
			`${standalone ? "standalone" : "Coding"}: keeps the dragged chat proportion across reloads, but only splits a desktop`,
			BROWSER,
			async () => {
				const world = await opened(DESKTOP);
				const tea = await coordinatorAnswering(world, ["Ready."]);
				const b = page.browser;
				const divider = "[data-coordinator-divider]";
				const screen = "[data-coordinator-screen]";
				await page.open(`/at/w/${tea.place}`);
				await expectEmbedded(b, tea);
				if (standalone) {
					await openStandalone(b, tea);
					await b.wait(`!document.querySelector("[data-coding-sidebar]")`);
				}
				async function expectShare(share: number) {
					await b.wait(shown(divider));
					assert.equal(await b.evaluate(shown("[data-coding-sidebar]")), !standalone);
					const { width } = await b.box(screen);
					const chat = await b.box(`${screen} h3`);
					assert.ok(Math.abs(chat.width - width * share) < 2, `chat ${chat.width} of ${width}, expected ${share}`);
				}
				await expectShare(0.5);
				const { x, width } = await b.box(screen);
				const { y, height } = await b.box(divider);
				await b.drag(divider, x + width * 0.6, y + height / 2);
				await expectShare(0.6);
				await b.size({ ...DESKTOP, width: DESKTOP.width + 200 });
				await b.reload();
				await expectShare(0.6);
				await b.size(PHONE);
				await b.wait(shown('[data-coordinator-tab="threads"]'));
				assert.equal(await b.evaluate(`document.querySelector("${divider}") === null`), true);
			},
		);

	it("answers a question in the overview, opens, steers and resolves a thread, and goes Back", BROWSER, async () => {
		const world = await opened(DESKTOP);
		const tea = await busy(world);
		const b = page.browser;
		await page.open(`/at/w/${tea.place}/-/~standalone?app=badlogic.coordinator.app`);
		await b.wait(shown(`[data-coordinator-group="waiting"] [data-coordinator-request]`));
		await b.wait(shown(`[data-transcript-session="${tea.session}"]`));
		await b.wait(`document.querySelector("[data-coordinator-waiting]")?.dataset.coordinatorWaiting === "1"`);
		await b.settled("[data-coordinator-request]");
		await b.wait(shown(`[data-coordinator-report="${tea.green}"] [data-coordinator-made]`));
		await shot(b, "1-desktop");
		const groups = await b.evaluate<string[]>(
			`[...document.querySelectorAll("[data-coordinator-group]")].map((group) => group.dataset.coordinatorGroup)`,
		);
		assert.deepEqual(groups, ["waiting", "working", "unread", "resolved"]);

		await b.evaluate(
			`[...document.querySelectorAll("[data-coordinator-request] [role=radio], [data-coordinator-request] input[type=radio]")][0].click()`,
		);
		await b.click("[data-coordinator-request] button[type=submit]");
		await saidIn(world, tea.black, (text) => text.includes("2 g, three minutes"), "the answer taken up");
		await b.wait(`document.querySelector("[data-coordinator-waiting]") === null`);

		await b.click(`[data-coordinator-thread-row="${tea.green}"] a`);
		await b.wait(shown(`[data-coordinator-thread="${tea.green}"] [data-composer]`));
		await b.settled(`[data-coordinator-thread="${tea.green}"]`);
		await shot(b, "2-desktop-thread");
		await b.type(
			`[data-coordinator-thread="${tea.green}"] [data-composer] [contenteditable], [data-coordinator-thread="${tea.green}"] textarea`,
			"Add lemon",
		);
		await b.enter();
		await saidIn(world, tea.green, (text) => text.includes("Lemon is in the note now."), "the thread's answer");
		await b.click("[data-coordinator-resolve]");
		await b.wait(`document.querySelector("[data-coordinator-resolve]")?.dataset.coordinatorResolve === "resolved"`);
		await b.click("[data-coordinator-close]");
		await b.wait(shown("[data-coordinator-overview]"));
		await b.click("[data-coordinator-fold]");
		await b.wait(shown(`[data-coordinator-group="resolved"] [data-coordinator-thread-row="${tea.green}"]`));
		await shot(b, "3-desktop-resolved");

		await b.click(contextTab);
		await b.wait(shown("[data-old-results] summary"));
		assert.equal(await b.evaluate(shown("[data-coordinator-result]")), false);
		await b.click("[data-old-results] summary");
		await b.wait(shown("[data-coordinator-result]"));
		await shot(b, "4-desktop-context");
		await b.click("[data-coordinator-result]");
		await b.wait(`document.body.textContent.includes("Steep for 2-3 minutes")`);
		await shot(b, "5-desktop-document");
		await b.back();
		await b.wait(shown("[data-coordinator-result]"));

		await b.click("[data-coordinator-new]");
		await b.wait(shown(`[data-coordinator-screen] textarea, [data-coordinator-screen] [contenteditable]`));
		await shot(b, "6-desktop-new");
		await b.back();
		await b.click("[data-coordinator-set-up]");
		await b.wait(shown("[data-coordinator-settings-screen]"));
		await b.settled("[data-coordinator-settings-screen]");
		await shot(b, "7-desktop-settings");
		await b.back();
		await b.wait(shown("[data-coordinator-result]"));
	});

	it("is three tabs on a phone, a thread filling the screen", BROWSER, async () => {
		const world = await opened(PHONE);
		const tea = await busy(world);
		const b = page.browser;
		await page.open(`/at/w/${tea.place}`);
		await b.wait(shown(`[data-transcript-session="${tea.session}"] [data-composer]`));
		await b.wait(`document.querySelector("[data-coordinator-waiting]")?.dataset.coordinatorWaiting === "1"`);
		await b.settled("[data-composer]");
		await shot(b, "11-phone-chat");
		await b.click(`[data-coordinator-tab="threads"]`);
		await b.wait(shown("[data-coordinator-request]"));
		await b.settled("[data-coordinator-request]");
		await shot(b, "12-phone-threads");
		await b.click(`[data-coordinator-thread-row="${tea.green}"] a`);
		await b.wait(shown(`[data-coordinator-thread="${tea.green}"] [data-composer]`));
		await b.settled("[data-composer]");
		assert.equal(await b.evaluate(`document.querySelector("[data-coordinator-title]") === null`), true);
		await shot(b, "13-phone-thread");
		await b.back();
		await b.wait(shown("[data-coordinator-request]"));
		await b.click(contextTab);
		await b.wait(shown("[data-coordinator-result]"));
		await shot(b, "14-phone-context");
		await b.click("[data-coordinator-result]");
		await b.wait(shown("[data-coordinator-screen] [data-markdown-documents-view]"));
		await b.click("[data-coordinator-back]");
		await b.wait(shown("[data-coordinator-result]"));
		await page.open("/?app=badlogic.coordinator.app");
		await b.wait(shown("[data-coordinator-waits]"));
		await shot(b, "15-phone-home");
	});

	it("keeps a report linked to a thread after it moves elsewhere", BROWSER, async () => {
		const world = await opened(DESKTOP);
		const tea = await busy(world);
		const b = page.browser;
		await page.open(`/at/w/${tea.place}`);
		await expectEmbedded(b, tea);
		const report = `[data-coordinator-report="${tea.green}"] a`;
		const made = `[data-coordinator-report="${tea.green}"] [data-coordinator-made]`;
		await b.wait(shown(made));
		await b.click(made);
		await b.wait(shown("[data-markdown-documents-view]"));
		assert.equal(await b.evaluate(shown("[data-coordinator-screen] [data-markdown-documents-view]")), true);
		await b.back();
		await expectEmbedded(b, tea);
		await b.wait(`document.querySelector('${report}')?.href.includes("~thread/")`);
		await moving(world, tea.place, (at, ctx) => at.moveWorkspace({ workspace: tea.green, to: world.pi }, ctx));
		await b.wait(`document.querySelector('${report}')?.href.includes("/at/w/${tea.green}")`);
		await b.click(report);
		await b.wait(shown(`[data-coding-session="${tea.green}"] [data-composer]`));
	});

	it("lists the coordinators at home, makes one there, and is on Home as a tile", BROWSER, async () => {
		const world = await opened(DESKTOP, "dark");
		const tea = await busy(world);
		const b = page.browser;
		await page.open("/");
		await b.wait(shown(`[data-app-tile="badlogic.coordinator.tile"]`));
		await b.settled(`[data-app-tile="badlogic.coordinator.tile"]`);
		await shot(b, "21-home-tile");
		await b.click(`[data-app-tile="badlogic.coordinator.tile"]`);
		await b.wait(shown(`[data-coordinator-place="${tea.place}"] [data-coordinator-waits="1"]`));
		await b.wait(shown(`[data-coordinator-place="${tea.place}"] [data-coordinator-works="1"]`));
		await b.settled("[data-coordinator-make-new]");
		await shot(b, "22-list-dark");
		await b.click(`[data-coordinator-place="${tea.place}"]`);
		await b.wait(shown("[data-coordinator-overview]"));
		assert.equal(await b.evaluate(shown("[data-coding-sidebar]")), false);
		await b.back();
		await b.wait(shown("[data-coordinator-make-new]"));
		await b.click("[data-coordinator-make-new]");
		await b.wait(shown("[data-coordinator-make]"));
		await b.type("[data-coordinator-make] textarea", "A garden plan");
		await b.settled("[data-coordinator-make]");
		await shot(b, "23-make-dark");
		await b.click("[data-things-make-go]");
		await b.wait(shown("[data-coordinator-no-threads]"));
		await b.wait(shown("[data-coordinator-screen] [data-composer]"));
		await b.wait(shown("[data-coordinator-first]"));
		await shot(b, "24-new-dark");
		await page.open(`/at/w/${tea.place}`);
		await b.wait(shown("[data-coordinator-request]"));
		await b.settled("[data-coordinator-request]");
		await shot(b, "25-desktop-dark");
	});

	const map = process.env.MAP_PLUGIN;
	const withMap = { ...BROWSER, skip: BROWSER.skip || (map === undefined ? "no MAP_PLUGIN" : false) };
	it("sets a coordinator up on the Map where that is installed, Back returning to the chat", withMap, async () => {
		const copy = await pluginCopy(map);
		try {
			const world = await opened(DESKTOP, "light", [copy]);
			const tea = await coordinatorAnswering(world, ["Hi."]);
			const b = page.browser;
			await page.open(`/at/w/${tea.place}`);
			await b.wait(shown("[data-coordinator-screen] [data-composer]"));
			await b.click("[data-coordinator-set-up]");
			await b.wait(`location.search.includes("badlogic.map.app") && document.body.textContent.includes("Tea")`);
			await b.wait(`document.querySelector("[data-coordinator-screen]") === null`);
			await b.evaluate("new Promise((done) => setTimeout(done, 1500))");
			await shot(b, "41-map");
			assert.match(await b.evaluate<string>("location.pathname"), new RegExp(tea.place));
			await b.back();
			await b.wait(shown("[data-coordinator-screen] [data-composer]"));
		} finally {
			await rm(copy, { recursive: true, force: true });
		}
	});

	it("shows a coordinator that stands in another one its own chat and goal", BROWSER, async () => {
		const world = await opened(DESKTOP);
		const outer = await coordinatorAnswering(world, ["Hi."], { goal: "The outer goal" });
		const inner = await coordinatorAnswering(world, ["Hi."], { in: outer.place, goal: "The inner goal" });
		assert.notEqual(inner.coordinator, outer.coordinator);
		const b = page.browser;
		await page.open(`/at/w/${inner.place}`);
		await b.wait(shown(`[data-coordinator-screen] [data-transcript-session="${inner.session}"]`));
		const text = await b.text("[data-coordinator-screen]");
		assert.match(text, /The inner goal/);
		assert.doesNotMatch(text, /The outer goal/);
	});

	it("shows a Viewer how things stand, and nothing they can't do", BROWSER, async () => {
		let secret: string;
		let at: { readonly tea: Tea; readonly black: SessionId } | undefined;
		page = await openPage(
			{
				plugins: [plugin, TEST_MODEL_PROVIDER],
				as: async (server) => {
					const world = await worldOf(server);
					const tea = await busy(world);
					const mine = await newSession(world, tea.place, "Private");
					const widget = await makeWidget(world, mine);
					await as(world, world.owner, async (ctx) => {
						await withTicks(await ctx.get(Workspace, { workspace: mine }), "share")!.setPrivate(
							{ private: true },
							ctx,
						);
					});
					secret = `/at/w/${tea.place}/-/~result/${mine}/${widget}?app=pi.coding.app`;
					at = { tea, black: tea.black };
					return person(server, { name: "Vic", in: [tea.place], role: "viewer" }, context);
				},
				viewport: DESKTOP,
			},
			context,
		);
		const { tea, black } = at!;
		const b = page.browser;
		await page.open(`/at/w/${tea.place}`);
		await b.wait(shown(`[data-coordinator-thread-row="${black}"] [data-coordinator-state="waitsForAnswer"]`));
		await b.wait(shown(`[data-transcript-session="${tea.session}"]`));
		await shot(b, "32-viewer");
		await page.open(`/at/w/${tea.place}/-/~thread/${black}?app=pi.coding.app`);
		await b.wait(shown(`[data-coding-hosted-view] [data-coordinator-thread="${black}"]`));
		await b.back();
		await b.wait(shown("[data-coordinator-overview]"));
		await page.open(secret!);
		await b.wait(shown("[data-coordinator-screen] [data-things-not-available]"));
		assert.doesNotMatch(await b.text("body"), /Tea timer/);
		await b.back();
		await b.wait(shown("[data-coordinator-overview]"));
		for (const act of ["plus", "new", "row-resolve", "request", "waiting", "goal-link"])
			assert.equal(await b.evaluate(`document.querySelector("[data-coordinator-${act}]") === null`), true, act);
	});

	it("gives a guest of one thread that thread alone, whatever address they come by", BROWSER, async () => {
		let at: { readonly tea: Tea; readonly thread: SessionId } | undefined;
		page = await openPage(
			{
				plugins: [plugin, TEST_MODEL_PROVIDER],
				// Everything is there before the page signs in as the guest.
				as: async (server) => {
					const world = await worldOf(server);
					const tea = await coordinatorAnswering(world, ["Hi."], { goal: "A secret goal" });
					const model = await modelAnswering(world, ["Hello."]);
					const thread = await newSession(world, tea.place, "Green tea", { model });
					await newSession(world, tea.place, "Black tea");
					at = { tea, thread };
					return person(server, { name: "Leo", in: [thread], role: "participant" }, context);
				},
				viewport: DESKTOP,
			},
			context,
		);
		const { tea, thread } = at!;
		const b = page.browser;
		await page.open(`/at/w/${thread}`);
		await b.wait(shown(`[data-coordinator-guest="${thread}"] [data-composer]`));
		await b.settled("[data-coordinator-guest]");
		await shot(b, "31-guest");
		const text = await b.text("body");
		assert.doesNotMatch(text, /Black tea|secret goal/);
		// The rest of the workspace is Roam's to refuse.
		await page.open(`/at/w/${tea.place}`);
		await b.wait(shown("[data-things-not-available]"));
	});
});

/** Saves the page as `<name>.png` in `COORDINATOR_SHOTS`, where that is given. */
async function offPage(b: Browser) {
	await b.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: -1, y: -1 });
	await b.settled("[data-coordinator-settings]");
}
async function shot(b: Browser, name: string): Promise<void> {
	if (SHOTS === undefined) return;
	await mkdir(SHOTS, { recursive: true });
	// At twice its pixels, so an image stays sharp on a high-density screen.
	// Do not include the owner name from the host in task previews.
	const clip = await b.evaluate<object>(
		name.startsWith("task-") || name.startsWith("knowledge-")
			? "({ x: 0, y: 54, width: innerWidth, height: innerHeight-54, scale: 1 })"
			: "({ x: 0, y: 0, width: innerWidth, height: innerHeight, scale: 2 })",
	);
	const { data } = (await b.call("Page.captureScreenshot", { format: "png", clip })) as { readonly data: string };
	await writeFile(join(SHOTS, `${name}.png`), Buffer.from(data, "base64"));
}

function expectRollout(result: Submitted, outcome: "installed" | "removed") {
	assert.equal(result.changes[0]?.outcome.kind, outcome, JSON.stringify(result));
	assert.equal(result.restartNeeded, false);
	assert.equal(result.rollout.kind, "applied");
}

if (process.env.COORDINATOR_BEFORE)
	it(
		"keeps work, questions and settings across a source upgrade and downgrade",
		{ ...BROWSER, timeout: 180_000 },
		async () => {
			const old = await pluginCopy(process.env.COORDINATOR_BEFORE);
			try {
				page = await openPage(
					{
						plugins: [TEST_MODEL_PROVIDER, ...(tasksPlugin ? [tasksPlugin] : [])],
						as: machineOwner,
						viewport: DESKTOP,
						ownServer: "upgrade",
					},
					context,
				);
				const world = await worldOf(page.server);
				const sources = (await world.t.host.registry(ServerRuntime, context)).value!.plugins.sources;
				async function install(folder: string) {
					const request = sources.request(folder, undefined);
					if (request.kind !== "request") throw new Error(request.why);
					const staged = await sources.stage(request.request, undefined, context);
					if (staged.kind !== "staged") throw new Error(staged.why);
					const result = await sources.submit([{ kind: "add", staged, turnOn: [] }], context);
					expectRollout(result, "installed");
				}
				async function remove() {
					const current = await sources.listed({ advance() {}, end() {} }, context);
					current?.detach();
					assert.ok(current?.value.kind === "ready");
					assert.equal(current.value.sources.length, 1);
					const { source, revision } = current.value.sources[0]!;
					const result = await sources.submit([{ kind: "remove", source, revision }], context);
					expectRollout(result, "removed");
				}
				await install(old);
				await readRelease(process.env.COORDINATOR_BEFORE);

				const gate = join(world.t.home, "finish-prices");
				const tea = await busy(world, `for i in {1..150}; do test -f '${gate}' && exit 0; sleep 1; done; exit 1`);
				await coordinating(world, world.owner, tea, (ref, ctx) =>
					withTicks(ref, "configure")!.setLimit({ limit: 7 }, ctx),
				);
				const sessions = () => sessionsIn(world, world.owner, tea.place, () => true, "the thread list");
				const original = new Map(await sessions());
				const working = original.get("Compare the shop prices")!;
				const [question] = await questionsFor(world, world.owner);
				const b = page.browser;
				const docTab = '[data-pane-tab^="item:"] [role=tab]';
				const taskTab = '[data-pane-tab="tasks"] [role=tab]';
				async function checkState() {
					await b.wait(shown(`[data-coordinator-group="working"] [data-coordinator-thread-row="${working}"]`));
					await b.wait(shown(`[data-coordinator-thread-row="${tea.black}"] [data-coordinator-request]`));
					assert.deepEqual(await sessions(), original);
					assert.equal((await questionsFor(world, world.owner))[0]?.request, question!.request);
					await coordinating(world, world.owner, tea, async (ref, ctx) => {
						const held = withTicks(ref, "read")!;
						assert.equal(await until(held.limit, () => true, within("limit", ctx)), 7);
						assert.equal(
							await until(held.goal, () => true, within("goal", ctx)),
							"Short brewing notes for the kitchen wall, one per tea",
						);
						assert.equal(await until(held.session, () => true, within("session", ctx)), tea.session);
					});
					assert.equal(
						(await notesOf(world, world.owner, tea, () => true, "notes")).find(
							(row) => row.session === original.get("Pick a font for the wall"),
						)?.resolved,
						true,
					);
				}
				await page.open(`/at/w/${tea.place}`);
				await checkState();
				await expectEmbedded(b, tea);
				if (tasksPlugin) {
					await b.click('[data-pane-tab="context"] [role=tab]');
					await b.wait(shown("[data-coordinator-result]"));
					await b.click("[data-coordinator-result]");
					await b.wait(shown(docTab));
					assert.equal(await b.evaluate(shown(taskTab)), process.env.BEFORE_HAS_TASKS === "1");
					await b.click('[data-pane-tab="threads"] [role=tab]');
				}
				await page.open("/?app=pi.coding.app");
				await remove();
				await install(plugin);
				await readRelease();

				const started = await addShop(world, tea);
				original.set("Login", started.thread);
				await page.open("/?app=pi.coding.app");
				await b.wait(shown(codingRow(tea.place)));
				await b.click(codingRow(tea.place));
				await expectEmbedded(b, tea);
				await checkState();
				if (tasksPlugin) {
					await b.wait(shown(docTab));
					await b.wait(shown(taskTab));
					await b.click(taskTab);
					await b.wait(shown("[data-task-new]"));
					await b.click('[data-pane-tab="threads"] [role=tab]');
				}
				const report = `[data-coordinator-report="${tea.green}"] a`;
				await b.wait(shown(report));
				await b.click(report);
				await b.wait(shown(`[data-coordinator-thread="${tea.green}"] [data-composer]`));
				await expectEmbedded(b, tea);
				await b.back();
				await checkState();
				await page.open("/?app=pi.coding.app");
				await remove();
				await install(old);
				await readRelease(process.env.COORDINATOR_BEFORE);
				await page.open(`/at/w/${tea.place}`);
				if (tasksPlugin) {
					await b.wait(shown(docTab));
					assert.equal(await b.evaluate(shown(taskTab)), process.env.BEFORE_HAS_TASKS === "1");
				}
				await checkState();
				await expectEmbedded(b, tea);
				await page.open("/?app=pi.coding.app");
				await remove();
				await install(plugin);
				await readRelease();

				await page.open(`/at/w/${tea.place}`);
				await checkState();
				await coordinating(world, world.owner, tea, async (ref, ctx) => {
					const repos = await until(withTicks(ref, "read")!.repos, () => true, within("repos", ctx));
					assert.deepEqual(
						repos.map((r) => r.name),
						["Shop", "Notes"],
					);
				});
				assert.deepEqual(
					(await notesOf(world, world.owner, tea, () => true, "login")).find((n) => n.session === started.thread)
						?.target?.checkout,
					started.worktree,
				);
				await writeFile(gate, "done");
				await saidIn(world, working, (text) => text.includes("Prices checked."), "the running thread finished");
				await b.evaluate(
					`document.querySelector('[data-coordinator-request] [role=radio], [data-coordinator-request] input[type=radio]').click()`,
				);
				await b.click("[data-coordinator-request] button[type=submit]");
				await saidIn(world, tea.black, (text) => text.includes("2 g, three minutes"), "the question answered");
			} finally {
				await readRelease();
				await rm(old, { recursive: true, force: true });
			}
		},
	);

it("labels resolved worktrees and starts a manual thread in a named folder", BROWSER, async () => {
	const world = await opened(DESKTOP);
	const tea = await coordinatorAnswering(world, ["Ready."]);
	const started = await addShop(world, tea);
	await coordinating(world, world.owner, tea, (ref, ctx) =>
		withTicks(ref, "mark")!.setResolved({ thread: started.thread, resolved: true }, ctx),
	);
	const b = page.browser;
	await page.open(`/at/w/${tea.place}/-/~standalone?app=badlogic.coordinator.app`);
	await b.wait(shown("[data-coordinator-fold]"));
	await b.click("[data-coordinator-fold]");
	const row = `[data-coordinator-thread-row="${started.thread}"]`;
	await b.wait(shown(row));
	assert.match(await b.text(row), /Shop.*coordinator\/login/);
	await b.click("[data-inspect]");
	await b.wait(shown("[data-checked]"));
	await shot(b, "repos");
	await openRepoSettings(b);
	await b.wait(shown("[data-edit-repo]"));
	await b.settled("[data-coordinator-settings-screen]");
	await shot(b, "repos-settings");
	await renameAndSave(b);
	await b.wait(`!document.querySelector('[data-save-repos]')`);
	await b.back();
	await b.wait(shown("[data-things-workspace-settings]"));
	await b.back();
	await b.click("[data-coordinator-new]");
	await b.wait(shown('[data-open-repo="Notes"]'));
	assert.match(await b.text("[data-coordinator-screen]"), /Web/);
	await shot(b, "repos-new");
	await b.click('[data-open-repo="Notes"]');
	await b.wait(shown("[data-coordinator-thread] [data-composer]"));
	const sessions = await sessionsIn(world, world.owner, tea.place, (n) => n.length === 3, "manual thread");
	assert.ok(sessions.has("Notes"));
});

async function openStandalone(b: Browser, tea: Tea) {
	assert.equal(await b.evaluate(shown("[data-coordinator-standalone]")), false);
	await b.click("[data-coordinator-all]");
	await b.click(`[data-coordinator-place="${tea.place}"]`);
	await b.wait(shown(`[data-coordinator-screen="${tea.place}"]`));
}
async function openRepoSettings(b: Browser) {
	await b.click("[data-coordinator-set-up]");
	await b.wait(shown("[data-things-workspace-settings]"));
	await b.settled("[data-things-workspace-settings]");
	await b.evaluate(
		`Array.from(document.querySelectorAll('[data-things-workspace-settings] a,[data-things-workspace-settings] button')).find(e=>e.textContent.trim()==='Coordinator').click()`,
	);
	await b.wait(shown("[data-coordinator-limit]"));
	await b.settled("[data-things-thing-settings]");
}
async function defaultsCase(kind: "folder" | "scratch" | "unset", mode = "standalone") {
	const world = await opened({ ...DESKTOP, height: 1250 }, "dark");
	const thing = await seeded(world, ThisDevice);
	const machine = idOf(Machine, { thing, kind: ThisDevice.name, implements: Machine.name })!;
	const folder = join(world.t.home, "Kitchen");
	await mkdir(folder);
	const tea = await coordinatorAnswering(world, ["Ready."], {
		...(kind === "unset"
			? {}
			: { location: kind === "folder" ? { kind, location: { machine, folder } } : { kind, machine } }),
	});
	const b = page.browser;
	await page.open(`/at/w/${tea.place}${mode === "Coding" ? "" : "/-/~standalone?app=badlogic.coordinator.app"}`);
	await b.wait(shown("[data-coordinator-set-up]"));
	await openRepoSettings(b);
	return { world, tea, b, machine };
}
const REPO_INPUT = "input[data-repo-name], [data-repo-name] input";
const PURPOSE = "input[data-repo-purpose], [data-repo-purpose] input";
const repoNames = (b: Browser) =>
	b.evaluate<string[]>(`Array.from(document.querySelectorAll('[data-edit-repo]'),e=>e.dataset.editRepo)`);
it("keeps the session folder first when adding a repo without implicit saves", BROWSER, async () => {
	const { world, tea, b } = await defaultsCase("folder");
	assert.deepEqual(await repoNames(b), ["Kitchen"]);
	assert.match(await b.text("[data-coordinator-settings-screen]"), /Session defaults/i);
	await shot(b, "folder");
	assert.equal(await b.evaluate(shown("[data-save-repos]")), false);
	await b.click("[data-add-repo]");
	assert.deepEqual(await repoNames(b), ["Kitchen"]);
	await coordinating(world, world.owner, tea, async (ref, ctx) =>
		assert.deepEqual(await until(withTicks(ref, "read")!.repos, () => true, within("saved repos", ctx)), []),
	);
});
it("explains fresh scratch folders and still offers scratch after saving named folders", BROWSER, async () => {
	const { world, tea, b } = await defaultsCase("scratch");
	assert.match(await b.text("[data-coordinator-settings-screen]"), /Session defaults.*(scratch|Scratch)/s);
	assert.deepEqual(await repoNames(b), []);
	await shot(b, "scratch");
	await b.click("[data-add-repo]");
	assert.deepEqual(await repoNames(b), []);
	await b.back();
	await b.wait(shown("[data-things-workspace-settings]"));
	await b.back();
	await addShop(world, tea);
	await b.click("[data-coordinator-new]");
	await b.wait(shown('[data-open-repo="Shop"]'));
	assert.equal(await b.evaluate(shown("[data-start-scratch]")), true);
	await b.click("[data-start-scratch]");
	await b.wait(shown(`[data-coding-start-composer="${tea.place}"]`));
});
it("does not prepend an inherited folder to saved repositories", BROWSER, async () => {
	const { world, tea, b } = await defaultsCase("folder");
	await addShop(world, tea);
	await b.wait(`document.querySelectorAll('[data-edit-repo]').length===2`);
	assert.deepEqual(await repoNames(b), ["Shop", "Notes"]);
	assert.equal(await b.evaluate(shown("[data-session-folder]")), false);
	await shot(b, "saved");
	await b.click("[data-add-repo]");
	assert.deepEqual(await repoNames(b), ["Shop", "Notes"]);
});

it("explains an unset folder in Session defaults", BROWSER, async () => {
	const { b } = await defaultsCase("unset");
	assert.match(await b.text("[data-coordinator-settings-screen]"), /Session defaults: (No folder|Kein Ordner)/);
	await shot(b, "unset");
});

async function renameAndSave(b: Browser) {
	await b.click('[data-edit-repo="Shop"]');
	await b.evaluate(`document.querySelector('${REPO_INPUT}').select()`);
	await b.call("Input.insertText", { text: "Web" });
	await b.click("[data-save-repos]");
}
it("refuses to overwrite a repo list saved during an inherited draft", BROWSER, async () => {
	const { world, tea, b } = await defaultsCase("folder");
	await b.click('[data-edit-repo="Kitchen"]');
	await b.type(PURPOSE, "Old draft");
	await addShop(world, tea);
	await b.click("[data-save-repos]");
	await b.wait(`document.body.innerText.includes('Repositories changed')`);
	await coordinating(world, world.owner, tea, async (ref, ctx) =>
		assert.deepEqual(
			(await until(withTicks(ref, "read")!.repos, () => true, within("saved repos", ctx))).map((r) => r.name),
			["Shop", "Notes"],
		),
	);
});

for (const mode of ["Coding", "standalone"])
	it(`${mode}: confines each folder picker to its own field`, BROWSER, async () => {
		const { b, tea, world } = await defaultsCase("folder", mode);
		await b.click('[data-edit-repo="Kitchen"]');
		const picker = "[data-coordinator-settings] [data-sessions-location]";
		await b.click(picker);
		await b.wait(shown("[role=listbox]"));
		assert.match(await b.text("[role=listbox]"), /Kitchen/);
		await b.escape();
		await b.wait(`!document.querySelector('[role=dialog]')`);
		await b.click("[data-cancel-repo]");
		assert.equal(await b.evaluate(`document.activeElement?.dataset.editRepo`), "Kitchen");
		await b.click("[data-add-repo]");
		await b.wait(shown("[data-repo-search]"));
		assert.equal(await b.evaluate(shown(REPO_INPUT)), false);
		await b.click(picker);
		await b.wait(`document.querySelector('[role=listbox]')?.textContent.includes(${JSON.stringify(world.t.home)})`);
		await b.settled("[role=dialog]");
		await b.click("[role=listbox] [data-command-row]");
		await b.wait(`!document.querySelector('[role=dialog]')`);
		await b.click('[data-edit-repo="home"]');
		const point = await b.evaluate<object>("({x:innerWidth-50,y:innerHeight/2})");
		await b.call("Input.dispatchMouseEvent", { type: "mouseMoved", ...point });
		await shot(b, `hover-${mode}`);
		assert.equal(await b.evaluate(`!!document.querySelector('[data-sessions-location]:hover')`), false);
		for (const type of ["mousePressed", "mouseReleased"])
			await b.call("Input.dispatchMouseEvent", { type, ...point, button: "left", clickCount: 1 });
		await b.settled("[data-things-thing-settings]");
		assert.equal(await b.evaluate(shown("[role=dialog]")), false);
		for (const selector of [
			REPO_INPUT,
			PURPOSE,
			"[data-cancel-repo]",
			"[data-save-repos]",
			...(mode === "Coding" ? [`[data-coding-row="${tea.place}"]`] : []),
		]) {
			assert.equal(
				await b.evaluate(
					`(()=>{const e=document.querySelector('${selector}');const r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))})()`,
				),
				true,
				selector,
			);
		}
		await b.click(REPO_INPUT);
		await b.evaluate(`document.activeElement.select()`);
		await b.call("Input.insertText", { text: "Archive" });
		await b.type(PURPOSE, "Old notes");
		await b.click(picker);
		await b.wait(`document.querySelector('[role=listbox]')?.textContent.includes(${JSON.stringify(world.t.home)})`);
		assert.doesNotMatch(await b.text("[role=listbox]"), /Kitchen/);
		await b.settled("[role=dialog]");
		await b.click("[role=listbox] [data-command-row]");
		await b.wait(`!document.querySelector('[role=dialog]')`);
		await b.click("[data-save-repos]");
		await b.wait(`!document.querySelector('[data-save-repos]')`);
		await b.reload();
		await b.wait(shown('[data-edit-repo="Archive"]'));
		assert.deepEqual(await repoNames(b), ["Kitchen", "Archive"]);
		assert.match(await b.text('[data-edit-repo="Archive"]'), /Old notes/);
		await b.click('[data-edit-repo="Archive"]');
		assert.equal(await b.evaluate(`document.querySelector('${PURPOSE}').value`), "Old notes");
		assert.match(await b.text(picker), /^~ ·/);
		await b.click("[data-cancel-repo]");
	});
it("shows full paths, changes the default and removes only the chosen repo", BROWSER, async () => {
	const { world, b, tea, machine } = await defaultsCase("unset");
	const repos: import("../contract.ts").Repo[] = [];
	for (const [name, purpose, path] of [
		["Shop", "Storefront", "projects/shop"],
		["Kasse", "Zahlungen und Rechnungen", "projects/commerce/integrations/checkout/payments-service"],
		["Notizen", "Dokumentation", "notes"],
	] as const) {
		const folder = join(world.t.home, path);
		await mkdir(folder, { recursive: true });
		repos.push({ name, purpose, machine, folder: folder as FolderPath });
	}
	await coordinating(world, world.owner, tea, (ref, ctx) => withTicks(ref, "configure")!.setRepos({ repos }, ctx));
	await b.wait(shown('[data-edit-repo="Kasse"]'));
	await b.wait(`document.querySelector('[data-edit-repo="Kasse"]').textContent.includes('~/projects')`);
	await b.settled("[data-things-thing-settings]");
	await shot(b, "three");
	assert.match(await b.text('[data-edit-repo="Kasse"]'), /payments-service/);
	await b.size(PHONE);
	await b.wait(shown('[data-edit-repo="Kasse"]'));
	await b.evaluate(`document.querySelector('[data-edit-repo="Kasse"]').scrollIntoView({block:'center'})`);
	await b.settled("[data-coordinator-settings]");
	await shot(b, "narrow");
	assert.equal(
		await b.evaluate(
			`Array.from(document.querySelectorAll('[data-edit-repo]')).every(e=>e.scrollWidth<=e.clientWidth)`,
		),
		true,
	);
	await b.size({ ...DESKTOP, height: 1250 });
	await b.click('[data-edit-repo="Kasse"]');
	await b.settled("[data-things-thing-settings]");
	await shot(b, "edit");
	await b.click("[data-repo-default]");
	await b.click("[data-save-repos]");
	await b.wait(`document.querySelector('[data-edit-repo]')?.dataset.editRepo==='Kasse'`);
	assert.deepEqual(await repoNames(b), ["Kasse", "Shop", "Notizen"]);
	await b.click('[data-repo-menu="Shop"]');
	await b.click("[data-remove-repo]");
	await b.click("[data-confirm-remove]");
	await b.wait(
		`!document.querySelector('[data-confirm-remove]') && document.querySelectorAll('[data-edit-repo]').length===2`,
	);
	assert.deepEqual(await repoNames(b), ["Kasse", "Notizen"]);
});

it("searches GitHub and local projects, picks worktrees, clones explicitly and adds online", BROWSER, async () => {
	const { world, b, tea } = await defaultsCase("unset");
	const editor = await person(world.t, { name: "Erin", role: "editor", in: [tea.place] }, context);
	await assert.rejects(
		coordinating(world, editor, tea, (ref, ctx) => withTicks(ref, "configure")!.catalog({}, ctx)),
		/owner/,
	);
	const root = join(world.t.home, "projects");
	for (const [name, url] of [
		["shop", "git@github.com:studio/shop.git"],
		["shop-alt", "https://github.com/studio/shop"],
		["archive", ""],
	] as const) {
		const cwd = join(root, name);
		await mkdir(cwd, { recursive: true });
		const git = (...args: string[]) => execFileSync("git", args, { cwd });
		git("init", "-q", "-b", "main");
		git("-c", "user.name=A", "-c", "user.email=a@example.com", "commit", "--allow-empty", "-qm", "Initial");
		if (url) git("remote", "add", "origin", url);
		if (name === "shop") git("worktree", "add", "-qb", "feature/cart", join(root, "shop-cart"));
	}
	async function pick(github: string) {
		await b.click("[data-add-repo]");
		await b.click(`[data-candidate="${github}"]`);
	}
	await b.click("[data-add-repo]");
	await b.wait(shown('[data-candidate="studio/shop"]'));
	await b.settled("[data-things-thing-settings]");
	await shot(b, "search");
	assert.match(await b.text("[data-coordinator-settings]"), /archive/);
	await b.type("input[data-repo-search], [data-repo-search] input", "shop");
	assert.equal(await b.evaluate(shown('[data-candidate="studio/mobile"]')), false);
	await b.click('[data-candidate="studio/shop"]');
	await b.wait(shown('[data-checkout="main"]'));
	assert.equal(await b.evaluate(`document.querySelectorAll('[data-checkout]').length`), 2);
	await shot(b, "multiple");
	await b.evaluate(
		`Array.from(document.querySelectorAll('[data-checkout]')).find(row=>row.textContent.includes('~/projects/shop ·')).click()`,
	);
	await b.click('[data-edit-repo="shop"]');
	await b.click("[data-switch-checkout]");
	await b.click('[data-checkout="feature/cart"]');
	await b.click("[data-save-repos]");
	await b.wait(shown('[data-edit-repo="shop"]'));
	assert.match(await b.text('[data-edit-repo="shop"]'), /feature\/cart/);
	await pick("studio/mobile");
	await b.wait(shown("[data-clone]"));
	await shot(b, "no-clone");
	await b.click("[data-online]");
	await b.wait(shown('[data-edit-repo="mobile"]'));
	await b.click('[data-repo-menu="mobile"]');
	await b.click("[data-get-copy]");
	await b.click("[data-clone]");
	await b.wait(`document.querySelector('[data-edit-repo="mobile"]')?.textContent.includes('~/projects/mobile')`);
	await pick("marcel/notes");
	await b.click("[data-online]");
	await b.wait(shown('[data-edit-repo="notes"]'));
	await b.reload();
	await b.wait(shown('[data-edit-repo="notes"]'));
	assert.deepEqual(await repoNames(b), ["shop", "mobile", "notes"]);
	await b.settled("[data-things-thing-settings]");
	await offPage(b);
	await shot(b, "github-three");
	await b.size(PHONE);
	await b.evaluate(`document.querySelector('[data-edit-repo="mobile"]').scrollIntoView({block:'center'})`);
	await b.settled("[data-coordinator-settings]");
	await shot(b, "github-narrow");
	await b.size({ ...DESKTOP, height: 1250 });
	await pick("studio/broken");
	await b.click("[data-clone]");
	await b.wait(shown("[data-clone-failed]"));
	await shot(b, "failed-clone");
	await b.click("[data-cancel-search]");
	await b.click('[data-repo-menu="notes"]');
	await b.click("[data-make-default]");
	await b.wait(`document.querySelector('[data-edit-repo]')?.dataset.editRepo==='notes'`);
});

it("adds the primary checkout immediately and changes the draft to a linked checkout", BROWSER, async () => {
	const { world, b } = await defaultsCase("unset");
	const root = join(world.t.home, "projects");
	const cwd = join(root, "shop");
	await mkdir(cwd, { recursive: true });
	const git = (...args: string[]) =>
		execFileSync("git", ["-c", "user.name=A", "-c", "user.email=a@example.com", ...args], { cwd });
	git("init", "-qb", "main");
	git("remote", "add", "origin", "git@github.com:studio/shop.git");
	git("commit", "--allow-empty", "-qm", "Initial");
	git("update-ref", "refs/remotes/origin/main", "HEAD");
	git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
	git("worktree", "add", "-qb", "local/older", join(root, "shop-old"));
	const next = join(root, "shop-next");
	git("worktree", "add", "-qb", "local/checkout", next);
	for (let n = 0; n < 16; n++) git("-C", next, "commit", "--allow-empty", "-qm", `Change ${n}`);
	execFileSync(
		"git",
		["-c", "user.name=A", "-c", "user.email=a@example.com", "commit", "--allow-empty", "-qm", "New"],
		{ cwd: next, env: { ...process.env, GIT_COMMITTER_DATE: "2030-01-03T10:00:00Z" } },
	);
	await b.click("[data-add-repo]");
	await b.click('[data-candidate="studio/shop"]');
	await b.wait(shown("[data-newer]"));
	assert.match(await b.text('[data-edit-repo="shop"]'), /main/);
	assert.match(await b.text("[data-newer]"), /Threads starten von main\. local\/checkout ist 17 Commits weiter\./);
	await offPage(b);
	await shot(b, "primary");
	const point = await b.evaluate<{ x: number; y: number }>(
		`(()=>{const r=document.querySelector('[data-edit-repo]').getBoundingClientRect();return {x:r.x+85,y:r.y+28}})()`,
	);
	await b.call("Input.dispatchMouseEvent", { type: "mouseMoved", ...point });
	await b.settled("[data-coordinator-settings]");
	await shot(b, "primary-hover");
	assert.equal(
		await b.evaluate(
			`getComputedStyle(document.querySelector('[data-repo-menu]').closest('[data-repo-line]')).backgroundColor !== 'rgba(0, 0, 0, 0)'`,
		),
		true,
	);
	await b.click("[data-start-branch]");
	await b.wait(`document.querySelector('[data-edit-repo]')?.textContent.includes('shop-next')`);
	assert.equal(await b.evaluate(shown("[data-newer]")), false);
	await b.click('[data-edit-repo="shop"]');
	await b.click("[data-switch-checkout]");
	await b.wait(shown('[data-checkout="local/checkout"]'));
	const first = "[data-checkout]";
	assert.match(await b.text(first), /local\/checkout/);
	assert.match(await b.text(first), /2030/);
	assert.match(await b.text(first), /17 Commits/);
	assert.equal(
		await b.evaluate(`document.querySelector('[aria-current=true][data-checkout]')?.dataset.checkout`),
		"local/checkout",
	);
	await offPage(b);
	await shot(b, "switch");
	await b.click(first);
	await b.click("[data-save-repos]");
	await b.wait(shown('[data-edit-repo="shop"]'));
	assert.match(await b.text('[data-edit-repo="shop"]'), /local\/checkout/);
	assert.match(await b.text('[data-edit-repo="shop"]'), /shop-next/);
	await b.reload();
	await b.click('[data-edit-repo="shop"]');
	await b.click("[data-switch-checkout]");
	await b.click('[data-checkout="main"]');
	await b.click("[data-save-repos]");
	await b.wait(shown('[data-edit-repo="shop"]'));
	assert.match(await b.text('[data-edit-repo="shop"]'), /main/);
	async function readd() {
		await b.click('[data-repo-menu="shop"]');
		await b.click("[data-remove-repo]");
		await b.click("[data-confirm-remove]");
		await b.wait(`!document.querySelector('[data-confirm-remove]')`);
		await b.click("[data-add-repo]");
		await b.click('[data-candidate="studio/shop"]');
		await b.wait(shown('[data-edit-repo="shop"]'));
	}
	await readd();
	assert.equal(await b.evaluate(shown("[data-keep-branch]")), true);
	await b.click("[data-keep-branch]");
	await b.wait(`!document.querySelector('[data-newer]')`);
	assert.match(await b.text('[data-edit-repo="shop"]'), /main/);
	await b.reload();
	await readd();
	assert.equal(await b.evaluate(shown("[data-newer]")), false);
	git("-C", next, "branch", "-m", "local/changed");
	await readd();
	assert.match(await b.text("[data-newer]"), /local\/changed/);
});

it("asks before adding a linked worktree without a primary checkout", BROWSER, async () => {
	const { world, b } = await defaultsCase("unset");
	const root = join(world.t.home, "projects");
	const cwd = join(world.t.home, "bare");
	await mkdir(root, { recursive: true });
	await mkdir(cwd);
	const git = (...args: string[]) =>
		execFileSync("git", ["-c", "user.name=A", "-c", "user.email=a@example.com", ...args], { cwd });
	git("init", "--bare", "-qb", "main");
	git("remote", "add", "origin", "git@github.com:studio/shop.git");
	const linked = join(root, "shop");
	git("worktree", "add", "-q", "--orphan", "-b", "local/linked", linked);
	await b.click("[data-add-repo]");
	await b.click('[data-candidate="studio/shop"]');
	await b.wait(`document.querySelector('[data-checkout], [data-edit-repo]') !== null`);
	assert.equal(await b.evaluate(shown('[data-checkout="local/linked"]')), true);
	assert.deepEqual(await repoNames(b), []);
});

it(
	"reads repo knowledge, filters paged results and protects thread files",
	{ ...BROWSER, timeout: 115000 },
	async () => {
		const world = await opened({ ...DESKTOP, width: 1440 }, "dark");
		const tea = await coordinatorAnswering(world, ["The glossary and the checkout decision are in Context."]);
		const started = await addShop(world, tea);
		const target = (await notesOf(world, world.owner, tea, (rows) => rows.some((row) => !!row.target), "shop")).find(
			(row) => row.session === started.thread,
		)!.target!;
		const root = target.source;
		const tree = target.checkout!.folder;
		const git = (cwd: string, ...args: string[]) =>
			execFileSync("git", ["-c", "user.name=A", "-c", "user.email=a@example.com", ...args], { cwd, timeout: 5000 });
		await mkdir(join(root, "docs/adr"), { recursive: true });
		await mkdir(join(root, "docs/research"), { recursive: true });
		await mkdir(join(root, "cart"));
		await writeFile(join(root, "GLOSSARY-MAP.md"), "# Domains\n\n[Cart](cart/GLOSSARY.md)");
		await writeFile(join(root, "cart/GLOSSARY.md"), "# Cart\n\n**Basket** — Holds the items for one order.\n");
		await writeFile(
			join(root, "docs/adr/001-orders.md"),
			"# One basket per order\n\n## Decision\n\nKeep a single basket until payment succeeds.\n",
		);
		await writeFile(join(root, "docs/research/payments.md"), "# Payment methods");
		git(root, "add", ".");
		git(root, "commit", "-qm", "Document orders");
		git(tree, "merge", "--ff-only", "-q", "main");
		await writeFile(join(root, "docs/research/delivery.md"), "# Delivery");
		const path = "cart/GLOSSARY.md";
		await writeFile(join(tree, path), "# Cart\n\n**Basket** — Holds the items for one customer.\n");
		git(tree, "commit", "-qam", "Change definition");
		await writeFile(
			join(tree, path),
			"# Cart\n\n**Basket** — Holds items until checkout.\n\n## Checkout\n\nThe customer confirms the order and selects a payment method.\n",
		);
		const repos = [{ name: "Shop", machine: target.machine, folder: root, purpose: "Store" }];
		for (const name of ["Studio", "Journal", "Design"]) {
			const folder = join(world.t.home, name) as FolderPath;
			await mkdir(join(folder, "docs/research"), { recursive: true });
			git(folder, "init", "-q", "-b", "main");
			repos.push({ name, machine: target.machine, folder, purpose: name });
		}
		for (const { name, folder } of repos) {
			for (let i = folder === root ? 5 : 0; i < 15; i++)
				await writeFile(join(folder, `docs/research/reference-${i}.md`), `# ${name} notes ${i}`);
			if (folder !== root) {
				git(folder, "add", ".");
				git(folder, "commit", "-qm", "Reference notes");
			}
		}
		repos.push({ ...repos[0]!, name: "Store alias" });
		const request = { repo: "Shop", thread: started.thread, path };
		await coordinating(world, world.owner, tea, async (ref, ctx) => {
			const api = withTicks(ref, "configure")!;
			const result = await api.knowledge(request, ctx);
			assert.match(result.patch!, /one order/);
			assert.match(result.localPatch!, /one customer/);
			assert.match(result.text!, /until checkout/);
			await assert.rejects(api.knowledge({ ...request, path: "../GLOSSARY.md" }, ctx));
			await api.setRepos({ repos }, ctx);
			const counts = await api.knowledge({ repo: "Studio" }, ctx);
			assert.equal(counts.files.length, 15);
			assert.ok(counts.files.every((file) => !file.title));
		});
		const editor = await person(world.t, { name: "Eve", role: "editor", in: [tea.place] }, context);
		await coordinating(world, editor, tea, (ref, ctx) =>
			assert.rejects(withTicks(ref, "configure")!.knowledge(request, ctx)),
		);
		const guest = await person(world.t, { name: "Sam", role: "editor", in: [started.thread] }, context);
		await coordinating(world, guest, { ...tea, place: started.thread }, async (ref, ctx) => {
			const api = withTicks(ref, "configure");
			if (api) await assert.rejects(api.knowledge(request, ctx));
			assert.deepEqual(await until(withTicks(ref, "read")!.entries, () => true, within("guest", ctx)), []);
		});
		const count = process.env.CONTEXT_STRESS ? 41 : 5;
		const ids: SessionId[] = [];
		for (let i = 0; i < count; i++)
			ids.push(await newSession(world, tea.place, `Order review ${i + 1}`, { shared: true }));
		await coordinating(world, world.owner, tea, (ref, ctx) =>
			withTicks(ref, "mark")!.setResolved({ thread: ids[0]!, resolved: true }, ctx),
		);
		await as(world, world.owner, async (ctx) => {
			for (let i = 0; i < (count === 5 ? 40 : 155); i++) {
				const workspace = ids[i % count]!;
				await withTicks(await ctx.get(Workspace, { workspace }), "make")!.makeThing(
					{
						kind: WidgetKind.name,
						name: i === 0 ? "First prototype" : `Order preview ${i}`,
						input: { html: "<p>Order</p>" },
					},
					ctx,
				);
			}
		});
		await say(world, tea.session, "Where can I read about orders?");
		await saidIn(world, tea.session, (t) => t.includes("Context"), "chat");
		const b = page.browser;
		await page.open(`/at/w/${tea.place}/-/~context?app=pi.coding.app`);
		const file = `[data-knowledge="${path}"]`;
		const row = "[data-library-repo]";
		const ready = `document.querySelectorAll('${row}').length===4&&[...document.querySelectorAll('${row}')].every(r=>r.innerText.includes('15'))`;
		await b.wait(shown("[data-library]"));
		assert.equal(await b.evaluate(`document.querySelectorAll('${row}').length`), 0);
		await b.click("[data-library]");
		await b.wait(ready);
		const top = () =>
			b.evaluate(`document.querySelector('[data-coordinator-context]').scrollIntoView({block:'start'})`);
		for (const [name, size] of [
			["mac", { ...DESKTOP, width: 1440 }],
			["ipad", { ...DESKTOP, width: 1024, height: 768 }],
			["phone", PHONE],
		] as const) {
			await b.size(size);
			await b.wait(ready);
			if (name === "mac") await expectEmbedded(b, tea);
			await top();
			await b.settled("[data-coordinator-result]");
			await shot(b, `knowledge-${name}`);
			await b.click(row);
			await b.wait(`document.querySelectorAll('${file}').length===2`);
			assert.match(await b.text('[data-knowledge="docs/adr/001-orders.md"]'), /001 · One basket per order/);
			if (name === "mac") {
				await b.reload();
				await b.wait(`document.querySelectorAll('${file}').length===2`);
			}
			await b.evaluate(`document.querySelector('[data-library]').scrollIntoView({block:'start'})`);
			await b.settled(file);
			await shot(b, `knowledge-${name}-titles`);
			await b.evaluate(`document.querySelectorAll('${file}')[1].click()`);
			await b.wait(shown("[data-knowledge-reader] details"));
			await b.settled("[data-knowledge-reader] button");
			const px = await b.evaluate<number>(
				`parseFloat(getComputedStyle(document.querySelector('[data-knowledge-reader] h1')).fontSize)`,
			);
			assert.ok(px <= 24, `heading ${px}px`);
			assert.equal(await b.evaluate(`document.querySelectorAll('[data-knowledge-reader] details[open]').length`), 0);
			await shot(b, `knowledge-${name}-text`);
			await b.click("[data-knowledge-reader] summary");
			await b.wait(shown('[data-change="-"]'));
			assert.doesNotMatch(await b.text("[data-knowledge-reader] pre"), /diff --git|@@|index [a-f0-9]/);
			await b.evaluate(`document.querySelector('[data-change="+"]').scrollIntoView({block:'nearest'})`);
			await shot(b, `knowledge-${name}-reader`);
			assert.ok(!(await b.evaluate<string>("location.pathname")).includes("GLOSSARY"));
			if (name === "mac") await b.back();
			else await b.click("[data-knowledge-reader] button");
			await b.wait(shown(file));
			if (name !== "phone") await b.click(row);
		}
		await b.click('[data-knowledge="GLOSSARY-MAP.md"]');
		await b.wait(shown("[data-glossary-link]"));
		await b.click("[data-glossary-link]");
		await b.wait(`document.querySelector('[data-knowledge-reader]')?.innerText.includes('one order')`);
		await b.back();
		await b.wait(shown("[data-glossary-link]"));
		await b.click("[data-knowledge-reader] button");
		const input = "input[data-context-search],[data-context-search] input";
		await b.type(input, "Journal notes 14");
		await b.wait(shown('[data-knowledge="docs/research/reference-14.md"]'));
		await b.reload();
		await b.wait(shown(input));
		await b.type(input, "First prototype");
		await b.wait(shown("[data-old-results][open] [data-coordinator-result]"));
		assert.match(await b.text("[data-old-results]"), /First prototype/);
		await b.click("[data-old-results] [data-coordinator-result]");
		await b.wait(shown("[data-html-widgets-view]"));
		await b.back();
		await b.wait(
			`Array.from(document.querySelectorAll('[data-coordinator-result]')).some(el=>!el.closest('[data-old-results]')&&el.innerText.includes('First prototype'))`,
		);
	},
);
