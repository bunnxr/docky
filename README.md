# Docky

A small, fast web app to manage Docker containers and compose files.

![The list of containers](docs/home.webp)

![Logs](docs/logs.webp)

- Start, stop, restart, delete and update containers, with every step shown
- Live CPU, RAM, network and ports
- Live logs, sorted into errors, warnings and info
- A shell in any container
- Edit compose and config files, with errors marked while you type
- Paste, drop, drag and rename files in a stack's folder, with undo
- Turn a `docker run` command into a compose file
- See everything Docker keeps on your disk, and clean it up
- Look after other machines with a small agent, or over a Docker port
- Works on a phone

It is one container of about 20 MB to download. Your compose files stay normal files in a normal folder.

## Run it

Save this as `compose.yml` in an empty folder, and change `/path/to/your/stacks` to the folder where your compose files are, or should be:

```yaml
services:
  docky:
    image: ghcr.io/bunnxr/docky:latest
    container_name: docky
    restart: unless-stopped
    network_mode: host
    environment:
      DOCKY_PORT: 5006
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock
      - ./data:/data
      - /path/to/your/stacks:/docker
```

```bash
docker compose up -d
```

Open `http://your-server:5006` and choose a password. Do it straight away: the first person to open the page sets it.

Docky lists every folder in there that has a compose file:

```
/path/to/your/stacks/
  jellyfin/
    compose.yml
  immich/
    compose.yml
    .env
```

## Settings

| In the compose file | What it does |
|---|---|
| `DOCKY_PORT` | The port Docky opens on. Default `5006` |
| `/path/to/your/stacks` | The folder with your compose files |
| `./data` | Where Docky keeps its own data |

After a change, run `docker compose up -d` again.

The password, or no login at all, is set on the Settings page. Forgot it? This removes the login and keeps everything else:

```bash
docker exec docky docky reset-login && docker restart docky
```

Images from a private registry: run `docker login` on the server, then add `- /root/.docker/config.json:/root/.docker/config.json:ro` under `volumes`.

To update Docky: `docker compose pull && docker compose up -d`.

## Other machines

Open Hosts, choose Add host and give it a name. Docky shows a compose file for that machine: save it there, set the folder with its compose files, and run `docker compose up -d`. The machine then works like this one: compose files, updates, logs, shell, disk and inactive stacks.

The agent is the same image. It connects to your Docky over the local network or Tailscale, encrypted, and opens no port. If that other machine cannot reach your Docky, install Tailscale on both.

Update the agent together with Docky: `docker compose pull && docker compose up -d` in its folder.

## Good to know

- Do not open Docky's port to the internet. From outside, use a VPN, or a reverse proxy with HTTPS that passes on the `Host` header and WebSockets.
- Hold a container in the list for its menu. On a computer, hold the right mouse button.
- An update can be undone until you delete the old image. This does not put your data back.
- Hosts without an agent (`tcp://address:2375`, or 2376 with TLS) have no compose files and no updates. A Docker port without TLS has no password at all, so only use it on a network you trust.
- Services with `build:` have to be built on the server first.
- Deleting a container never deletes its folder or volumes. The bin of an inactive one does delete its folder, after a second click.

[License](LICENSE): all rights reserved.
