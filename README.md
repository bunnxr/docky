# Docky

A small web app to manage Docker containers and compose files. It runs as one container and keeps your compose files as normal files in a normal folder.

It can start, stop, restart, delete and add containers, show logs, open a shell, edit compose and config files, turn a `docker run` command into a compose file, and show CPU, RAM, network, ports and disk use.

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

Then:

```bash
docker compose up -d
```

Open `http://docky.local`, or `http://your-server:5005` with your server's address, and choose a username and password. Do this straight away: the first person to open the page creates the account.

## Your docker folder

Docky lists every folder in `/docker` that has a compose file, running or not:

```
/docker/
  immich/
    compose.yml
    .env
  jellyfin/
    compose.yml
    config/
```

`compose.yml`, `compose.yaml`, `docker-compose.yml` and `docker-compose.yaml` all work.

If your folder is somewhere else, put a file named `.env` next to Docky's `compose.yml`:

```
DOCKY_DIR=/root/docker
```

The folder has the same path inside Docky as on the server. Keep it that way, or relative paths such as `./config` in your compose files will point to the wrong place.

## Settings

| What | Where |
|---|---|
| Docker folder | `DOCKY_DIR`, default `/docker` |
| Ports | `DOCKY_ADDR`, default `:80,:5005`. A port that is in use is skipped |
| Name on your network | `DOCKY_NAME`, default `docky`, which gives `docky.local`. Leave it empty to turn it off |
| Password, login on or off | Settings page |
| Other Docker hosts | Hosts page |

Forgot the password? This removes the login so you can make a new one. Everything else stays.

```bash
docker exec docky docky reset-login
docker restart docky
```

Images from a private registry: log in on the server with `docker login`, then add this line under `volumes`:

```yaml
      - /root/.docker/config.json:/root/.docker/config.json:ro
```

## Update

```bash
docker compose pull
docker compose up -d
```

Docky does not stop, delete or update itself from its own page.

## Other hosts

On the Hosts page you can add more Docker hosts:

- **Socket**: a Docker socket file on the same server. Mount it into Docky first.
- **TCP**: `tcp://address:2375`, or port 2376 with TLS certificates. Docker's guide: https://docs.docker.com/engine/security/protect-access/

Other hosts have containers, logs, shell, metrics, images and disk use. Compose files can only be edited on the server Docky runs on.

## Security

- Docky uses the Docker socket, so anyone who gets into Docky controls the whole server. Use a good password, and think twice before turning login off.
- Docky speaks plain HTTP. Do not open its port to the internet. From outside, use a VPN or a reverse proxy with HTTPS that passes on the original `Host` header and WebSockets.
- A Docker TCP port without TLS has no password at all. Use it only on a private network you trust.

## Good to know

- **Undo an update:** possible until you delete the old image. Clean up leaves it alone unless you tick it. Your data is not put back, so an app that changed its database may not start with the old version.
- **Undo a compose file:** Docky keeps the last 10 versions of each one, under History in the editor.
- `docky.local` works on your home network only. Over a VPN such as Tailscale, or if a device does not find it, use the server's address.
- `http://docky.local` needs port 80 on the server. Containers that use port 80 only inside, such as `8080:80`, are no problem. If a container publishes port 80 itself (`80:80`, usually a reverse proxy), Docky leaves the port to it. Then let that proxy send `docky.local` to port 5005, or open `http://docky.local:5005`. With a proxy that does not run in Docker, put `DOCKY_ADDR=:5005` in the `.env` file.
- Docky uses the server's own network (`network_mode: host`), because `docky.local` does not work without it.
- Services with `build:` cannot be built by Docky. Build them on the server first; after that Docky can start and stop them.
- Deleting a container never deletes its folder or volumes.
- A container on the host network has no network figures, because Docker does not count them.

## Build from source

You need only Docker. The `compose.yml` in this repository builds the image itself:

```bash
git clone https://github.com/bunnxr/docky.git
cd docky
docker compose up -d --build
```

How it works inside is in [ARCHITECTURE.md](ARCHITECTURE.md).

## Licence

[MIT](LICENSE)
