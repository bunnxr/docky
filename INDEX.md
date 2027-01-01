# INDEX.md: file map

Find files here first. Update it whenever a file is added, removed, renamed or changes its job.

## Now in the repo

| Path | What it is |
|---|---|
| `CLAUDE.md`, `AGENTS.md` | Rules, commands and gotchas for coding agents. Same text apart from the title. |
| `INDEX.md` | This map. |
| `PROGRESS.md` | Current state, next steps, things to fill in, log. |
| `DECISIONS.md` | Choices and their reasons. |
| `ARCHITECTURE.md` | The contract between backend and frontend. Sections: 2 layout, 3 state, 4 HTTP rules, 5 login, 6 endpoints, 7 WebSockets, 8 validation, 9 files, 10 jobs, 11 converter, 12 metrics, 13 disk, 14 hosts, 15 self-protection, 16 frontend, 17 targets, 18 release, 19 phases. |
| `README.md` | For users: compose file to copy, settings, other hosts, security, building. |
| `LICENSE` | All rights reserved. |
| `tools/peak.mjs` | Works out the dots of `web/src/peak.js`. Run by hand, only to change the picture. |
| `docs/` | Pictures used in the README. |
| `Dockerfile`, `.dockerignore`, `compose.yml` | Image build; `compose.yml` builds and runs it from source. |
| `.github/workflows/release.yml` | On a `v*` tag: tests, image for amd64 and arm64, release. |

## Backend

| Path | What it is |
|---|---|
| `cmd/docky/main.go` | Start, listeners, `reset-login`, `version`. |
| `internal/core/types.go` | Everything the browser gets: State, Host, Stack, Container, Job. |
| `internal/core/core.go` | State, patches, subscribers, container actions, finding itself. |
| `internal/core/samepath.go` | Makes the docker folder's path on the server work inside Docky. |
| `internal/core/hosts.go` | Connecting to hosts, Docker events, adding and removing hosts. |
| `internal/core/stacks.go` | Stack folders, file watching, create, save, delete. |
| `internal/core/jobs.go` | Start, stop, update, undo and so on through Compose, with progress. |
| `internal/core/{stats,disk,updates}.go` | Live figures, disk use and clean-up, nightly update check. |
| `internal/leftover/leftover.go` | Runs in a helper container: leases and logs for the Disk page. |
| `internal/engine/` | Docker client: `client.go` connection, `api.go` calls, `logs.go` log stream. |
| `internal/compose/compose.go` | Compose files and the compose program. |
| `internal/explain/explain.go` | Docker's errors in plain words. |
| `internal/convert/convert.go` | `docker run` to compose. |
| `internal/files/files.go` | Files inside the docker folder, history. |
| `internal/auth/`, `internal/store/` | Login, `/data/docky.json`. |
| `internal/web/` | `web.go` first page and protection, `api.go` routes, `sockets.go` live, logs, shell. |

## Frontend, `web/`

| Path | What it is |
|---|---|
| `build.mjs`, `embed.go`, `index.html`, `public/` | Bundling, embedding, page, favicon. |
| `src/app.js`, `store.js`, `ui.js`, `format.js` | Routes and start; state and live socket; menus, dialogs, bubble; numbers and times. |
| `src/home.js`, `stack.js`, `service.js` | List; rows and actions; a container's page. |
| `src/logs.js`, `levels.js`, `terminal.js`, `editor.js`, `files.js` | The three tabs. |
| `src/new.js`, `deploy.js`, `disk.js`, `hosts.js`, `settings.js` | The other pages; `deploy.js` is the update report. |
| `src/auth.js`, `peak.js` | Login page. |
| `src/style.css`, `src/fonts/` | Looks. |

Tests sit next to what they test: `*_test.go`, `*.test.js`.
