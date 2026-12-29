# Coordinator

One conversation that never ends, with a coordinator: you write everything there. It answers quick things itself and
starts a thread for each piece of work, several at once. Beside the chat you see which threads work, which are done and
which wait for you, and you answer a thread's question right there. Experimental: it changes as we use it.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/coordinator-still.png">
  <img src="docs/coordinator.webp" alt="One message asks for two tea notes and a price comparison. Three threads start beside the chat, one asks how strong black tea should be and is answered in the list, their reports come into the chat, and the finished price table is opened.">
</picture>

*The app is real, its model's answers are scripted.*

## Install

Into a running Pi (Pi Roam 1.12 or newer): **Add plugin** on the Plugins page with this repository's address, or from a
terminal on the Pi's machine:

```sh
pi-roam plugin install https://github.com/badlogic/pi-roam-coordinator
```

It makes no coordinator by itself, only the **Coordinator tools** in the Global settings: the switch for the tool with
which agents make one. Press its tile on Home, then **New coordinator**; or **+ New** in any place, then Coordinator. An
agent makes one when asked to, where it may make places.

## Open a coordinator

Click a coordinator in Coding to see the chat and its threads alongside your projects. To work without the sidebar, click the branch icon left of the title and select the coordinator from the list. A direct link to the coordinator opens in Coding too. Choosing one from the Coordinator
app's own list keeps you in that app. Existing coordinators need no change to their settings.

- Open a thread from **Threads** to keep the coordinator beside it. Close it to return to the list. A thread opened
  from Coding's sidebar uses Coding's own session view instead.
- To share just one thread, share the session itself. A link to the panel in Coding requires access to the coordinator.
- On a desktop, drag the divider or focus it and use the arrow keys. The chat starts at half the width. Your browser
  remembers the proportion for both views. On a phone, use **Chat**, **Threads** and **Context** instead.

## How it works

- **A coordinator** is a place. It holds the coordinator's own session, the chat, and its threads: ordinary sessions
  right beside it. So a thread can be opened, written to (also while it works), stopped, given another model or machine,
  renamed, moved, shared and archived as any session. You can start one yourself; the coordinator knows of it.
- **Threads** is the list, by what each needs from you: waiting for you (it asks you something, or it failed), working,
  new for you, idle, and resolved (marked so by you or the coordinator, or quiet for a week). A row says in a sentence
  where the thread stands.
- **Decisions** appear in Threads, in the thread itself and in the Inbox. Pick an option, type your own answer,
  or do both. The star marks the recommendation. Send once you are ready. **Discuss first** sends the question
  and options to the coordinator without answering. Use **No longer relevant** only for obsolete questions.
  Existing Pi questions keep their original form. The coordinator numbers new decisions across workspaces on this Pi.
- **Context** lists the documents, widgets and boards made here and in the threads.
- **Reports:** when a thread's run ends, the coordinator reads its answer and checks it against what was asked. The chat
  shows a line with links to the thread and to what it made. A thread that only answered you in itself reports nothing,
  but the next report says what people wrote and answered there.
  A report comes once per run and waits while it can't be told: the coordinator's session is archived or elsewhere, or
  the thread is Private.
- **Thread checks:** Each Bash or PowerShell call in a shared thread needs a positive `timeout` in seconds,
  also inside Code Mode. Once a minute the coordinator checks the main run. After 20 minutes without a change
  in the transcript, model response or tool activity, it gets one warning with the command and elapsed time.
  The check does not stop anything. CPU use is not visible: check a silent command before intervening.
  Parked calls and open questions do not trigger warnings. A restart starts a new observation period.
- **Recovery:** After a network failure, the next check at least 15 seconds later tries to continue the run once.
  For HTTP providers it waits until the provider's socket is reachable. If no endpoint is known, the continuation
  itself is the one attempt. Authentication and billing errors go straight to the coordinator. These checks follow
  Pi's own request retries. At 80% of the model's context window, Threads shows the last reported percentage.
- **The limit:** how many threads work at once (4 at first) is kept by the server. Every working thread counts, one with
  a busy subagent too, but only what the coordinator starts or wakes is held back; what people start or write to always
  runs. Refused for want of room, the coordinator is told once there is some. The line under the name opens the limit
  and the goal, which every thread reads.
- **Set up** opens the place's Settings: models, machines, instructions and the rest are Roam's own. With a plugin
  installed that draws places and their settings, it may open there instead.

## Who sees and does what

Everybody in the place shares one coordinator. Who may read the chat reads the reports of all threads there, also
someone the chat's session alone was shared with. Their role in the place decides:

| Role | May |
| --- | --- |
| Viewer | read the chat, the threads and the list |
| Participant | also write in the chat and the threads, answer questions, resolve threads |
| Editor | also change the goal and the limit, start threads, change models and machines |

- **Waiting for you** is each person's own: the questions they may answer. Someone who joins after a question was asked
  isn't asked that one.
- Threads the coordinator starts belong to nobody: everybody in the place uses them by their role there.
- **A session made Private** is its people's alone while it is: the coordinator doesn't see it and hears nothing from it.
  Those who do see it find it in the list with a lock. Shared again, all of it can be read by everyone here, as in any
  session, and what it had to report is reported. A thread the coordinator started still counts for the
  limit while Private; any other Private session doesn't, as being held back by it would tell that it is there.
- **Sharing one thread** shows someone that thread and nothing else of the place. Its agent knows the place's goal,
  though, and may repeat it: share a thread only with people who may know it.
- The app's list on Home shows every coordinator you can open, wherever it is.

## Context

Created here comes first: the five newest active results, open tabs and results viewed on this device in the last
seven days. Other results of resolved threads are folded. Expand the list to see more. Search by heading, file path,
repository, branch, result or thread name. Search also loads later pages and includes folded results. Documents,
widgets and boards keep their usual access rules.

Expand Repository knowledge for file counts and uncommitted changes. A checkout added twice appears once. Expand a
repository to load titles, or search across all repositories. The browser remembers which groups you opened.
The reader shows the Markdown first. Expand the comparison below it for removed (struck out) and added (bold) lines.

**Repository knowledge** is read-only and available to the Pi owner with Configure and machine access. It reads a
connected Git checkout (or the default folder if no repositories are configured), never an online-only repository.
It lists `GLOSSARY.md`, `GLOSSARY-MAP.md`, and Markdown files below `docs/adr/` and `docs/research/`, including
nested domains. Map links open only listed glossaries. Invisible threads and thread guests get no file access.
Nothing is copied into shared results. File addresses are temporary; reloading returns to the list.

Open a file or choose **Refresh** to read it again. The branch is the one actually checked out. Open threads with
assigned worktrees show only files that differ from HEAD or the main revision. Compare with the local default
branch (configured main, otherwise main or master), its local origin ref, or the connected checkout's HEAD if
neither is available. There is no fetch. Not committed means the working file versus HEAD, including staged edits
and new non-ignored files. This is not a separate index view. The reader accepts UTF-8 files up to 1 MiB and
rejects symlinks. Search matches names and headings, not body text.

## Repositories and worktrees

In Settings → Coordinator → Repositories, **Add repository** searches local Git projects and the Pi owner's
personal and writable GitHub repositories (including private ones, most recently pushed first). Only the owner may
use the catalog and clone on This device. It uses the existing `gh` sign-in for github.com, never stores a token,
and runs read-only CLI commands until you explicitly choose **Clone to**. Without `gh` you still have local results.
**Choose another folder** works for other machines and non-Git folders. Choosing adds the entry immediately. Only add
trusted folders: entries are shared with workspace members and their agents. Use the row menu to edit, set the default,
or remove an entry. Removal never deletes files. A failed clone may leave a folder to inspect.

Discovery checks `origin` (HTTPS or SSH), grouping worktrees by checkout. It checks up to 32 configured locations,
their siblings and common folders under home (`dev/projects`, `projects`, `code`, `src`, `repos`, `Developer`, `dev`),
up to 256 children per folder and 512 in total, never following directory symlinks. The proposed clone destination
is a new folder beside the most projects. A single clone is added at its primary checkout, regardless of linked
worktrees; for multiple clones choose the primary folder. **Edit → Use another checkout** lists worktrees newest
commit first, with dates and counts relative to the local default branch (or its local tracking ref). No fetch.
After adding, a one-time hint offers to switch directly to the newest of one to three branches with additional commits, only if the
primary checkout is on the default branch and has no commits beyond its known `origin` tracking ref. **Keep** dismisses that branch suggestion for this checkout in this coordinator, even after removing and adding the entry again. Use **Without a local
copy** for issues, pull requests, reviews and research in scratch; both manual and delegated threads get the GitHub
name. Choose **Get local copy** later before changing or testing code. GitHub access for agents depends on their
own tools and permissions.

Until configured, `default` follows Session defaults and New thread keeps the usual composer. Adding an entry keeps
an inherited folder first. If Session defaults specify scratch it remains an extra choice. The first saved entry is
the default, including when online-only. New thread opens an empty session at the selected location before composing.

The coordinator reads `look().repos` and chooses `repo` by name, asking when unclear. It is instructed to request
`worktree: {}` for code changes, not forced to. Optional `name` and `base` select the branch stem and starting point
(default the selected checkout’s saved branch or `HEAD`, no fetch; override the local branch under Edit). Worktrees go beside Pi's scratch folders. Each thread gets one target. The list shows
its starting folder name and any branch created for it, not later manual changes. For resolved threads, Check worktree
compares the branch with the specified base. HEAD means the original branch (or starting commit if detached). A squash or rebase
can still show as unmerged. The check never removes work. A failed start attempts cleanup only before session creation. It leaves changed files for manual inspection.

Worktree implementation and tests adapted from [PR #2](https://github.com/badlogic/pi-roam-coordinator/pull/2)
by Alisher Isroilov (IsroilovA), revision `0064c833b252df9ad846337479ac3fa4272a439b`, MIT (see LICENSE).

## Limits

- It has no pull request feed and sends no notifications.
- Work beyond the limit waits in the coordinator's head, not in the list.
- What the coordinator and the threads do well depends on the model: they are told how to work, not made to.
- Only a run whose end the plugin saw is reported. What a thread did while the plugin was off, or in another place, isn't
  pieced together: within about a minute the coordinator gets one line saying when it missed something, and is told to
  read the thread before acting on it. A thread it never heard of gets no such line; `look` lists it.
- When an update falls between a long question and its answer, a report may know only the question's start. It says so,
  and the coordinator is told to read the thread first.
- The list shows lines and marks for the newest 5,000 live threads.
- The coordinator's session keeps the folder it was made with when the place's default folder changes: change it below
  its message box.
- A coordinator's session deleted for good is made anew, empty. In the Archive it stays the coordinator's: restore it.

## For agents

`badlogic__coordinator__workspace__make({ workspace, name, goal?, location?, private? })` makes a coordinator, from any
session; a place's **Coordinator tools** switch it off for the agents there. A coordinator's own session has `start`,
`tell`, `look`, `answers`, `read`, `message`, `stop` and `resolve` in `badlogic__coordinator__coordinator`, a thread
has `note`, `ask` and `decision`; `api("badlogic__coordinator__coordinator")` describes them.

## Develop

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test
# the app in a real browser (a Chromium at CHROMIUM_BIN), leaving screenshots in a folder:
CHROMIUM_BIN=<chromium> COORDINATOR_SHOTS=<folder> npm run test:page
# Also exercise an upgrade using a copy of an earlier release:
CHROMIUM_BIN=<chromium> COORDINATOR_BEFORE=<plugin-folder> npm test
```
