# PROGRESS.md

## Current state

- Planning is done and written down. **There is no app code yet.**
- The clickable UI mock-up is in `mockup/` (fake data) and waits for the user's approval.
- **The image in the README does not exist.** `ghcr.io/bunnxr/docky` can be pulled only after the first release, and after the GHCR package has been set to public by hand.

## Questions for the user

- `build:` services: Docky cannot build images, because Compose needs buildx for it (about 25 MB more to download, 75 MB on disk). Leave it out (current choice) or add it?
- "Pull and recreate" and starting several stacks in a chosen order lost their place when the top Start menu was removed. The update menu now covers updating. Is a forced recreate still wanted in each stack's menu? The mock-up still has the code for both (order screen, recreate progress), not reachable for now.

## Next

1. User approves the mock-up and says to start. Not before (user, 2026-12-31).
2. Phase 1 (skeleton, login, list): ARCHITECTURE.md section 19. Go has to be installed first, or used through the `golang` image.
3. Phases 2 to 8, each checked by the tester.

## Not verified yet

- RAM, CPU, paint times and the Go binary's size in the targets are estimates. Correct them after phases 1 and 2.
- Free disk space through `statfs` from inside a container.
- What Compose does with a `build:` service when buildx is missing.
- Anything on Docker versions other than 29.10.2.
- Docker's texts for a full disk, too many downloads and an unreachable registry (section 10).

## Log

### 2026-12-31: project documents
- Wrote CLAUDE.md, AGENTS.md, INDEX.md, PROGRESS.md, DECISIONS.md, ARCHITECTURE.md and README.md.
- Checked against Docker 29.10.2 and Compose 5.8.1: API fields, compose file order, project names, validation cases, JSON progress. Tested the schema validator and measured the editor and terminal sizes. No containers were started.

### 2026-12-31: UI mock-up
- Added `mockup/`: every screen, clickable, with fake data. Its editor, terminal, compose checker and `docker run` converter are stand-ins.
- No screens yet for: file changed on disk, binary or oversized files, loading older log lines.
- After the user's review: logo, search and status filter removed; all machines in one list with a machine picker. Checked by clicking through it, also with the same stack name on two machines.
- Start and Stop buttons at the top removed, with their menus.
- Shell and editor without border or box, like the logs.
- New: blank compose first, then from docker run.
- Update indicator beside the machine picker with a menu to update all or chosen apps, with fake results. The nightly check is described in ARCHITECTURE.md section 13.
- Green dots removed; yellow and red after the name, inactive rows greyer.
- Start shows each step in the row and the live output under it, with Cancel, Try again and Open logs.
- Inactive group at the end of the list, always collapsed at first.
- No address preview in the corner when hovering over links.
- Setting "Home list": stacks or single containers.
- "Made by @bunnxr" at the end of Settings.
- Blue dot removed from the update indicator.
- "All machines" is one mixed list by name, without machine headings.
- Inactive apps show which machine they are on.
- Image name on a container's page.
- Phone: one-line top bar, larger tap areas, compact container page, shell key bar, layout that fits above the keyboard. Checked in Chrome at 390, 320 and 844x390 px; not yet on a real phone.
- Planned `http://docky.local`, no port number, and Docky gives port 80 up to any container that publishes it (ARCHITECTURE.md section 2, README). The mock-up's test server answers to it too.
- Hosts page says agents are coming soon.
- Undo for updates and for compose files (mock-up and plan). The Docker side was tried with a local registry and busybox 1.36 and 1.37, then removed.
- Hosts page shows cores, RAM and disk size.
- ASCII lettering for "@bunnxr" tried and removed; plain text again.
- Calmer figures in the list, tried and taken back: exact figures and the image size are in the list again.
- New layout: left-aligned, very large name, stacked menu.
- PC layout: name and menu in a fixed left column, pages use the full width. MIT licence and user name `bunnxr` filled in.
- Row menu moved from the three-dot button to a bubble: hold a row (phone) or the right mouse button (PC), slide, let go.
- Logs: live from the start, pause on scrolling up, go on at the end; no Pause button. Browser right-click menu off, bubble only on hold.
- Small arrow instead of the "new lines" button; softer Stop, Restart and Delete.
- Shell: no text box on a PC, so Windows draws no blue dot on it.
- Figures greyer except ports; columns closer together.
- A click on a port copies address and port.
- Login with only a password (4 characters or more), focused at once, and a dithered mountain beside it.
- Smoother: pages cross-fade, rows and tabs update in place, logs slide, scroll position kept. Rules in ARCHITECTURE.md section 16.

### 2026-12-31: explaining errors, planned
- Added to ARCHITECTURE.md: log levels and crash details (7), port warning (8), failures in plain words (10), checks (19). Not in the mock-up.
- Nine failed starts, an out-of-memory stop and a permission error made on purpose with busybox to get Docker's real texts. Containers and image removed afterwards.
