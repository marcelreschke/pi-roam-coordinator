// Optional real-browser check. PW points to an existing playwright-core/index.mjs.
import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { BACKGROUND_CONTEXT as ctx, SIGN_IN_STORAGE } from "@earendil-works/pi-roam/v1";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { TEST_MODEL_PROVIDER, testServer } from "@earendil-works/pi-roam/v1/testing";
import {
	coordinatorAnswering,
	modelAnswering,
	newSession,
	notesOf,
	pluginCopy,
	saidIn,
	say,
	script,
	TOOLS,
	worldOf,
} from "./world.ts";

// Limit the server's waits as well as browser actions.
const timer = setTimeout(() => {
	console.error("Decision browser test timed out");
	process.exit(1);
}, 90000);
timer.unref();
const pw = await import(process.env.PW);
const plugin = await pluginCopy();
const server = await testServer({ plugins: [plugin, TEST_MODEL_PROVIDER] }, ctx);
try {
	const world = await worldOf(server);
	const { person, name } = world.owner;
	const issued = await server.host.root(
		async (c) =>
			(await c.get(SignIns, {})).issue(
				{ person, name, provider: "test", subject: person, label: "browser test", kind: "browser" },
				c,
			),
		ctx,
	);
	const tea = await coordinatorAnswering(world, Array(12).fill("Noted."));
	const ask = script(
		`return await ${TOOLS}ask({question:"Which tea?",options:[{label:"Green",pro:"Light",con:"Cool first"},{label:"Black",pro:"Hot",con:"Strong"}]})`,
	);
	for (let i = 0; i < 41; i++) await newSession(world, tea.place, `Draft ${i}`, {});
	let number = 0;
	const origin = `http://127.0.0.1:${server.port}`;
	for (const engine of ["webkit", "chromium"]) {
		const browser = await pw[engine].launch({
			...(engine === "chromium" ? { executablePath: process.env.CHROMIUM_BIN } : {}),
		});
		try {
			for (const [width, height] of [
				[390, 844],
				[820, 1180],
				[1440, 900],
			]) {
				const touch = width < 1000;
				const own = await newSession(world, tea.place, `Tea ${width}`, {
					model: await modelAnswering(world, [ask, "Asked.", "Thanks."]),
				});
				await say(world, own, "Choose tea");
				await notesOf(world, world.owner, tea, (rows) => rows.some((r) => r.session === own && r.asking), "asked");
				const page = await browser.newPage({
					viewport: { width, height },
					isMobile: touch,
					hasTouch: touch,
					locale: "de-DE",
				});
				page.setDefaultTimeout(9500);
				page.on("pageerror", (err) => console.error(err.message));
				try {
					await page.goto(`${origin}/_pi-roam/signed-in`);
					await page.evaluate(([k, v]) => localStorage.setItem(k, v), [SIGN_IN_STORAGE, issued.token]);
					await page.goto(`${origin}/at/w/${tea.place}/-/~threads?app=pi.coding.app`);
					const press = async (loc) => (touch ? loc.tap() : loc.click());
					const card = page.locator("[data-decision]:visible").first();
					await card.waitFor();
					number++;
					assert.equal(await card.getAttribute("data-decision"), String(number));
					await page.locator("[data-coordinator-thread-row]").nth(40).waitFor({ state: "attached" });
					assert.ok((await page.locator("[data-coordinator-thread-row]").count()) > 40);
					if (width === 820) {
						await page.goto(`${origin}/at/w/${tea.place}/-/~thread/${own}?app=pi.coding.app`);
						await page.locator(`[data-coordinator-thread="${own}"] [data-decision]:visible`).waitFor();
					}
					const badge = card.locator("[data-recommended]");
					await badge.scrollIntoViewIfNeeded();
					const box = await badge.boundingBox();
					assert.ok(box && box.x >= 0 && box.x + box.width <= width && box.height > 0);
					await card.locator("[data-discuss]").waitFor();
					if (width === 1440) {
						await press(card.locator("[data-discuss]"));
						await saidIn(
							world,
							tea.session,
							(s) => s.includes(`★ = Empfehlung.\n#${number} · Which tea?`),
							"discussion",
						);
						await page
							.locator(`[data-transcript-session="${tea.session}"] [data-composer]:visible`)
							.first()
							.waitFor();
						await page.goto(`${origin}/at/w/${tea.place}/-/~threads?app=pi.coding.app`);
						await card.waitFor();
					}

					if (width !== 820) await press(badge);
					if (width !== 1440) {
						const input = card.locator("textarea");
						await press(input);
						await page.keyboard.type("aber kalt");
						assert.equal(await input.inputValue(), "aber kalt");
					}
					await press(card.locator("[data-submit-decision]"));
					await card.waitFor({ state: "hidden" });
					const expected = width === 390 ? "a) Green, aber kalt" : width === 820 ? "aber kalt" : "a) Green";
					await saidIn(world, tea.session, (s) => s.includes(`#${number}: ${expected}`), "report");
					await notesOf(
						world,
						world.owner,
						tea,
						(rows) => rows.some((r) => r.session === own && !r.asking),
						"answered",
					);
					console.log(engine, width, "ok");
				} catch (e) {
					console.error(engine, width, (await page.locator("body").innerText()).slice(-400));
					throw e;
				} finally {
					await page.close();
				}
			}
		} finally {
			await browser.close();
		}
	}
} finally {
	await server.close(ctx);
	await rm(plugin, { recursive: true, force: true });
	clearTimeout(timer);
}
