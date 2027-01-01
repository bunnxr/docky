# Docky

A small, fast web app to manage Docker containers and compose files.

![The list of containers](docs/home.webp)

![Logs](docs/logs.webp)

- Start, stop, restart, delete and update containers, with every step shown
- Live CPU, RAM, network and ports
- Live logs, sorted into errors, warnings and info
- A shell in any container
- Edit compose and config files, with errors marked while you type
- Turn a `docker run` command into a compose file
- See what uses your disk, and clean it up
- Add other Docker hosts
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

## Good to know

- Do not open Docky's port to the internet. From outside, use a VPN, or a reverse proxy with HTTPS that passes on the `Host` header and WebSockets.
- Hold a container in the list for its menu. On a computer, hold the right mouse button.
- An update can be undone until you delete the old image. This does not put your data back.
- Other hosts (`tcp://address:2375`, or 2376 with TLS) have everything except compose files. A Docker port without TLS has no password at all, so only use it on a network you trust.
- Services with `build:` have to be built on the server first.
- Deleting a container never deletes its folder or volumes.

## Build it yourself

```bash
git clone https://github.com/bunnxr/docky.git && cd docky
STACKS=/path/to/your/stacks docker compose up -d --build
```

How it works inside: [ARCHITECTURE.md](ARCHITECTURE.md). Licence: [MIT](LICENSE).
