# PROGRESS.md

## Current state

- **Docky is built and works**, as its own container and on real apps. Version 0.1.8.
- All phases of ARCHITECTURE.md section 19 are coded. Backend in Go, frontend in plain JavaScript.
- A tag `v*` builds the image for amd64 and arm64 and makes the release.

Measured on the image with 9 containers running (targets are for 50, ARCHITECTURE.md section 17):

| What | Measured |
|---|---|
| Image | 20 MB compressed, 73 MB unpacked |
| Start to first answer | 18 ms |
| RAM | 6 MB with nobody watching, 28 MB with the list open |
| CPU | 0.01 % with nobody watching, 0.16 % with the list open |
| First page | under 1 ms on the server, 3 KB |

## Questions for the user

- `build:` services: Docky cannot build images, because Compose needs buildx for it (about 25 MB more to download). Left out for now.
- "Pull and recreate" (`deploy`) exists on the server but has no button. Wanted in a stack's menu?

## Next

- Agents for other hosts, announced as coming soon.

## Not verified yet

- A real second host over TCP and TLS. Only refusing the same Docker twice was tried.
- A real phone. Phone checks were done in Chrome at phone size.
- The arm64 image on an arm64 machine.
- Docker versions other than 29.10.2, and a server with 50 containers.
- Docker's texts for a full disk, too many downloads and an unreachable registry (section 10).

## Log

### 2027-01-01: the app
- Backend, frontend, Dockerfile, release workflow and README pictures. The mock-up became the frontend and its folder is gone.
- Tested in a browser on real containers: login, list, logs, shell, editor, history, files, new, updates and undo, disk, hosts, settings, and the same on phone size. Unit tests for files, login, compose checks, explanations, the converter and the log reader.
- As a container: gives port 80 up and takes it back, refuses to stop or delete itself, refuses other sites and visitors without a login, and refuses to start stacks when the docker folder has another path inside than outside.
- Found and fixed on the way: stop right after a start was refused; live figures could break the switch to another tab.

### 2027-01-01: owner, 0.1.8
- Copyright line in every source file, a check that "Made by @bunnxr" is there, a note for agents in CLAUDE.md and AGENTS.md.

### 2027-01-01: password on every visit, 0.1.7
- The login belongs to the browser tab and ends an hour after its last page closed. No cookies any more.

### 2027-01-01: clicks, 0.1.6
- The browser's right-click menu is off on the whole site again; the rewrite had lost it outside the list. A double click marks nothing.
- Folders made in the first seconds after Docky starts are no longer missed.

### 2027-01-01: apply only what runs, 0.1.5
- Apply after editing a compose file, restart of a stack, updates and undo leave stopped services stopped, also when a running one depends on them.

### 2027-01-01: disk, updates, folders, 0.1.4
- Stopped containers no longer say Unhealthy: Docker keeps the last health of a stopped container. Yellow dot only for warnings.
- "Check now" for updates. The editor always wraps. The bin of an inactive stack deletes its folder after a second click.
- Disk: leftovers of vanished containers, container logs and unused volumes. Tried on a made-up lease with 30 MB, a 7 MB log and a volume: all freed, everything kept running.
- Own licence instead of MIT.

### 2027-01-01: host network again, 0.1.3
- Host network with `DOCKY_PORT: 5006`, so a click on a port copies the Tailscale address again.

### 2027-01-01: port 5006, 0.1.2
- `ports: 5006:80` instead of the host network. `docky.local` and giving up port 80 removed. README shortened, two pictures.

### 2027-01-01: simpler compose file, 0.1.1
- `./data:/data`, and any folder as `/docker`. Docky finds the real path on the server by itself.

### 2026-12-31: project documents
- Wrote CLAUDE.md, AGENTS.md, INDEX.md, PROGRESS.md, DECISIONS.md, ARCHITECTURE.md and README.md.
- Checked against Docker 29.10.2 and Compose 5.8.1: API fields, compose file order, project names, validation cases, JSON progress. Tested the schema validator and measured the editor and terminal sizes. No containers were started.

### 2026-12-31: UI mock-up
- Added the mock-up (since removed): every screen, clickable, with fake data. Its editor, terminal, compose checker and `docker run` converter are stand-ins.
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
