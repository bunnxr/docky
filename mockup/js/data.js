// Fake data for the mock-up. Nothing here talks to Docker.

const s = (name, image, size, o = {}) => ({
  name, image, size, state: 'running', since: '12 d', cpu: 0.4, ram: 90, down: 0, up: 0, ports: [], ...o,
});

const local = [
  { name: 'adguard', services: [s('adguard', 'adguard/adguardhome:latest', 74, { net: 'host', cpu: 1.1, ram: 118, since: '31 d' })] },
  { name: 'caddy', services: [s('caddy', 'caddy:2.10-alpine', 51, { cpu: 0.8, ram: 42, down: 212, up: 1840, ports: ['80:80', '443:443'], since: '31 d' })] },
  { name: 'docky', self: true, services: [s('docky', 'docky:latest', 88, { cpu: 0.2, ram: 24, down: 1, up: 6, ports: ['5005:5005'], since: '4 d' })] },
  { name: 'downloads', services: [
    s('gluetun', 'qmcgaw/gluetun:v3', 43, { cpu: 3.2, ram: 61, down: 8420, up: 1130, ports: ['8080:8080', '9696:9696'] }),
    s('prowlarr', 'lscr.io/linuxserver/prowlarr:latest', 181, { cpu: 0.3, ram: 164, down: 2, up: 1, net: 'service' }),
    s('qbittorrent', 'lscr.io/linuxserver/qbittorrent:latest', 198, { cpu: 11.6, ram: 612, net: 'service' }),
    s('sonarr', 'lscr.io/linuxserver/sonarr:latest', 204, { update: true, cpu: 0.6, ram: 231, down: 4, up: 2, ports: ['8989:8989'] }),
  ] },
  { name: 'forgejo', services: [
    s('server', 'codeberg.org/forgejo/forgejo:11', 172, { cpu: 0.7, ram: 143, down: 3, up: 9, ports: ['3000:3000', '2222:22'] }),
    s('db', 'postgres:16-alpine', 276, { cpu: 0.1, ram: 58, down: 1, up: 1 }),
  ] },
  { name: 'homeassistant', services: [s('homeassistant', 'ghcr.io/home-assistant/home-assistant:stable', 1840, { net: 'host', cpu: 2.4, ram: 498, since: '6 d' })] },
  { name: 'immich', services: [
    s('server', 'ghcr.io/immich-app/immich-server:release', 1490, { update: true, cpu: 18.3, ram: 734, down: 3260, up: 412, ports: ['2283:2283'], since: '2 d' }),
    s('machine-learning', 'ghcr.io/immich-app/immich-machine-learning:release', 1210, { update: true, cpu: 42.7, ram: 1380, down: 88, up: 14, since: '2 d' }),
    s('database', 'ghcr.io/immich-app/postgres:14-vectorchord', 604, { cpu: 4.9, ram: 322, down: 61, up: 204, since: '2 d' }),
    s('redis', 'valkey/valkey:8-bookworm', 119, { cpu: 0.3, ram: 12, down: 5, up: 7, since: '2 d' }),
  ] },
  { name: 'jellyfin', services: [s('jellyfin', 'jellyfin/jellyfin:10.10', 1120, { update: true, cpu: 7.8, ram: 541, down: 34, up: 6210, ports: ['8096:8096'], since: '9 d' })] },
  { name: 'linkding', services: [s('linkding', 'sissbruecker/linkding:latest', 0, { state: 'none', ports: ['9095:9090'] })] },
  { name: 'mealie', services: [s('mealie', 'ghcr.io/mealie-recipes/mealie:v2.8.0', 418, { state: 'stopped', since: '3 w', ports: ['9925:9000'] })] },
  { name: 'monitoring', services: [
    s('grafana', 'grafana/grafana:12.0', 722, { cpu: 0.5, ram: 127, down: 2, up: 3, ports: ['3300:3000'] }),
    s('prometheus', 'prom/prometheus:v3', 298, { cpu: 1.4, ram: 246, down: 19, up: 2, ports: ['9090:9090'] }),
    s('node-exporter', 'prom/node-exporter:v1.9', 26, { state: 'stopped', since: '5 h' }),
  ] },
  { name: 'nextcloud', services: [
    s('app', 'nextcloud:31-apache', 1310, { state: 'stopped', since: '6 w', ports: ['8081:80'] }),
    s('db', 'mariadb:11.4', 331, { state: 'stopped', since: '6 w' }),
    s('redis', 'redis:7-alpine', 41, { state: 'stopped', since: '6 w' }),
  ] },
  { name: 'paperless', failDeploy: true, services: [
    s('webserver', 'ghcr.io/paperless-ngx/paperless-ngx:2.99', 0, { state: 'none', ports: ['8010:8000'] }),
    s('db', 'postgres:17-alpine', 279, { state: 'none' }),
    s('broker', 'redis:7-alpine', 41, { state: 'none' }),
  ] },
  { name: 'speedtest', broken: { line: 9, msg: 'ports must be a list' }, services: [s('speedtest', 'lscr.io/linuxserver/speedtest-tracker:latest', 246, { state: 'none' })] },
  { name: 'uptime-kuma', services: [s('uptime-kuma', 'louislam/uptime-kuma:1', 446, { cpu: 0.9, ram: 102, down: 11, up: 5, ports: ['3001:3001'], since: '31 d' })] },
  { name: 'vaultwarden', services: [s('vaultwarden', 'vaultwarden/server:1.34.1', 243, { state: 'error', since: '', note: 'Exited (1), restarting', ports: ['8222:80'] })] },
];

const nas = [
  { name: 'minio', services: [s('minio', 'minio/minio:latest', 175, { update: true, cpu: 0.6, ram: 188, down: 41, up: 960, ports: ['9000:9000', '9001:9001'], since: '22 d' })] },
  { name: 'scrutiny', services: [
    s('web', 'ghcr.io/analogj/scrutiny:master-web', 131, { cpu: 0.2, ram: 36, down: 1, up: 1, ports: ['8082:8080'], since: '22 d' }),
    s('influxdb', 'influxdb:2.7', 389, { cpu: 0.4, ram: 121, down: 3, up: 2, since: '22 d' }),
    s('collector', 'ghcr.io/analogj/scrutiny:master-collector', 118, { state: 'stopped', since: '8 h' }),
  ] },
  { name: 'syncthing', services: [s('syncthing', 'syncthing/syncthing:1.29', 46, { net: 'host', cpu: 1.3, ram: 97, since: '22 d' })] },
  { name: 'watchtower', services: [s('watchtower', 'containrrr/watchtower:latest', 15, { cpu: 0, ram: 14, since: '22 d' })] },
];

export const hosts = [
  { id: 'local', name: 'This machine', addr: '/var/run/docker.sock', ip: '192.168.1.10', tailscale: /^\d+(\.\d+){3}$/.test(location.hostname) ? location.hostname : '100.64.0.10', kind: 'socket', version: '29.10.2', cpus: 8, ram: 32, online: true, local: true, stacks: local },
  { id: 'nas', name: 'nas', addr: '10.0.0.20:2376', ip: '10.0.0.20', kind: 'tcp', tls: true, version: '28.5.1', cpus: 4, ram: 16, online: true, stacks: nas },
  { id: 'vps', name: 'vps', addr: '10.8.0.4:2375', ip: '10.8.0.4', kind: 'tcp', tls: false, version: '', online: false, error: 'No answer after 5 s', stacks: [] },
];

export const DIR = '/docker';

export const unusedImages = [
  ['ghcr.io/immich-app/immich-server', 'v1.132.3', 1470, '5 weeks'],
  ['ghcr.io/home-assistant/home-assistant', '2026.10', 1820, '2 months'],
  ['jellyfin/jellyfin', '10.9', 1090, '7 months'],
  ['postgres', '15-alpine', 268, '4 months'],
  ['node', '22-bookworm', 1120, '3 months'],
  ['<none>', '<none>', 512, '6 weeks'],
  ['hello-world', 'latest', 0.02, '1 year'],
].map(([name, tag, size, age]) => ({ name, tag, size, age }));
export const disk = { total: 468, free: 201, volumes: { n: 14, size: 38.2 }, containers: { n: 19, size: 1.1 }, cache: { n: 63, size: 3400 } };

// ---- Files of each stack ----

const compose = {
  immich: `name: immich

services:
  server:
    image: ghcr.io/immich-app/immich-server:release
    restart: unless-stopped
    ports:
      - "2283:2283"
    volumes:
      - \${UPLOAD_LOCATION}:/data
      - /etc/localtime:/etc/localtime:ro
    env_file:
      - .env
    depends_on:
      - redis
      - database

  machine-learning:
    image: ghcr.io/immich-app/immich-machine-learning:release
    restart: unless-stopped
    volumes:
      - model-cache:/cache
    env_file:
      - .env

  redis:
    image: valkey/valkey:8-bookworm
    restart: unless-stopped
    healthcheck:
      test: redis-cli ping || exit 1

  # needs the vectorchord build, plain postgres will not start
  database:
    image: ghcr.io/immich-app/postgres:14-vectorchord
    restart: unless-stopped
    shm_size: 128mb
    environment:
      POSTGRES_PASSWORD: \${DB_PASSWORD}
      POSTGRES_USER: \${DB_USERNAME}
      POSTGRES_DB: \${DB_DATABASE_NAME}
    volumes:
      - ./postgres:/var/lib/postgresql/data

volumes:
  model-cache:
`,
  speedtest: `services:
  speedtest:
    image: lscr.io/linuxserver/speedtest-tracker:latest
    restart: unless-stopped
    environment:
      PUID: 1000
      PGID: 1000
      DB_CONNECTION: sqlite
    ports: "8765:80"
    volumes:
      - ./config:/config
`,
};

function makeCompose(stack) {
  let out = 'services:\n';
  for (const v of stack.services) {
    out += `  ${v.name}:\n    image: ${v.image}\n    restart: unless-stopped\n`;
    if (v.net === 'host') out += '    network_mode: host\n';
    if (v.net === 'service') out += '    network_mode: service:gluetun\n';
    if (v.ports.length) out += '    ports:\n' + v.ports.map((p) => `      - "${p}"\n`).join('');
    if (stack.self) out += '    volumes:\n      - /var/run/docker.sock:/var/run/docker.sock\n      - /docker:/docker\n';
    else out += `    volumes:\n      - ./${stack.services.length > 1 ? v.name : 'config'}:/config\n`;
    out += '\n';
  }
  return out.trimEnd() + '\n';
}

export function filesOf(stack) {
  if (stack.files) return stack.files;
  const files = { 'compose.yml': compose[stack.name] ?? makeCompose(stack) };
  if (stack.name === 'immich') {
    files['.env'] = '# where the photos live\nUPLOAD_LOCATION=./library\n\nIMMICH_VERSION=release\nTZ=Etc/UTC\n\nDB_USERNAME=postgres\nDB_PASSWORD=change-me\nDB_DATABASE_NAME=immich\n';
    files['config/immich.json'] = '{\n  "ffmpeg": {\n    "crf": 23,\n    "threads": 0,\n    "preset": "ultrafast",\n    "targetVideoCodec": "h264"\n  },\n  "job": {\n    "thumbnailGeneration": { "concurrency": 3 },\n    "faceDetection": { "concurrency": 2 }\n  },\n  "trash": {\n    "enabled": true,\n    "days": 30\n  }\n}\n';
    files['config/nginx.conf'] = '# only used behind nginx\nserver {\n    listen 80;\n    client_max_body_size 50000M;\n\n    location / {\n        proxy_pass http://server:2283;\n        proxy_http_version 1.1;\n    }\n}\n';
  } else {
    files['.env'] = 'TZ=Etc/UTC\nPUID=1000\nPGID=1000\n';
    files['config/settings.conf'] = '# settings\nlog_level = info\nbind = 0.0.0.0\n';
  }
  return (stack.files = files);
}

// ---- Logs ----

const pick = (a) => a[Math.floor(Math.random() * a.length)];
const n = (a, b) => a + Math.floor(Math.random() * (b - a));
const hex = (len) => Array.from({ length: len }, () => '0123456789abcdef'[n(0, 16)]).join('');

const sources = {
  immich: [
    () => ({ l: 'info', m: `[Nest] 7  - [Microservices:JobService] Generated thumbnail for asset ${hex(8)}` }),
    () => ({ l: 'info', m: `[Nest] 7  - [Microservices:MetadataService] Extracted EXIF from IMG_${n(1000, 9999)}.HEIC in ${n(20, 180)} ms` }),
    () => ({ l: 'info', j: { level: 'info', method: pick(['GET', 'GET', 'POST']), path: pick(['/api/assets/statistics', '/api/timeline/buckets', '/api/assets', '/api/server/ping']), status: pick([200, 200, 201, 304]), ms: n(2, 90), user: 'alex' } }),
    () => ({ l: 'info', j: { level: 'info', msg: 'job finished', job: { name: 'smart-search', queue: 'smartSearch', attempts: 1 }, asset: hex(12), ms: n(200, 900) } }),
    () => ({ l: 'debug', m: `[Nest] 7  - [Api:StorageCore] Moved upload/${hex(2)}/${hex(2)} to library/2026/12` }),
    () => ({ l: 'info', m: `[Nest] 7  - [Api:EventRepository] Websocket connect: ${hex(10)}` }),
    () => ({ l: 'warn', m: `[Nest] 7  - [Microservices:MediaService] Slow transcode: VID_${n(1000, 9999)}.MOV took ${n(20, 60)} s` }),
    () => ({ l: 'info', m: `[Nest] 7  - [Microservices:PersonService] Detected ${n(1, 5)} faces in asset ${hex(8)}` }),
  ],
  caddy: [
    () => ({ l: 'info', j: { level: 'info', logger: 'http.log.access', msg: 'handled request', request: { method: 'GET', host: pick(['photos.home.arpa', 'media.home.arpa', 'git.home.arpa']), uri: pick(['/', '/api/me', '/assets/app.js', '/web/index.html']) }, status: pick([200, 200, 200, 304]), duration: +(Math.random() / 20).toFixed(5) } }),
    () => ({ l: 'info', m: 'certificate obtained successfully  identifier=photos.home.arpa' }),
    () => ({ l: 'warn', j: { level: 'warn', msg: 'aborting with incomplete response', error: 'client disconnected', status: 200 } }),
  ],
  vaultwarden: [
    () => ({ l: 'info', m: 'Starting Vaultwarden 1.34.1' }),
    () => ({ l: 'info', m: 'Running migrations' }),
    () => ({ l: 'error', m: 'Error: unable to open database file: /data/db.sqlite3\n  at src/db/mod.rs:214\n  caused by: Permission denied (os error 13)' }),
    () => ({ l: 'error', m: 'Container exited with code 1' }),
    () => ({ l: 'warn', m: 'Restarting in 8 s (attempt 41)' }),
  ],
  jellyfin: [
    () => ({ l: 'info', m: `[INF] [${n(10, 60)}] Jellyfin.Api: Playback started: "Episode ${n(1, 12)}" by tv` }),
    () => ({ l: 'info', m: `[INF] [${n(10, 60)}] MediaBrowser.MediaEncoding: ffmpeg speed=${(2 + Math.random() * 4).toFixed(2)}x, qsv, 1080p` }),
    () => ({ l: 'debug', m: `[DBG] [${n(10, 60)}] Emby.Server: WS KeepAlive for ${hex(8)}` }),
    () => ({ l: 'warn', m: `[WRN] [${n(10, 60)}] Slow HTTP response to 10.0.0.${n(10, 60)}: ${n(500, 1900)} ms` }),
  ],
  db: [
    () => ({ l: 'info', m: `LOG:  checkpoint starting: time` }),
    () => ({ l: 'info', m: `LOG:  checkpoint complete: wrote ${n(10, 400)} buffers; write=${(Math.random() * 20).toFixed(3)} s` }),
    () => ({ l: 'info', m: `LOG:  automatic vacuum of table "app.public.assets": index scans: 1` }),
    () => ({ l: 'warn', m: `WARNING:  there is already a transaction in progress` }),
  ],
  any: [
    () => ({ l: 'info', m: `GET ${pick(['/', '/api/health', '/api/v1/items', '/static/app.css'])} 200 ${n(1, 60)}ms` }),
    () => ({ l: 'info', m: `Scheduled task finished in ${n(20, 900)} ms` }),
    () => ({ l: 'debug', m: `cache hit ratio ${(90 + Math.random() * 9).toFixed(1)}%` }),
    () => ({ l: 'info', j: { level: 'info', msg: 'sync complete', items: n(1, 90), ms: n(5, 400) } }),
    () => ({ l: 'warn', m: `Retrying upstream request (1/3)` }),
  ],
};
const burst = () => ({ l: 'error', m: `[Nest] 7  - [Microservices:JobService] Unable to run job handler (thumbnailGeneration)\nError: Input file is missing: /data/upload/${hex(2)}/${hex(8)}.jpg\n    at Sharp.toBuffer (/usr/src/app/node_modules/sharp/lib/output.js:163:17)\n    at MediaService.generateThumbnail (/usr/src/app/dist/services/media.service.js:214:9)` });

export function logSource(stack, svc) {
  const list = sources[stack.name === 'immich' && svc.name === 'server' ? 'immich'
    : /postgres|mariadb/.test(svc.image) ? 'db' : sources[stack.name] && stack.name !== 'immich' ? stack.name : 'any'];
  let i = 0;
  const bag = stack.name === 'immich' ? [0, 1, 2, 1, 5, 2, 3, 0, 4, 7, 2, 1, 6, 0, 2, 3, 'x', 1, 2, 7] : null;
  return () => {
    if (list === sources.vaultwarden) return list[i++ % list.length]();
    if (list === sources.immich) { const k = bag[i++ % bag.length]; return k === 'x' ? burst() : list[k](); }
    return Math.random() < 0.8 ? list[n(0, Math.max(1, list.length - 1))]() : pick(list)();
  };
}
