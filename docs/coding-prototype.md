# Prototype: Coordinator in Coding

Can the project list stay available while switching coordinators, without changing Coding or Core? Yes, with an intermediate navigation. This branch is a local experiment, not an installation.

## Try it

From this worktree with Node 26.15.1 and Google Chrome on macOS, run `npm ci` once, then `npm run prototype`. Set `DEMO_CHROME` for a different Chromium executable. The demo uses the repository's isolated test server, a disposable browser profile and scripted models. Wait until the test has finished setting up the two projects and prints “Prototype ready”. The window stays up for ten minutes. Click **Tea** under Kitchen or Garden, open **Green tea** from the panel, try Back/Forward, then **Open in Coordinator**. The demo is for navigation, not real model responses.

To replay the browser tests including the upgrade from the divider branch:

```sh
before=$(mktemp -d)
git archive 5fbb1c3 | tar -xf - -C "$before"
CHROMIUM_BIN='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' \
COORDINATOR_BEFORE="$before" COORDINATOR_SHOTS="$(mktemp -d)" npm run test:page
```

## What the prototype changes

- The workspace's first view is the existing chat and panel. Coding hosts that view and owns the sidebar.
- `opensWith` stays untouched. Coding's `rail-model.ts` (`linkOf`) links to the workspace; Core's `appOfLink` respects its own app. On a bare coordinator landing the app replaces that entry with an explicit Coding destination. This works for old workspaces too. It is not a permanent rail: Coding can remount. A link override on `CodingRailRow` would let Coding go directly to the hosted view without that detour.
- Bare coordinator links from outside Coding also take this path. `~standalone` explicitly opens the old app. Its Settings and guest paths remain separate.
- Threads opened from the embedded list use `~thread/<session>` under the coordinator so the workspace remains selected. This address requires access to the workspace. Share the **session** link with a guest of just that thread. Direct session links and Coding's own session rows are not rewritten. In particular a session row in Coding can still open Coding's own session frame rather than the two-pane coordinator. Documents and Settings can likewise take over Coding's main area.
