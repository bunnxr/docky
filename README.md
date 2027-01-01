# Docky

A small, fast web app to manage Docker containers and compose files.

![The list of containers](docs/home.webp)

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

Save this as `compose.yml` in an empty folder:

```yaml
services:
  docky:
    image: ghcr.io/bunnxr/docky:latest
    container_name: docky
    restart: unless-stopped
    network_mode: host
    environment:
      DOCKY_DIR: ${DOCKY_DIR:-/docker}
      DOCKY_ADDR: ${DOCKY_ADDR:-:80,:5005}
      DOCKY_NAME: ${DOCKY_NAME-docky}
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock
      - ${DOCKY_DIR:-/docker}:${DOCKY_DIR:-/docker}
      - docky-data:/data

volumes:
  docky-data:
```

```bash
docker compose up -d
```

Open `http://docky.local`, or `http://your-server:5005`, and choose a password. Do it straight away: the first person to open the page sets it.

Docky lists every folder in `/docker` that has a compose file, such as `/docker/jellyfin/compose.yml`. Is your folder somewhere else? Put a file named `.env` next to Docky's `compose.yml`:

```
DOCKY_DIR=/root/docker
```

## Pictures

| Logs | Files |
|---|---|
| ![Logs](docs/logs.webp) | ![The editor](docs/editor.webp) |
| **Shell** | **From docker run** |
| ![Shell](docs/shell.webp) | ![docker run to compose](docs/new.webp) |

On a phone, hold a container for its menu. On a computer, hold the right mouse button.

<img src="docs/phone.webp" width="280" alt="The menu on a phone">

## Settings

| Setting | What it does |
|---|---|
| `DOCKY_DIR` | Your docker folder. Default `/docker` |
| `DOCKY_ADDR` | Ports. Default `:80,:5005`; one that is in use is skipped |
| `DOCKY_NAME` | Name on your network. Default `docky`, for `docky.local`. Empty turns it off |

The password, or no login at all, is set on the Settings page. Forgot it? This removes the login and keeps everything else:

```bash
docker exec docky docky reset-login && docker restart docky
```

Images from a private registry: run `docker login` on the server, then add `- /root/.docker/config.json:/root/.docker/config.json:ro` under `volumes`.

To update Docky: `docker compose pull && docker compose up -d`.

## Good to know

- **Anyone who gets into Docky controls the server**, because it uses the Docker socket. Do not open its port to the internet. From outside, use a VPN, or a reverse proxy with HTTPS that passes on the `Host` header and WebSockets.
- `docky.local` works on your home network only, not over a VPN. Use the server's address there.
- If one of your containers needs port 80, Docky leaves it alone and stays on port 5005.
- An update can be undone until you delete the old image. This does not put your data back.
- Other hosts (`tcp://address:2375`, or 2376 with TLS) have everything except compose files. A Docker port without TLS has no password at all, so only use it on a network you trust.
- Services with `build:` have to be built on the server first.
- Deleting a container never deletes its folder or volumes.

## Build it yourself

```bash
git clone https://github.com/bunnxr/docky.git && cd docky
docker compose up -d --build
```

How it works inside: [ARCHITECTURE.md](ARCHITECTURE.md). Licence: [MIT](LICENSE).
