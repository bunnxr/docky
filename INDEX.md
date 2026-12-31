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
| `LICENSE` | MIT licence. |
| `tools/peak.mjs` | Works out the dots of the login page's mountain and writes `mockup/js/peak.js`. Run by hand, only to change the picture. |
| `mockup/` | Clickable UI mock-up for the user to approve, made by a separate agent. Holds copies of the portfolio's fonts and skull favicon. Not part of the app. |

## Planned

Not there yet. The layout and the job of each package are in ARCHITECTURE.md section 2: `cmd/docky/`, `internal/`, `web/`, `schema/`, `testdata/stacks/`, `Dockerfile`, `compose.yml`, `.github/workflows/release.yml`. Move each one to the table above when it is created.
