# DECISIONS.md

Why things are the way they are. Newest first within each group. **(user)** means the user asked for it or decided it; the rest are planning choices and can be changed with a good reason.

## Product

- **2026-12-31 (user): Fast, smooth and minimal above all.** Loading must feel instant.
- **2026-12-31 (user): Runs with docker compose alone.** The README has a compose file to copy and run.
- **2026-12-31 (user): Public GitHub repo.** The plan the user approved adds a ready-made image, published to GHCR.
- **2026-12-31 (user): Login is required from the start** and can be turned off later in Settings.
- **2026-12-31 (user): Metrics are only CPU, RAM, image size, live upload and download, and ports.**
- **2026-12-31 (user): Other hosts get logs, shell, metrics and images**, with the container list and actions. No compose editing there for now.
- **2026-12-31 (user): Folder layout is `/docker/[service]/compose.yml` plus data files.** Inactive stacks are listed too.
- **2026-12-31 (user): No backup or restore.** Lease clean-up was left out too, then asked for on 2027-01-01.
- **2026-12-31 (user): Look comes from the portfolio** (background, favicon), logs in the style of Dozzle.
- **2026-12-31 (user): dockbox is the reference.** Deploy follows it: choose, order, pull, force-recreate, skip failures, report at the end, show the real command.
- **2026-12-31: Start is `up -d`; "Pull and recreate" is the dockbox deploy.** A plain start should take a second and not replace running containers.
- **2026-12-31: Clean-up deletes only listed items,** not `prune`, which could take something that was not on the list.
- **2027-01-01 (user): Disk tracks everything Docker stores**, with leftovers of vanished containers as in dockbox, container logs and unused volumes. A helper container does what Docky cannot reach, so nobody has to change their compose file. Volumes hold data: never ticked, also not by "Everything".
- **2027-01-01 (user): "Made by @bunnxr" has to stay, and agents are told who owns Docky.** Checked when building and starting. Whoever changes the code can take the check out as well, so the license is what counts. The note for agents is open, in CLAUDE.md and AGENTS.md, not hidden.
- **2027-01-01 (user): The password is asked on every visit** unless login is off. It was remembered for 30 days in a cookie. The key now lives in the browser tab; a reload does not ask, because Docky also reloads itself after an update.
- **2027-01-01 (user): A double click marks nothing in the interface,** only in text worth copying.
- **2027-01-01 (user): Apply touches only what runs.** Services that were stopped on purpose must not come up because the compose file was edited.
- **2027-01-01 (user): An inactive stack's bin deletes its folder after a second click.** No dialog and no name to type.
- **2026-12-31: Docky refuses to stop, restart, deploy or delete itself.** It would die halfway through. It shows the command instead.

## Technology

- **2027-01-01: Our own small Docker client instead of the official module.** Docky needs about 30 calls; this keeps the program small and the log and stats readers simple.
- **2026-12-31: Go backend on the Docker API.** One small program with little memory use.
- **2026-12-31: Official Compose binary for stack actions.** The same behaviour as the command line. Called directly, so the docker CLI (38 MB) is not needed.
- **2026-12-31: No buildx in the image.** Compose 5 needs it only for `build:`, and it is bigger than everything else together. Open question for the user in PROGRESS.md.
- **2027-01-01: No frontend framework, esbuild only.** The mock-up the user approved was plain JavaScript and already smooth, so it became the app. CodeMirror 6 and xterm.js load only when opened.
- **2027-01-01: Only the server checks compose files**, 0.5 s after typing. A schema checker in the browser would have been 46 KB more and could disagree with Compose.
- **2027-01-01: The image is built by a release tag** and the README uses it (user). History and commits carry the GitHub name and its no-reply address, not a real name or mail address (user).
- **2026-12-31: Plain JavaScript, no TypeScript.** Like the user's portfolio, and one build tool less. Shapes are written down in ARCHITECTURE.md.
- **2026-12-31: State in memory and inside the first page.** No loading screen and no waiting for Docker.
- **2026-12-31: WebSocket for everything live, no SSE.** Browsers allow 6 HTTP/1.1 connections per site across all tabs; a few tabs with logs would block the app.
- **2026-12-31: Stats only while someone watches, disk usage only on request.** Docker is slow at disk usage, and idle must cost nothing.
- **2026-12-31: One JSON file for app data.** A login, a few hosts and settings do not need a database.
- **2027-01-01 (user): Docky's data is `./data:/data`, and any folder of the server is mounted as `/docker`.** Before, the path had to be the same on both sides. Docky now makes the server's path work inside by itself, so relative paths in compose files stay right.
- **2027-01-01 (user): Host network, port 5006 as `DOCKY_PORT` in the compose file, no `docky.local`.** `ports: 5006:80` was tried in 0.1.2 and taken back: a click on a port has to copy the server's Tailscale address, and a container behind `ports:` cannot see it. `docky.local` worked, but was clean only with port 80 free, so the user dropped it.

- **2026-12-31 (user): Logs pause by themselves when you scroll up and go on at the end.** The Pause button is gone. No "new lines" button either, only a small arrow while scrolling towards the end.
- **2026-12-31 (user): Stop, Restart and Delete on a container's page are round soft icons** without outlines, like the bubble.
- **2026-12-31 (user): No browser right-click menu anywhere;** a row's bubble opens only by holding the right button, not by a click.
- **2026-12-31 (user): No three-dot button on the rows.** The menu is a bubble that works like holding Instagram's share button: hold, slide, let go. Same on a PC with the right mouse button.
- **2026-12-31 (user): Figures are grey, only ports are bright, and the columns sit close together.** Exact figures stay.
- **2026-12-31 (user): Clicking a port copies the address and port**, Tailscale address first, else the local one, without http.
- **2026-12-31 (user): Login is one password, no username,** at least 4 characters and no other rules. A still snow mountain in dither dots, drawn by code and not an image file, fills the right side of the login page. Its light takes seconds to work out, so that is done beforehand by `tools/peak.mjs`.
- **2027-01-01 (user): Own licence, all rights only for `bunnxr`.** Replaces MIT, which stays valid for copies of 0.1.0 to 0.1.3. GitHub cannot turn forking off for a public repository of a personal account.
- **2026-12-31 (user): Use the empty space on a PC.** Name and menu became a fixed column on the left, with the page beside it. Phones keep the stacked layout, which the user likes most there.
- **2026-12-31 (user): Left-aligned, fashion-shop look (H&M, Zara):** very large name, menu stacked below it, then the containers. Replaces the centred page with a top bar. The one-line header on a container's page is our choice, for room.
- **2026-12-31 (user): The list shows all figures in full**, with the image size. Fewer, greyer and rounded figures were tried and taken back.
- **2026-12-31 (user): Undo for compose files and for updates.** Compose files: the last 10 versions. Updates: as long as the user has not deleted the old untagged image; Docky keeps no extra copy. Neither is a backup of data.
- **2026-12-31 (user): Hosts show their total cores and RAM.**
- **2026-12-31 (user): Agents for other hosts are announced as coming soon** on the Hosts page. Not in the first version.

## Compose and files

- **2026-12-31: Follow Compose's file order** (`compose.yaml` first), not dockbox's (`compose.yml` first). Compose decides what runs, so the editor must open the same file. It matters only when a folder has both.
- **2026-12-31: Containers are matched by project name**, as Compose does. The folder path is only a warning, since other tools may see it under another path.
- **2026-12-31 (user): An editor for compose files only**, with colours. In the approved plan an invalid file cannot be saved.
- **2026-12-31: A missing `.env` or required variable is a warning.** Otherwise a compose file could not be saved before its `.env` exists.
- **2026-12-31: Saving replaces the file (temporary file, then rename).** Never a half-written file. The price: a container that mounts that single file sees the change only after a restart, and the UI says so.
- **2026-12-31: The converter is in the backend**, so its output is checked by Compose. An unknown flag stops it, because guessing could give a wrong result.
- **2026-12-31 (user): All machines in one list.** The home page shows every host's containers mixed together, with no difference between machines; pick one machine to see only that one. There is a machine picker where the search box was. Search and the All/Running/Stopped/Problems filter were removed: not needed.
- **2026-12-31 (user): No logo in the app**, only the title "Docky". The skull stays as the favicon.
- **2026-12-31 (user): No Start and Stop buttons at the top.** Every stack and container has its own in the list.
- **2026-12-31 (user): No border around the shell and the editor.** They look like the logs.
- **2026-12-31 (user): New opens on a blank compose file**, with "From docker run" second.
- **2026-12-31 (user): Update indicator beside the machine picker**, text only without a dot, checked once a day at 03:00 IST. Its menu updates all apps with one click, or only the ticked ones. Never by itself. Asks the registry for the digest, so nothing is downloaded.
- **2026-12-31 (user): No green dots.** Only yellow and red show, to the right of the name (2027-01-01: yellow only for a warning, not for partly running); inactive ones are greyer.
- **2026-12-31 (user): Start shows what is happening**: fetching the image, unpacking, creating, starting. In the row and in an output box under it, not on another page, so you keep your place.
- **2026-12-31 (user): Inactive apps in their own group, always collapsed**, each with the name of its machine. Stopped ones stay in the list. That is how the two are told apart.
- **2026-12-31 (user): No address preview on hover.** Browsers show it for every real link and a page cannot turn it off, so links have no `href`.
- **2026-12-31 (user): Home can list containers instead of stacks**, switched in Settings. Stacks stays the default.
- **2026-12-31 (user): Docky explains errors in plain words**: failed starts, crashes, port clashes before starting, and levels in logs with crash details kept together. Fixed rules, no AI: instant, and nothing leaves the server. What no rule knows is shown as Docker wrote it, never guessed.
- **2026-12-31 (user): "Made by @bunnxr" at the end of Settings**, linking to bunnxr.com, as plain text. The portfolio's ASCII lettering was tried in several versions and removed. The one personal detail that belongs in the repo.
- **2026-12-31 (user): The image name shows on a container's page.**
- **2026-12-31 (user): Good on a phone.** Same pages and features as on a computer, only arranged for touch. No separate mobile version.
- **2026-12-31 (user): Smooth and seamless, without losing speed.** Short movements on opacity and transform only, nothing waits for an animation, and nothing is redrawn that did not change.

## Safety

- **2026-12-31: Login kept simple but complete** (argon2id, sessions, rate limit, origin checks), because access to Docky is root on the host.
- **2026-12-31: With login off, the `Host` header is checked.** Without it any website the user visits could reach Docky through DNS rebinding.
- **2026-12-31: First visitor creates the account.** Simple; the README says to do it straight away. A setup code in the container log would be safer but is one step more.
