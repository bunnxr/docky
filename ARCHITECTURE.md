# ARCHITECTURE.md

The contract between the backend and the frontend. If code and this file disagree, fix one of them in the same change. Facts marked **(checked)** were tested or read from the source on 2026-12-31 with Docker 29.10.2 (API 1.57) and Compose 5.8.1.

Contents: 1 Overview, 2 Repo layout, 3 State model, 4 HTTP conventions, 5 Login, 6 Endpoints, 7 WebSockets, 8 Compose validation, 9 Files, 10 Jobs, 11 docker run converter, 12 Metrics, 13 Disk, 14 Hosts, 15 Protecting Docky, 16 Frontend, 17 Performance targets, 18 Build and release, 19 Build order.

## 1. Overview

```
browser --HTTP/WebSocket--> docky (one Go program, frontend embedded)
                              |-- Docker Engine API: local socket, extra hosts
                              |-- docker-compose binary: stack actions, validation (local host only)
                              |-- docker folder (mounted as /docker)
                              `-- /data/docky.json (login, hosts, settings, update check)
```

- Docky holds hosts, stacks and containers in memory. Docker events and file watching keep it current. Page loads never wait for Docker.
- The first HTML contains the whole state, so the list is painted without another request.
- Nothing polls when nobody is watching. The one exception is the update check, once a day (section 13).

| Part | Version (checked 2026-12-31) |
|---|---|
| Go | 1.27.x |
| Docker client | our own, `internal/engine`: plain HTTP to the Engine API, 1.40 to 1.51 negotiated. Only the calls Docky needs |
| `github.com/coder/websocket` | v1.8.17 |
| `go.yaml.in/yaml/v4` | v4.0.0 (`gopkg.in/yaml.v3` has had no release since 2022) |
| `golang.org/x/crypto`, `x/sys` | argon2, file system calls |
| `github.com/fsnotify/fsnotify` | v1.10.1 |
| Compose binary | v5.8.1, pinned |
| esbuild (build time only) | 0.28. Plain JavaScript, no framework |
| CodeMirror | 6, loaded when a file opens |
| xterm.js | `@xterm/xterm` 6.0.0, `addon-fit` 0.11.0 |

Routing uses the standard library `net/http` mux. No web framework, no database.

## 2. Repo layout

```
cmd/docky/main.go        start-up, listeners, shutdown, `docky reset-login`
internal/store/          /data/docky.json: load, atomic save
internal/auth/           password hash, sessions, rate limit
internal/engine/         small Docker Engine API client, log stream reader
internal/compose/        finds compose files, runs the compose binary, checks files, explains its messages
internal/core/           everything that is alive: state and patches, hosts, stacks, jobs, stats, disk, updates
internal/files/          file manager inside the docker folder, compose file history
internal/convert/        docker run -> compose
internal/explain/        failed starts and crashes in plain words
internal/web/            routes, login check, WebSockets, first page
web/                     frontend: build.mjs (esbuild), index.html, src/, public/
web/embed.go             go:embed of web/dist, so the web build comes before the Go build
docs/                    pictures for the README
tools/peak.mjs           makes web/src/peak.js, run by hand
Dockerfile, compose.yml  image build; compose.yml builds from source
.github/workflows/       release.yml
```

Dependencies go one way: `web` -> `core` -> `engine`, `compose`, `files`, `explain`, `store`.

### Environment

| Variable | Default | Meaning |
|---|---|---|
| `DOCKY_DIR` | `/docker` | The docker folder inside the container. Any folder of the server can be mounted there |
| `DOCKY_PORT` | `5006` | Port to listen on, or an address with a port such as `127.0.0.1:5006` |
| `DOCKY_DATA` | `/data` | App data |

Everything else is set in the app.

## 3. State model

IDs: a host is `local` or 8 random hex characters; a container is its full Docker ID; a stack is its folder name. Times are RFC 3339 strings in UTC. Sizes are bytes. Unknown is `null`, never 0.

```ts
State     { boot: string, rev: number,
            hosts: {[id]: Host}, stacks: {[id]: Stack}, containers: {["host/id"]: Container}, jobs: {[id]: Job}, app: App }

Host      { id, name, kind: "local"|"socket"|"tcp", address, tls, state: "connecting"|"up"|"down", error?,
            engine?, cpus?, memTotal?, ip? }          // ip: what a click on a port copies, see section 16

Stack     { id, file, project, broken?: boolean, services: Service[], problems?: Problem[], protected?,
            undo?: { at, services, images, commands }, edited: number }   // edited goes up when a file in the folder changes

Service   { name, image, build?, profiles?: string[], ports?: string[], network? }

Container { host, id, name, image, imageId, imageSize?,
            state: "created"|"running"|"paused"|"restarting"|"removing"|"exited"|"dead",
            health?: "starting"|"healthy"|"unhealthy", exitCode?, createdAt?, startedAt?, finishedAt?,
            ports?: [{ ip?, host, container, proto }], network?,
            project?, service?, stack?, protected?, update?, undone?, kept? }

Problem   { severity: "error"|"warning", message, path?, line?, missing? }
Reason    { kind, title, fix, lines }                 // section 10, Explaining failures
App       { version, compose, dir, port, authEnabled, homeView: "stacks"|"containers", notices: Notice[],
            checkedAt: string|null, checkFailed: number }
Notice    { id, severity: "warning"|"error", message }
```

A field marked `?` is left out when it is empty. The browser works out a stack's status from its containers.

`boot` changes whenever Docky starts. `rev` goes up by one per patch.

### Containers and events
1. On connect: `GET /containers/json?all=1` and `GET /images/json`, then inspect each container (8 at a time) for health, exit code and start time.
2. Subscribe to `/events` (types container and image) **before** listing, and apply buffered events after, so nothing is missed.
3. Any container event re-inspects that one container; `destroy` removes it. Image events refresh the image sizes. Ignore `exec_*` events (health checks produce them), but use `health_status`.
4. Changes are collected for 50 ms and sent as one patch.
5. If the stream breaks the host becomes `down`; its containers stay listed, greyed. Retry after 1 s, doubling to 30 s, then list again.

`imageSize` is `Size` from `/images/json`, matched on image ID. With the containerd image store it includes the unpacked data.

### Stacks
- A stack is a direct child folder of the docker folder holding a compose file. Hidden folders are skipped. A compose file in the docker folder itself is not listed.
- File names in the order Compose uses **(checked)**: `compose.yaml`, `compose.yml`, `docker-compose.yml`, `docker-compose.yaml`. dockbox looks for `compose.yml` first, but Compose picks `compose.yaml` when both exist, so Docky follows Compose or it would edit one file and run the other. More than one gives a warning in `problems`. New stacks get `compose.yml`.
- Compose is always run in the stack folder without `-f`, so `compose.override.yml` and `.env` work as on the command line.
- Two-step reading. First a quick YAML parse in Go gives service names, images, `build` and `profiles` at once. Then `docker compose config --format json` runs in the background (2 at a time, about 50 ms each) and gives the real project name, services and problems. The result is cached in memory by the hash of the compose files and `.env`.
- Watching: fsnotify on the docker folder and each stack folder, not deeper, 200 ms debounce. `POST /api/rescan` for file systems without inotify.

### Matching containers to a stack (local host only)
- Labels: `com.docker.compose.project`, `.service`, `.project.working_dir`, `.project.config_files`, `.oneoff`.
- A container belongs to a stack when its project label equals the stack's project name. This is the rule Compose itself uses. `oneoff=True` containers are listed but do not count for status.
- Project name order: `COMPOSE_PROJECT_NAME` in `.env`, then top-level `name:`, then the folder name in lower case with other characters removed (`My App.1` becomes `myapp1`) **(checked)**. Take it from `compose config`, not from own code; own code is only the first quick guess.
- Matching project but a different `working_dir`: still matched, with a warning naming the other folder. This happens when another tool saw the folder under a different path.
- Two stacks with the same project name: both get an error, and actions on them are refused.
- Compose containers that match no stack (other folders, remote hosts) have `stack: null` and are grouped by `project` in the UI, without editing.

### Stack status
| Status | When |
|---|---|
| `running` | every service that has no profile has a running container |
| `partial` | at least one runs, but not all |
| `stopped` | containers exist, none run |
| `inactive` | no containers |
| `error` | file cannot be read or parsed and nothing runs. If containers run, status follows them and `problems` holds the error |

A broken stack stays listed with the services from the quick parse or from container labels. It can be edited and its containers stopped one by one; stack actions are refused with `invalid_compose`.

## 4. HTTP conventions

- JSON both ways, UTF-8. Request bodies need `Content-Type: application/json`; limit 2 MB. Unknown fields are rejected.
- Success: 200 with a body, 201 for created, 202 for a started job, 204 for no body.
- Error, always this shape:

```json
{ "error": { "code": "invalid_compose", "message": "services.web: unknown key foo", "details": {} } }
```

| HTTP | Codes |
|---|---|
| 400 | `bad_request`, `bad_path` |
| 401 | `login_required`, `wrong_password` |
| 403 | `setup_required`, `cross_origin`, `bad_host`, `protected` |
| 404 | `not_found` |
| 409 | `changed_on_disk`, `exists`, `busy` (a job holds the stack), `in_use` |
| 413 | `too_large` |
| 415 | `binary_file` |
| 422 | `invalid_compose` (`details.problems: Problem[]`), `convert_failed` |
| 429 | `slow_down` (with `Retry-After`) |
| 502 | `docker_error` (Docker's own message), `host_down` |
| 500 | `internal` |

- `GET /` and every client route return the first page with `Cache-Control: no-store`. `/assets/*` has hashed names: `public, max-age=31536000, immutable`. Assets are stored gzipped, and only gzipped.
- Headers on every page: `Content-Security-Policy: default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws: wss:; frame-ancestors 'none'; base-uri 'none'`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`. Inline styles are needed by CodeMirror and xterm. No inline script is needed.

### First page
```html
<script type="application/json" id="docky">{"auth":"ok","state":{...State}}</script>
```
`auth` is `setup`, `login` or `ok`. `state` is present only with `ok`. Go's JSON encoder escapes `<`, `>` and `&`; keep that on.

## 5. Login

Access to Docky equals root on the host, so this part has no shortcuts.

- **Setup.** While no account exists, everything except the page, `/assets/*` and `POST /api/setup` answers 403 `setup_required`. Setup works once; the check and the write are under one lock. Whoever opens Docky first makes the account, so the README says to do it straight away.
- **Password.** One password, no username. Any characters, at least 4, no other rules. argon2id, 19 MiB, 2 passes, 1 thread, 16-byte salt, stored in the standard `$argon2id$...` form. One hash at a time (mutex), so logins cannot fill the RAM.
- **Session.** Every visit asks for the password. A login gives the page a random key of 32 bytes, which it keeps in `sessionStorage`: a reload and tabs opened from Docky keep it, closing the tab drops it. It goes with each request as `Docky-Key`, and with WebSockets as the protocol `key.<key>`, since browsers allow no header there. No cookies. The page itself comes without any data until the key is shown (`GET /api/state`); with login off the data is in the page. Only the SHA-256 of the key is stored. A key ends one hour after its last page closed, so a tab the browser brings back later asks again. Changing the password ends all others.
- **Rate limit.** Per connecting address: after 5 failures, wait 30 s, doubling up to 15 min; success clears it. `X-Forwarded-For` is ignored, so behind a proxy all visitors share one count.
- **Off and on.** Settings can turn login off after asking for the password. The account is kept, so turning it on again needs only the same password. The UI says plainly that anyone who can reach the port then controls the host.
- **Host check while login is off.** Without a login, a hostile website could reach Docky by pointing its own name at the server (DNS rebinding). So while login is off, the `Host` header must be an IP address, `localhost`, or a name in `allowedHosts`; otherwise 403 `bad_host`. The name in use when login is turned off is added automatically.
- **Cross-site requests.** `http.CrossOriginProtection` from the standard library on all routes. It lets GET through, so no GET may change anything.
- **WebSockets.** Upgrades are GETs, so they are checked separately: session first, then `Origin` host must equal `Host` (the default of `coder/websocket`; never set `InsecureSkipVerify`). A missing `Origin` is allowed only with a valid session. Open sockets are closed with code 4401 when their session ends.
- **Forgotten password.** `docker exec docky docky reset-login` then `docker restart docky`: the command leaves a `/data/reset-login` marker, and the next start removes the account and sessions, turns login on and keeps the hosts. A marker, so the running program cannot overwrite the change.

### `/data/docky.json` (mode 0600, written to a temporary file, then renamed)
```json
{ "version": 1,
  "password": "$argon2id$...",
  "sessions": [{ "hash": "hex", "expires": "..." }],
  "settings": { "authEnabled": true, "allowedHosts": [] },
  "hosts": [{ "id": "a1b2c3d4", "name": "nas", "kind": "tcp", "address": "tcp://192.0.2.10:2376", "tls": true }] }
```
TLS files: `/data/tls/<hostId>/{ca,cert,key}.pem`, mode 0600. If `docky.json` cannot be parsed Docky refuses to start; it must never fall back to setup.

## 6. Endpoints

All need a session unless noted. `{h}` host ID, `{c}` container ID, `{s}` stack ID.

### Account
| Method, path | Body | Answer |
|---|---|---|
| `POST /api/setup` (open) | `{password}` | `{key}` |
| `POST /api/login` (open) | `{password}` | `{key}`, or 401 `wrong_password` |
| `POST /api/logout` | none | 204 |
| `PUT /api/account` | `{currentPassword, newPassword}` | 204 |
| `PUT /api/settings` | `{currentPassword?, authEnabled?, allowedHosts?, homeView?}` | `Settings`. Changing `authEnabled` needs `currentPassword` |

After setup or login the client reloads the page, which brings the state.

### State
| Method, path | Answer |
|---|---|
| `GET /api/state` | `State` |
| `POST /api/rescan` | 204; changes arrive over the live socket |
| `GET /api/health` (open) | `{"ok": true}` |

### Containers
| Method, path | Body | Answer |
|---|---|---|
| `POST /api/hosts/{h}/containers/{c}/start`, `/stop`, `/restart` | none | `{command}` |
| `DELETE /api/hosts/{h}/containers/{c}?force=true` | none | `{command}`. Running without `force`: 409 `in_use`. Volumes are kept |
| `GET /api/hosts/{h}/containers/{c}/logs?before=<time>&limit=500` | none | `{lines: LogLine[], more: boolean}` |

These use the Docker API directly, because it is faster than starting Compose. `command` is the equivalent, such as `docker stop web`, shown with `-H` for other hosts. The answer comes when Docker is done (a stop can take 10 s or more), so the row shows a pending state. The new state comes over the live socket.

### Stacks
| Method, path | Body | Answer |
|---|---|---|
| `POST /api/stacks` | `{name, content}` | 201 `Stack`. Validates, makes the folder and `compose.yml`. Name: `^[a-z0-9][a-z0-9_-]{0,62}$` |
| `POST /api/stacks/{s}/validate` | `{path?, content}` | `{valid, problems, services: string[]}` |
| `POST /api/validate` | `{name, content}` | same, for a stack that does not exist yet |
| `DELETE /api/stacks/{s}` | `{confirm: "<stack ID>"}` | 204. Deletes the folder and everything in it. 409 `in_use` while containers of the project exist |
| `POST /api/convert` | `{command}` | see section 11 |

### Jobs
| Method, path | Body | Answer |
|---|---|---|
| `POST /api/jobs` | `{action, items: [{stack, services: string[]}]}` | 202 `Job` |
| `GET /api/jobs/{id}` | none | `Job` with `log` filled for each item |
| `POST /api/jobs/{id}/cancel` | none | 202 |

### Files (section 9)
`path` is relative to the stack folder, with `/`. Empty means the folder itself.

| Method, path | Body | Answer |
|---|---|---|
| `GET /api/stacks/{s}/files?path=` | none | `{path, entries: [{name, type: "file"\|"dir"\|"link"\|"other", size, modified, mode, editable}], truncated}` |
| `GET /api/stacks/{s}/file?path=` | none | `{path, content, hash, eol: "lf"\|"crlf", size, mode, uid, gid, modified}` |
| `PUT /api/stacks/{s}/file` | `{path, content, hash, eol}` | `{hash, modified, problems: Problem[]}` |
| `GET /api/stacks/{s}/history?path=` | none | `[{id, at, added, removed}]`, newest first |
| `GET /api/stacks/{s}/history/{id}?path=` | none | `{content}`; put back with the normal `PUT` |
| `POST /api/stacks/{s}/files` | `{path, type: "file"\|"dir", content?}` | 201 entry; 409 `exists` |
| `POST /api/stacks/{s}/files/rename` | `{from, to}` | entry; never overwrites |
| `DELETE /api/stacks/{s}/files` | `{path, recursive: boolean}` | 204; a folder with content needs `recursive` |

### Images and disk (section 13)
| Method, path | Body | Answer |
|---|---|---|
| `GET /api/hosts/{h}/disk` | none | `Disk` |
| `POST /api/hosts/{h}/cleanup` | `{images, containers, volumes, logs: string[], buildCache, leases: boolean}` | `{results: [{ref, error?}]}` |
| `POST /api/updates/check` | none | 204 when the check is done |

### Hosts (section 14)
| Method, path | Body | Answer |
|---|---|---|
| `POST /api/hosts/test` | host input | `{ok, engine, api, error}` |
| `POST /api/hosts` | `{name, kind, address, tls: {ca, cert, key} \| null}` | 201 `Host` |
| `PUT /api/hosts/{h}` | same; leaving out `tls` keeps the stored files | `Host` |
| `DELETE /api/hosts/{h}` | none | 204; `local` cannot be removed |

TLS keys are never sent back.

## 7. WebSockets

Everything live uses WebSocket, not SSE. Docky is mostly opened over plain HTTP, so browsers speak HTTP/1.1 and allow only 6 connections per site **across all tabs**. Three tabs, each with an SSE list and an SSE log, would block every other request. WebSockets do not count towards that limit, and the live channel and the shell need to send as well. One mechanism for all three.

Common: ping every 30 s, close if no answer in 10 s. The client reconnects after 0.5 s, doubling to 10 s, and at once when the tab becomes visible.

| Close code | Meaning |
|---|---|
| 4401 | session ended: show login, do not reconnect |
| 4404 | container or host gone |
| 1011 | server error, reason text has the message |

### `GET /api/live?boot=&rev=` (one per tab)
Server to client, JSON:
```ts
{ type: "state", state: State }                       // only when patches cannot bridge the gap
{ type: "patch", rev, hosts?, stacks?, containers?, jobs?, app?, removed?: { [kind]: string[] } }
{ type: "stats", host, items: { [containerId]: [cpu, mem, down, up] } }
```
Client to server: `{ "stats": boolean }`, false while the tab is hidden.
- Patches carry whole objects, replaced by ID. `app` is replaced entirely. Job steps and output are part of `Job`.
- `boot` and `rev` come from the state in the page. If `boot` matches and the patches since `rev` are still held the server sends only those, otherwise `state`. A normal page load therefore gets the state once.
- A client that cannot keep up is disconnected and reconnects.

### `GET /api/hosts/{h}/containers/{c}/logs/stream?since=`
```ts
{ type: "lines", lines: LogLine[] }        // LogLine = [time, "o"|"e", text]
{ type: "end" }
```
- Docker call: `stdout=1&stderr=1&timestamps=1&follow=1&tail=N`. Without a TTY the stream is split into frames with an 8-byte header; with a TTY it is raw and all lines are `"o"`.
- Lines are batched for 50 ms or 500 lines. A line over 16 KB is cut, with a mark. A slow browser slows down the reading; lines are not dropped.
- Colour codes are passed through. The browser turns them into styled text and never into HTML.
- Level detection (below), JSON formatting and search happen in the browser, and so does live or paused (section 16). While paused it keeps receiving, up to the 10,000 lines it holds.
- When a container restarts the client reconnects with `since=<last time>` and drops lines it already has.
- **Older lines:** Docker applies `tail` before `until` **(checked in the source)**, so `until` + `tail` gives nothing useful. `GET .../logs?before=` asks for a time window with `since` and `until` instead: the 5 minutes before, then 1 hour, 1 day and everything, until it has `limit` lines; it keeps the last `limit`.

**Finding the level of a line.** In the browser, fixed rules, first match wins, worked out once per line when it arrives:
1. JSON: `level`, `severity`, `lvl`, `log.level`. Text in any case, or numbers as pino and bunyan use them (10 to 60; 50 and 60 are errors).
2. `level=error` and the like in key=value lines.
3. A level word or its short form in the first 80 characters, in capitals or in brackets: `ERROR`, `ERR`, `[E]`, `FATAL`, `CRITICAL`, `PANIC`, `WARN`, `WRN`, `[W]`, `INFO`, `INF`, `DEBUG`, `DBG`, `TRACE`. Also lines starting with `panic:`, `fatal:`, `Traceback (most recent call last)`, `Exception in thread` or `Unhandled`.
4. Access logs: the status after a quoted request (`"GET / HTTP/1.1" 500`) or a `status` field. 500 to 599 is an error, 400 to 499 a warning.
5. Nothing found: no level, no colour, shown only under All. Docky does not guess.
- Not a sign of an error: the stream (many apps write everything to stderr), the word inside a sentence or file name (`0 errors found`, `error.log`), `error=null` or an empty value.
- **Crash details stay together.** Lines after an error that are indented or start with `at `, `Caused by:`, `File "`, `goroutine ` or `...` belong to it, and so does the last line of a Python traceback. The group gets the level of its first line, is filtered and copied as one, and ends at the next line that has a level or a time of its own, or after 500 lines.

### `GET /api/hosts/{h}/containers/{c}/shell?cols=&rows=&sh=`
- Binary messages are terminal bytes in both directions. Text messages are control: client `{cols, rows}`, server `{type:"exit", code}` or `{type:"error", message}`.
- Exec: TTY, `Env: ["TERM=xterm-256color"]`, command `/bin/sh -c "command -v bash >/dev/null 2>&1 && exec bash; exec sh"`, or only `sh` with `sh=sh`. No shell in the image gives a clear `error`.
- Docker has no call to end an exec. On disconnect Docky sends Ctrl-C and Ctrl-D and closes the stream, which ends an idle shell. A program that ignores both keeps running in the container.

## 8. Compose validation

**In the editor.** Colours, and our own completion of keys and common values. No schema in the browser: the server's answer comes in well under a second, and it is the one that counts.

**On the server (decides).** The unsaved text goes in on standard input, together with an override file if one exists **(checked)**:
```
docker compose --project-directory <dir> -f - [-f compose.override.yml] config -q
```
Standard input still reads `.env` from the folder **(checked)**. Saving `compose.override.yml` checks it the other way round. Time limit 10 s. The client calls `validate` 500 ms after typing stops; `PUT file` always runs it again.

| Case **(checked)** | Exit code | Result |
|---|---|---|
| Unknown key, wrong type, bad YAML | 1 | error, save refused with 422 |
| `${TAG}` not set | 0 + warning on stderr | warning, blank is used |
| `${TAG:?message}` not set | 1, `required variable TAG is missing a value` | warning, see below |
| `env_file` missing | 1, `env file ... not found` | warning, see below |

The last two are not faults in the compose file; often the `.env` just has not been made yet. When the only failure is one of these, Docky runs `config --no-interpolate --no-env-resolution -q`. If that passes, the save is allowed with a warning and the UI offers to create the file. Deploying it still fails with Compose's own message. The two messages are matched as text, so a test must cover them when the pinned Compose version changes.

**History of compose files.** Every save first keeps the version that was on disk, also if it was changed outside Docky: `/data/history/<stack>/<file>/<time>`, mode 0600, the last 10 per file, none when nothing changed. Only compose files. "History" above the editor lists them with the number of lines that differ; picking one shows the differences and "Put back". That is a normal save with the usual validation and 409 check, so it can be undone too, and it does not restart anything. The history goes when the stack folder is deleted in Docky.

**Ports, before starting.** `validate` and every `start`, `update` and `deploy` compare the published ports of the file with each other and with the running containers on that machine (same protocol, overlapping address). A clash is a warning in `problems` with its line, naming the container that has the port; saving and starting stay possible. A stopped container holds no port. Programs outside Docker cannot be seen from inside a container, so those show up only when the start fails.

## 9. Files

- **Confinement.** All access goes through one Go `os.Root` opened on the docker folder. It refuses `..` and symlinks that lead outside, also when a link is swapped during the call. Absolute symlinks are always refused, even to a place inside. A request path must also pass `filepath.IsLocal`. A relative link from one stack into another works.
- **Deleting** a link removes the link, not its target. The stack folder itself and the active compose file cannot be deleted here. Recursive delete does not follow links.
- **Size.** Files over 1 MB: 413 `too_large`. Listing stops at 2,000 entries with `truncated: true`.
- **Binary.** A NUL byte in the first 8 KB or invalid UTF-8: 415 `binary_file`. Listed, not opened. Only regular files are opened (no sockets, pipes or devices).
- **Line endings.** The editor works with LF. `eol` is found on reading and put back on saving. A BOM is kept.
- **Changed on disk.** `hash` is the SHA-256 of the bytes read. On save the current file is hashed again; a difference gives 409 `changed_on_disk` with `details: {hash, content}`, and the UI offers to compare, reload or overwrite (save again with the new hash). The live socket's stack patch also makes an open editor check at once.
- **Saving.** Write `.docky-<random>.tmp` in the same folder, set owner and mode to those of the old file, fsync, rename. A link is resolved first and its target is replaced, so the link stays. New files take the owner of their folder, mode 0644. ACLs and extended attributes are not kept.
- **Catch.** Renaming gives the file a new inode. A container that mounts that single file (`./app.conf:/etc/app.conf`) keeps the old content until it restarts; one that mounts the folder sees the change. After saving, the UI says "Restart to apply".
- `.docky-*.tmp` files are hidden from lists and removed at start-up.

## 10. Jobs

```ts
Job   { id, action: "start"|"stop"|"restart"|"down"|"update"|"deploy"|"undo",
        state: "queued"|"running"|"done"|"failed"|"canceled", createdAt, finishedAt?, items: Item[] }
Item  { stack, services: string[], state: "queued"|"pulling"|"working"|"done"|"failed"|"canceled",
        step: string, p: number, rows?: {[service]: string},      // step in words, bar 0 to 1, status per row
        commands: string[], seconds?, reason?: Reason, crash?: string, log: string[] }
```

Empty `services` means the whole stack. All commands run in the stack folder.

| Action | Whole stack | Chosen services |
|---|---|---|
| `deploy` | `docker compose pull`, then `docker compose up -d --force-recreate --remove-orphans` | `docker compose pull web`, then `docker compose up -d --force-recreate web` |
| `update` | `docker compose pull <services with an update>`, then `docker compose up -d <running services>` (no names when all run) | same |
| `start` | `docker compose up -d` | `docker compose up -d web` |
| `stop` | `docker compose stop` | `docker compose stop web` |
| `restart` | `docker compose restart` | `docker compose restart web` |
| `down` | `docker compose down` | not allowed |

- **Undo an update.** Before an `update` job pulls, Docky notes the image ID each service's container uses. A pull moves the tag to the new image and leaves the old one untagged. While that image is on the disk, "Undo update" is in the stack's menu and on its page. It runs `docker tag <old id> <image>` for every service changed by that update, then `docker compose up -d --pull never <services>` (stopped ones with `--no-start`). **(checked)** with Docker 29.10.2, containerd image store, also with `pull_policy: always`.
  - Kept in `/data/docky.json` per stack: service, image name, old ID, time. One step back only; the next update replaces it.
  - All old images of that update must still be there, or the undo is not offered: half an undo could mix versions. If one goes missing at the last moment, nothing is changed.
  - Not offered when the compose file now names another image. This machine only, and not for Docky itself.
  - The data is not put back; the question before says so.
  - Afterwards the update is offered again, marked "undone" and not ticked, until a newer image appears.
- `start` is the quick one: it creates what is missing and pulls only images that are not there. `deploy` is dockbox's flow.
- `update` lets Compose replace only what has a new image. All running services are named, not just the updated ones, so a service that shares another one's network (`network_mode: service:x`) is replaced with it. Stopped services stay stopped: they get `docker compose up --no-start <names>` instead, so they use the new image at the next start.
- For chosen services Compose also starts the services they depend on; a dependency whose configuration changed is recreated. Everything else is left alone. `--no-deps` is not used, since an app would then start without its database.
- `apply` (after editing the compose file) is a `start` of only the services that run now: `up -d --no-deps <running ones>`, so stopped and never created ones stay as they are, also when a running one depends on them. A service added to the file needs Start. `restart` of a whole stack names the running ones too, because Compose would start the stopped ones. `update` and `undo` follow the same rule. Start starts everything.
- `down` removes containers and networks, never volumes or files.
- **Order.** Items run from top to bottom in the order sent. A failed item is recorded and the next one runs. The job is `failed` if any item failed.
- **At the same time.** One `deploy` or `update` job runs at a time; more wait in order. Other actions do not wait for it, so stopping one stack works while another pulls. Each stack has a lock: a second job on it waits. A direct container action on a locked stack gives 409 `busy`. An identical waiting job is returned instead of adding a second.
- **Browser closed.** Jobs belong to the server and carry on. A page opened later finds them in the state and can watch the log.
- **Docky restarts.** The running command dies with it and the queue is lost; containers stay as they were at that moment. Jobs are kept in memory only (last 20, log up to 1 MB per item).
- **Staying up.** After a start the lock is released and Docky watches for about 8 s that the containers stay up. Stopping or restarting one yourself ends that watch.
- **Cancel.** SIGINT to the process group, SIGKILL after 10 s, remaining items `canceled`.
- **Progress.** Compose runs with `--progress json`, one object per line **(checked)**: `id`, `parent_id`, `status` (`Working`, `Done`, ...), `text`, `details`, `current`, `total`, `percent`. Sum `current` and `total` over the layers for the bar. Lines that are not JSON, and `{"error": true, "message"}`, go to the log. stdout and stderr are both read.
- **Command shown.** `commands` holds the command as you would type it, with `cd <dir> &&` in front. The only difference from what runs is the added `--progress json`; the binary is called directly as `docker-compose`, which works without the docker CLI **(checked)**.
- **Report.** When a job ends: each item with result, time, failed stage, last 6 log lines, the full log to copy, and the command to run by hand.
- **Explaining failures.** When an item fails, or a container exits within 10 s of a start, `reason` gives a title and a fix in plain words. Docker's own message always stays visible below it, and Docky never changes a file by itself. Fixed rules in `internal/explain`, matched as text; no match means `reason: null` and only Docker's message. Texts seen with Docker 29.10.2 and Compose 5.8.1 **(checked)**, so a test covers each one when the pinned version changes:

| Docker says | `kind` | Docky says |
|---|---|---|
| `Bind for :::8080 failed: port is already allocated` | `port` | Port 8080 is already used by `<container>`. Use another port or stop that one |
| `failed to bind host port 0.0.0.0:80/tcp: address already in use` | `port` | Port 80 is used by a program outside Docker |
| `failed to resolve reference "...": ...: not found` | `image` | This tag does not exist. Check the version |
| `pull access denied for ..., repository does not exist or may require 'docker login'` | `image` | This image does not exist, or it is private |
| `network x declared as external, but could not be found` | `network` | The network `x` does not exist yet, with the command that makes it |
| `The container name "/x" is already in use by container` | `name` | Another container is already called `x` |
| `exec: "x": executable file not found in $PATH` | `command` | The image has no program called `x`. Check `command` and `entrypoint` |
| `error gathering device information ... "/dev/x": no such file or directory` | `device` | This machine has no `/dev/x` |
| `bind source path does not exist: /path` | `path` | The folder `/path` does not exist |
| exits with 137 and `OOMKilled` true | `memory` | Stopped for using too much memory, with the limit if one is set |
| exits, and `Permission denied` or `EACCES` is in its last lines | `permission` | The app may not write to `<path>`. Check who owns the folder, and `user:` |

Not checked yet: too many downloads from Docker Hub (`toomanyrequests`), disk full (`no space left on device`), no connection to the registry.
- **Crashes.** A container that stops again right after a start gets the exit code in words (1 the app reported an error, 126 not allowed to run, 127 program not found, 137 killed, 139 crashed) and its last error group from the log, up to 20 lines.
- **`build:` services.** Compose 5 has no builder of its own and hands builds to buildx, which is not in the image (75 MB unpacked). If a selected service has `build:` and its image is missing, the item fails with that explanation and the command to run on the host. Not yet tested how Compose words this itself.
- **Private registries.** Mount the host's `/root/.docker/config.json` read-only to the same path in Docky. Credential helpers do not work.

## 11. docker run converter

In Go (`internal/convert`), so the result goes through the same validation. It never runs anything.

`POST /api/convert {command}` ->
```json
{ "name": "web", "compose": "services:\n  web:\n ...", "warnings": [{ "flag": "--rm", "message": "..." }], "problems": [] }
```

**Reading the command**
- POSIX shell rules: single quotes, double quotes, backslash. Line continuations `\`, and also `^` (cmd) and a backtick (PowerShell) at the end of a line. Windows line ends. A leading `$ ` or `# ` prompt, `sudo`, and `docker container run` or `docker create`.
- `$VAR` and `${VAR}` stay as they are, with a warning that they now come from `.env`. `$(pwd)`, `$PWD` and `${PWD}` in a volume become `.`. Other `$(...)`: warning. A `$` inside single quotes is written `$$`.
- Flags: `--flag value`, `--flag=value`, `-p80:80`, joined short flags (`-dit`), `--flag=false`. After the image, everything is the command. An unknown flag is an error (422), because its value could be taken for the image.
- `;`, `&&`, `|` or a second command: only the first `docker run` is converted, with a warning.

**Mapping**

| Flags | Compose |
|---|---|
| `--name` | `container_name`, and the service name (cleaned up). Without it: the last part of the image name |
| `-p`, `--expose` | `ports` (always quoted), `expose` |
| `-v`, `--mount`, `--tmpfs` | `volumes` (`--mount` in long form), `tmpfs`; named volumes added at top level |
| `-e`, `--env-file`, `-l`, `--label-file` | `environment`, `env_file`, `labels`, `label_file` |
| `--network`, `--network-alias`, `--ip`, `--ip6`, `--link-local-ip` | `host`, `none`, `container:x` to `network_mode`; others to `networks` with `external: true` |
| `--restart`, `-u`, `-w`, `-h`, `--domainname`, `--entrypoint`, command | same meaning; command as a list |
| `-i`, `-t`, `--init`, `--privileged`, `--read-only` | `stdin_open`, `tty`, `init`, `privileged`, `read_only` |
| `--cap-add/drop`, `--security-opt`, `--device`, `--device-cgroup-rule`, `--group-add`, `--gpus`, `--runtime` | `cap_add/drop`, `security_opt`, `devices`, `device_cgroup_rules`, `group_add`, `gpus`, `runtime` |
| `-m`, `--memory-reservation`, `--memory-swap`, `--memory-swappiness`, `--cpus`, `-c`, `--cpuset-cpus`, `--cpu-period/quota`, `--cpu-rt-*`, `--pids-limit`, `--shm-size`, `--ulimit`, `--blkio-weight*`, `--device-read/write-*` | `mem_limit`, `mem_reservation`, `memswap_limit`, `mem_swappiness`, `cpus`, `cpu_shares`, `cpuset`, `cpu_period/quota`, `cpu_rt_*`, `pids_limit`, `shm_size`, `ulimits`, `blkio_config` |
| `--dns*`, `--add-host`, `--sysctl`, `--mac-address`, `--link`, `--volumes-from` | `dns`, `dns_opt`, `dns_search`, `extra_hosts`, `sysctls`, `mac_address`, `external_links`, `volumes_from: container:x` |
| `--health-*`, `--no-healthcheck` | `healthcheck` |
| `--log-driver`, `--log-opt` | `logging` |
| `--pid`, `--ipc`, `--uts`, `--userns`, `--cgroupns`, `--cgroup-parent`, `--oom-*`, `--storage-opt`, `--umask`, `--use-api-socket`, `--annotation`, `--isolation` | key of the same meaning |
| `--stop-signal`, `--stop-timeout`, `--platform`, `--pull` | `stop_signal`, `stop_grace_period`, `platform`, `pull_policy` |
| `-d`, `--sig-proxy`, `--detach-keys`, `-q` | dropped silently |
| `--rm`, `-P`, `-a`, `--cidfile`, `--volume-driver`, `--cpuset-mems` | dropped with a warning that says what is lost |

Every target key above exists in the current schema **(checked)**. An anonymous volume (`-v /data`) is kept, with a hint to use a named one. The result opens in the editor as a new stack; nothing is saved yet.

## 12. Metrics

- Collected only while at least one live socket has `stats: true`. Every 2 s per host, running containers only, 8 requests at a time: `GET /containers/{id}/stats?stream=false&one-shot=true`. One-shot answers at once but has no previous reading, so Docky keeps its own. When the last watcher leaves, polling stops and the readings are dropped.
- The first round gives `cpu`, `up` and `down` as `null`; figures appear after about 2 s.
- Formulas are the ones in the docker CLI **(checked in the source)**:

```
cpu%  = (cpu_stats.cpu_usage.total_usage - previous) / (cpu_stats.system_cpu_usage - previous) * online_cpus * 100
        online_cpus = 0: use len(percpu_usage). One full core is 100, so 4 cores can show 400.
mem   = memory_stats.usage - cache
        cache = stats.total_inactive_file if present (cgroup v1), else stats.inactive_file (v2);
        not subtracted if it is not smaller than usage
mem%  = mem / memory_stats.limit * 100   (limit = host RAM when no limit is set)
up    = (sum of networks[*].tx_bytes - previous) / seconds between the two "read" times
down  = same with rx_bytes
```
- Negative differences (container restarted) give `null` for that round.
- No network figure (`null`, shown as a dash) for `network_mode: host` and `none`. `container:x` shows the figures of the container whose network it uses, so do not add them up.
- If all containers report memory 0, the kernel has the memory cgroup off (common on Raspberry Pi): show a dash and one notice.

## 13. Disk

Read only when the Disk page opens or is refreshed: `GET /system/df?verbose=1`. It can take many seconds on a large host; one request per host at a time, others share the answer. Since API 1.52 the fields are `ImageUsage`, `ContainerUsage`, `VolumeUsage` and `BuildCacheUsage` (each with `TotalCount`, `ActiveCount`, `TotalSize`, `Reclaimable`, `Items`); the old top-level lists are gone. The Go client converts older answers **(checked)**.

```ts
Disk  { free: [{ path, total, free }]?, images: Usage, containers: Usage, volumes: Usage, buildCache: Usage, items... }
Usage { count, size, reclaimable }
```
The exact fields are in `internal/core/disk.go`.

- **Unused** means no container uses the image, stopped ones included. `stacks` names inactive stacks whose compose file mentions it, so it is not deleted by surprise.
- `unique` is `Size - SharedSize` (`null` when `SharedSize` is -1). Images share layers, so single sizes do not add up; the total is Docker's `Reclaimable`.
- **Free space, local host only.** `statfs` on `/` inside the container gives the disk that holds Docker's data (overlay passes the call to its upper folder), and `statfs` on the docker folder gives that one. Shown once if they are the same disk. For other hosts `free` is `null`, because the Docker API does not report it. Tested inside a container.
- **Clean-up** shows a list first. Ticked at the start: untagged images and build cache, but not images kept for an undo (section 10); those say "undo for sonarr", and deleting one warns that the undo goes with it. Listed but not ticked: unused tagged images, stopped containers, container logs over 1 MB, volumes no container has. "Everything" leaves volumes alone: they hold data, so each has to be ticked itself.
- **Leftovers and logs, this machine only.** With Docker's containerd image store every container has a lease in containerd, named after its ID. When a container disappears uncleanly the lease stays and so does its space, which Docker neither shows nor frees. Same rule as dockbox: only leases named like a container ID, without a container, older than an hour; those of pulls and builds are never touched. Deleting is done with `sync`, so the space is free right away. Docky has neither containerd's socket nor Docker's folder, so `helper` (`internal/leftover`) runs for a moment in a container of Docky's own image, without network, with just those two mounted. It carries the label `docky.helper`, which keeps it out of the list. Without containerd's socket only logs are found. Other hosts show neither, because they do not have Docky's image.
- A log is emptied in place, which is safe while the container runs; its older parts are deleted.
- Docky deletes exactly the items sent, by reference and without force, not with `prune`; something that came into use meanwhile fails safely and is reported. Build cache uses `POST /build/prune?all=true`.

### Update check
- Runs once a day at 03:00 IST (Asia/Kolkata), which is 21:30 UTC all year: no daylight saving, so no time zone data is needed. One timer, never at start or on page load. "Check now" in the update menu asks at once. If Docky was off at that time, it waits for the next night.
- Covers the images of all containers on every connected host, stopped ones included. Each image name is asked once, 4 at a time, 10 s limit.
- Ask the registry with `HEAD /v2/<name>/manifests/<tag>` (anonymous token, `Accept` with the index and manifest types) and compare `Docker-Content-Digest` with the image's `RepoDigests`. Nothing is downloaded. An update is a new image under **the same tag**; `:10.10` never reports `:10.11`.
- Skipped: images pinned by digest and images built locally. Private registries and errors count in `failed` and are never shown as up to date.
- The newest digest per image is kept in `/data/docky.json`, so a restart does not lose the result. `containers` is worked out again when a container or image changes, so an updated app leaves the list at once.
- The list page shows one small line of text, without a dot, beside the machine picker: "3 updates" (apps, a stack counts once, following the picker), "Up to date", or "Not checked yet". A click opens a menu with every app ticked, the time of the check and one button ("Update all 3", or "Update 2" after unticking), which starts one `update` job at once and shows its progress and report. Apps on other machines are listed but cannot be ticked, because their compose files are not here; neither can Docky's own stack or one with an invalid compose file. When `failed` is not 0 the list says how many could not be checked.
- Tested against Docker Hub, ghcr.io, quay.io and gcr.io (`DOCKY_LIVE=1 go test -run Digest ./internal/core`).

## 14. Hosts

Each host shows its totals: cores and RAM from `GET /info` (`NCPU`, `MemTotal`), read on connect. Disk size only for this machine (section 13), because Docker does not report it. No live use here.

The Hosts page ends with a line "Agents, coming soon": a small helper on another host that would give Docky its compose files and inactive stacks. Text only. Agents are not designed and not part of the first version.

| Kind | Address |
|---|---|
| `local` | `/var/run/docker.sock`, always there |
| `socket` | `unix:///path/to.sock`, which must be mounted into Docky |
| `tcp` | `tcp://name:2375`, or port 2376 with TLS (own CA, client certificate and key pasted as PEM). Server certificates are always verified |

| | local | other hosts |
|---|---|---|
| Containers: list, start, stop, restart, delete | yes | yes |
| Logs, shell, metrics | yes | yes |
| Images, disk usage, clean-up | yes | yes |
| Free disk space | yes | no |
| Stacks, deploy, editor, files, new | yes | no |

- The oldest supported Docker is API 1.40 (Docker 19.03), the client's minimum. Only 1.57 can be tested here.
- `GET /info` returns the daemon's ID. A host with the same ID as one already added is refused, so the same daemon is not listed twice and self-protection cannot be bypassed.
- Connect time limit 5 s; TCP keepalive 30 s. A slow or dead host never delays the page or other hosts.
- The UI warns when saving TCP without TLS: anyone who can reach that port has root on that machine.

## 15. Protecting Docky

- **Finding itself.** At start: inspect the container named by the hostname. If that fails (custom hostname, host network), take the 64-character ID from `/proc/self/mountinfo` (`/containers/<id>/hostname`). If neither works Docky is running outside a container and there is nothing to protect.
- That container has `protected: true`, and so does its stack if it lies in the docker folder. The server refuses stop, restart, delete, `down`, `deploy`, `start` and clean-up on them with 403 `protected`. The UI hides the buttons and shows the command to run on the host. Restart is refused too: Docky would die during the request.
- Editing Docky's own compose file is allowed.
- **The docker folder's path.** Docker reads the paths in a compose file on the server, so `./data` must become the server's path and not `/docker/x/data`. At start Docky asks Docker where its `/docker` comes from, makes a link with that path inside its own container, and uses that path for everything (`internal/core/samepath.go`): Compose, labels and the commands shown are then the same as when you run them on the server. The link replaces nothing but an empty folder. If it cannot be made (a folder below `/docker` itself, or one the image uses, such as `/usr`), or nothing is mounted, a `Notice` says what to change and stack actions are refused.

## 16. Frontend

- Plain JavaScript modules bundled by esbuild. `store.js` holds the state and applies patches; each page is a module that draws HTML and updates what changed in place. Routes are in the hash: `#/`, `#/s/<stack>/<service>/<tab>`, `#/new`, `#/disk`, `#/hosts`, `#/settings`, `#/deploy` (progress and report of an update).
- Top links: New, Disk, Hosts, Settings. Start, stop, restart and delete are on each stack and container in the list (buttons on the row when you point at it, and its menu). Where "Pull and recreate" (`deploy`) goes is an open question in PROGRESS.md.
- Home lists the containers of every machine in one list sorted by name, without headings or marks for the machine. The app's own page says "on nas", and so does the question before deleting. One picker above the list ("All machines", or one machine) narrows it; the choice is kept in the browser. No search box and no All/Running/Stopped/Problems filter. A machine that does not answer is named at the end of the list with its error.
- "Pull and recreate" needs a compose file, so it is for stacks on this machine only. Disk shows one machine at a time, with the same picker.
- **A row's menu has no button.** It is a bubble of round icons that springs up above the pointer: after 0.2 s of holding the right mouse button (a right click alone does nothing; the menu key and Shift+F10 work too), or 0.38 s of holding on a touch screen. Slide onto an icon while holding, it grows, let go to choose; let go without sliding and it stays open to click or tap; slide away and let go to cancel. Only actions that can be used now are in it. Movement is `transform` and `opacity` only, and on touch the list does not scroll meanwhile. The hold is timed in our code, because iPhones send no `contextmenu`. Letting go after a hold, or the click that closes the bubble, does not open the row. A short vibration on open and on each icon on touch, where the browser has it (not on iPhones).
- **Layout: everything starts at the left edge**, nothing is centred except dialogs. The header is the name "Docky" very large (60 to 108 px, following the window), the menu stacked under it in small capitals, then the page; it scrolls away with the page. Below 1100 px wide, a container's page keeps name and menu on one small line, because logs, shell and files need the height. **From 1100 px wide** name and menu stand still in a column on the left on every page, and the page starts beside them at the top and uses the rest of the width (up to 1500 px): Disk shows its four totals side by side, Settings has two columns. Login has the same large name, one password field with the focus in it from the start, and from 1000 px wide a snowy mountain in dither dots on the right. The dots are stored in the code (`peak.js`, about 7 KB packed), loaded only on this page after the form is there, and drawn once on a canvas. No image file, nothing runs afterwards, and narrow screens do not load it. No logo; the skull is only the favicon.
- Look: `#242424`, Space Grotesk and Roboto Mono (self-hosted, latin only, preloaded), white accent, skull favicon from the portfolio. 
- Lazy chunks: editor (CodeMirror), terminal (xterm). Load them on hover or focus of the tab, so opening feels instant.
- **Logs are live or paused, without a button.** They open at the end, live. Any move up (wheel, swipe, keys, scroll bar) or selecting text pauses at once, before the first pixel, and then nothing moves. Reaching the end again goes on live. A small round arrow in the corner jumps there; it shows only while paused and scrolling towards the end, and fades 1.4 s after. No counter. A finger resting on the lines holds them still. One eased motion (`scrollTop` in `requestAnimationFrame`, only while there is something to catch up) serves new lines and the way back; from far away only the last screen glides by. Lines removed or added at the top move the view by the same amount (`overflow-anchor` is off, Safari does not have it). A search while paused keeps the line at the top in place.
- **A double click marks no words of the interface.** Logs, code, commands, messages, inputs, the editor and the shell can still be marked and copied.
- **The browser's right-click menu is off** on the whole site, for the mouse only: on Android the same event also starts selecting and pasting.
- **A click on a port copies `address:port`**, in the list and on the container's page, without `http://`, and says so. The address is `Host.ip`. Docky can only see it on the host network, which is why the compose file uses that; behind `ports:` the address Docky was opened with is copied instead. `Host.ip` is, for this machine its Tailscale address if it has one (an interface address in 100.64.0.0/10, such as on `tailscale0`), else the address of the interface with the default route; for a TCP host the one it was added with. A port published on one certain address copies that address. The browser's clipboard needs https, so on plain http `execCommand('copy')` is used.
- Figures (CPU, RAM, image, down, up) are grey, very low ones darker; ports are bright. Columns have fixed widths next to each other and do not spread over a wide window; the status column fits the longest text, "Exited (137), restarting" (156 px).
- Logs draw only the visible lines. Levels follow the rules in section 7; a line without one has no colour. Colour is never the only sign.
- New: "Blank compose" is the first option and the one that opens, "From docker run" is second.
- **On a PC no text box has the focus in the shell.** Windows' text cursor indicator draws a dot on any focused text box, also an invisible or off-screen one, and xterm.js focuses such a box. So with a mouse the terminal element takes the focus and passes keys and paste on; xterm's text box is used on touch screens, and when an accent key or an input method needs it.
- The shell, the editor and the `docker run` box sit straight on the page like the logs: no border, no box, no own background. The xterm and CodeMirror themes use `#242424`.
- **Start shows every step, where you clicked.** The row's status follows along: Looking up, Fetching 40 %, Unpacking, Creating, Starting; services whose turn has not come say Waiting. Under the row a box opens with the step in words ("Fetching web, 82 of 182 MB"), a bar, the command and Docker's own output, and Cancel. When it is up the box closes by itself after about 2 s. When it fails, or the container stops again at once, it stays open with the reason and the fix in plain words (section 10) above Docker's message, Try again, Open files or Open logs, and Close. The same box shows on the app's page. Start, "Create and start" and Start on the Files tab all use it; updates of several apps have their own page with the same steps.
- Where the steps come from: a `start` job keeps them in its `Item`, which every patch carries (Compose's JSON progress, section 10). Download sizes are summed over the layers; lines about the same layer or container replace each other instead of piling up. Starting an existing container goes through the Docker API, which gives no steps, so there it is only Starting and the result.
- Status marks: none for running or stopped. Partly running has none either. A yellow dot (the stack's file has a warning: a port that is taken, containers started from another folder; the text shows on hover) or a red one (error, unhealthy while it runs, invalid file) sits after the name; a small spinner while something runs. Stopped and never-created rows are greyer as a whole. The status column always says it in words.
- **Home view**, set in Settings and the same in every browser: `stacks` (default) groups containers under their stack; `containers` gives every container its own row, sorted by container name, without stack rows or "Collapse all". Services that have no container are not shown there. The Inactive group and the update line are the same in both.
- **Inactive** stacks (status `inactive`: a folder with a compose file and no container) are not in the main list. They are in an "Inactive" group with a count at the end of the list, in a darker grey, with the machine's name where the status would be. The group is always closed when the page opens; it is not remembered. Starting one moves it to its place in the list at once and the page scrolls there; deleting its containers moves it back. **Stopped** ones have a container and stay in the list, grey, with "Stopped 3 w". A folder with an invalid file stays in the list, since it needs attention.
- **The bin of an inactive stack deletes its folder** with everything in it. The first click asks in the row ("Click again to delete"), the second within 5 s does it. Refused when a container uses the folder or another disk or share is mounted in it.
- The editor always wraps long lines.
- Links have no `href`, so the browser does not show the address in a corner on hover. One handler gives them click, Enter, middle click and Ctrl+click (new tab). The browser's right-click "Open in new tab" is lost.
- Licence: own, all rights reserved, `LICENSE`. 0.1.0 to 0.1.3 were MIT. Repository `github.com/bunnxr/docky`, image `ghcr.io/bunnxr/docky`.
- Settings ends with "Made by @bunnxr", which opens https://bunnxr.com in a new tab (`noopener`). `web/build.mjs` and the start of the program check that it is there and stop without it. Every source file begins with the copyright line; the built files carry it too.
- An app's page shows the full image name with its tag beside the status, for the service that is open.
- Smooth changes, all in the browser and only on opacity or transform:
  - The header never redraws, it only changes between large and one line. Pages cross-fade in 140 ms (View Transitions), and clicks work during it. Browsers without it switch at once.
  - Another tab or service of the open stack keeps the page and swaps only the pane.
  - A changed container updates its own row in place (keyed lists). Rows that move slide, new rows fade in, menus and dialogs fade out.
  - New log lines slide the list up. When lines come faster than about 5 a second, add them once per frame without the slide.
  - Going back to the list restores the scroll position. The scrollbar's space is always reserved, so pages do not shift sideways.
  - A page that was open before shows its last data at once and updates behind it (Disk included). A spinner is only for the very first time.
- Every destructive action asks first and names what goes.
- Works on a phone, by keyboard, and with `prefers-reduced-motion`.
- **Phone** (up to 720 px wide): the same large name with the stacked menu, one line on a container's page; a container's actions are icons beside its name; everything you tap is about 40 px high, small links get an invisible larger area. The shell has a key bar: Esc, Tab, Ctrl (holds for the next key) and arrows. When the on-screen keyboard opens, the page shrinks to the space above it (`visualViewport`, needed for iPhones) and the parts above the tabs hide. Text boxes, the editor included, are 16 px on iPhones, or Safari zooms in. No sideways scroll at 320 px. On its side, the page scrolls so logs and shell stay usable.
- Development: `node web/build.mjs --watch` rebuilds on change; the files are embedded, so build the Go program again to see them.

## 17. Performance targets

Measured by the tester on the release image, amd64, 50 containers of which 30 run, unless noted. Basis: measured gzip sizes are CodeMirror + yaml 175 KB, validator 46 KB, xterm 89 KB + 3 KB CSS, compose binary 11.6 MB (34 MB unpacked), Alpine 3.9 MB, fonts 59 KB. The rest are estimates to be confirmed in phases 1 and 2.

| What | Target | How |
|---|---|---|
| Image, compressed | <= 35 MB | sum of layer sizes in the registry manifest |
| Image, unpacked | <= 75 MB | `docker image inspect` on the classic store, or `docker save` size |
| Start to first answer | <= 1 s | loop on `/api/health` |
| RAM, nobody watching | <= 40 MB | cgroup `memory.current` minus `inactive_file`, after 5 min |
| RAM, one browser on the list | <= 60 MB | same |
| CPU, nobody watching | <= 0.2 % of one core | `cpu.stat` over 5 min |
| CPU, one browser on the list | <= 3 % of one core | same |
| First page, server time | <= 20 ms | `curl` time to first byte on localhost, median of 20 |
| First page HTML | <= 15 KB gzip | `curl --compressed` |
| First visit, everything | <= 170 KB, fonts included | browser network log |
| Later visit | <= 20 KB | same, warm cache |
| List painted | <= 300 ms first visit, <= 150 ms later | Chrome on localhost, no throttling |
| Editor chunk | <= 240 KB gzip | network log |
| Terminal chunk | <= 100 KB gzip | network log |
| Container started outside Docky appears | <= 300 ms | `docker start` to DOM change |
| Logs, first 500 lines | <= 300 ms | click to paint |
| Page or tab switch, menu, fold | first new frame <= 100 ms with 4x CPU slowdown | performance trace |
| Rows redrawn when one container changes | 0, the row updates in place | mutation observer |
| Logs at 1,000 lines a second | no main-thread task over 100 ms | performance trace |

## 18. Build and release

**Dockerfile**
1. `node:24-alpine` on `$BUILDPLATFORM`: `npm ci`, `node build.mjs` (bundles, hashed names, gzip).
2. `golang:1.27-alpine` on `$BUILDPLATFORM`: `CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath -ldflags "-s -w -X main.version=$VERSION"`.
3. `alpine:3.25` on `$BUILDPLATFORM`: download `docker-compose-linux-x86_64` or `-aarch64` v5.8.1 from GitHub and check it against its `.sha256`.
4. `alpine:3.25`: copy both binaries to `/usr/local/bin/`. `VOLUME /data`, `ENTRYPOINT ["docky"]`. No `RUN` here, so no emulation is needed for arm64.

Runs as root: it needs the socket and must keep file owners.

**Release** (`.github/workflows/release.yml`): on a `v*` tag. Permissions `contents: write` (for the release), `packages: write`. Steps: `actions/checkout@v7`, web build, Go and frontend tests, `docker/setup-buildx-action@v4`, `docker/login-action@v4` to `ghcr.io` with `GITHUB_TOKEN`, `docker/metadata-action@v6` (tags `1.2.3`, `1.2`, `latest`), `docker/build-push-action@v7` with `platforms: linux/amd64,linux/arm64` and GitHub cache, and `softprops/action-gh-release@v3` with generated notes. The package on ghcr.io has to be public, or nobody can pull it.

## 19. Build order

A phase is finished when the tester has run its checks. "Refused" below always means by the server, tested with `curl`, not only hidden in the UI.

**Phase 1: skeleton, login, list.** `store`, `auth`, `engine` (list, events), `stacks`, `state`, live socket, first page, home screen, Dockerfile.
- Setup works once; before it every API call gives 403; a second setup is refused.
- Sixth wrong password gives 429. A new tab asks for the password, a reload does not. A POST and a WebSocket with a foreign `Origin` are refused.
- Login off and on works; with it off a foreign `Host` is refused. `reset-login` works.
- Samples appear with the right status: running, partial, stopped, inactive, broken file, each of the four names, two files in one folder, `name:` set, folder with capitals.
- Starting, stopping and removing with the docker CLI shows up without a reload. Restarting the Docker service recovers.
- Targets for image, start, idle, first page and paint.

**Phase 2: actions and metrics.** Container actions, `jobs`, `metrics`, row buttons and menus, report.
- Deploy three stacks with the second broken: 1 and 3 run, the report shows the log of 2.
- One service of a stack: the container IDs of unrelated services do not change.
- Close the browser during a pull: the job finishes and a new page shows it. Cancel works. Two jobs on one stack run one after the other; stopping another stack works during a pull.
- CPU and memory within a few percent of `docker stats` under steady load. Network matches a download of known size. Host network shows a dash. No stats requests when the tab is hidden.
- Docky and its stack refuse stop, restart, delete, `down`, `deploy`.
- Every row of the failure table in section 10, made on purpose with a small image: right `reason`, original message still there. An unknown message gives `reason: null`. A port clash is announced before the start, and a stopped container causes no warning.

- Undo an update from a local test registry with two versions of one tag: the old image runs again. Not offered after the old image is deleted; clean-up does not tick it.

**Phase 3: logs and shell.**
- TTY and non-TTY, stdout and stderr, colours, JSON, long lines, 1,000 lines a second, HTML in a log line shown as text. Scrolling back loads older lines without gaps or repeats. Reconnect after a container restart.
- Levels: a sample file with at least 60 real lines from 15 apps, including Java, Python, Node and Go crashes, access logs and traps (`0 errors found`, `error.log`, `error=null`). Every line gets the expected level; Errors shows whole crash details.
- Shell: bash and sh images, no-shell image gives a message, resize, `vim` and `top` draw correctly, Ctrl-C, pasting.

**Phase 4: editor and files.**
- All rows of the table in section 8. Autocomplete and inline errors. An invalid file cannot be saved with `curl` either.
- Escape attempts refused: `../`, absolute path, symlink to `/etc`, link swapped during a write.
- Owner, mode, CRLF and links survive a save. A change on disk gives the 409 dialog. Over 1 MB and binary are refused.
- New stack, delete folder (refused while containers exist).
- History: 12 saves keep 10 versions; a change made outside Docky is kept by the next save; putting back works and can itself be undone.

**Phase 5: converter.**
- At least 40 commands from real project READMEs (multi-line, quotes, `$` signs, Windows style): every result passes `docker compose config`, and every dropped flag has a warning. For 10 of them compare `docker inspect` of the original and the converted container.

**Phase 6: disk.**
- Figures match `docker system df`. Free space matches `df` on the host. Only ticked items are deleted. An image that comes into use after listing is not deleted.

**Phase 7: hosts.**
- Second socket, TCP, TCP with TLS, wrong certificate, dead address, host lost and back, same daemon added twice refused. A dead host does not slow the page.

**Phase 8: release.** All targets again, arm64 build, README followed word for word on a clean host, then the tag when the user says so.
