# Deploying

You need a server that runs all the time and has a disk that keeps its files. Vercel, Lambda and similar won't work: the app uses SQLite files, and an answer from the agent can take minutes.

| | Use it when |
|---|---|
| [Docker Compose](#docker-compose) | You have a server or VPS. Recommended |
| [Without Docker](#without-docker) | Docker isn't allowed, or you run other Node apps the same way |
| [Container host](#container-hosts) (Fly.io, Railway, Render, …) | You don't want to look after a server |

**Size.** The running app uses about 150 MB of memory when idle and more while it renders pages. Building the image or the app takes about 2 GB; on a smaller server, build it elsewhere. Disk: your page files, plus the database and text files made from them. As a guide, OCR text of a newspaper and yearbook spanning a century came to about 2 GB.

## The site folder

Everything that belongs to your site is in one folder. In Docker it is `/site`, which is `./site` on the server.

```
corpus.yaml     name, collections, who may use the site
.env            secrets, addresses, AI provider
Caddyfile       only for automatic HTTPS
documents/      your files, if you like; the app doesn't need them after the import
bundle/         made by `corpus import`; bundle/files holds the page images
data/           made by `corpus build`: corpus.db and tree/. Also app.db: accounts and conversations
```

## Docker Compose

On a server with Docker, with a domain pointing at it and ports 80 and 443 open:

```bash
git clone https://github.com/fadilf/corpus-search-app.git corpus-search && cd corpus-search
docker compose build

alias corpus='docker compose run --rm app corpus'
corpus init                                   # asks a few questions; writes site/corpus.yaml and site/.env
cp -r ~/my-documents site/documents           # folders and metadata: docs/folder-import.md
corpus import folder documents
corpus build
corpus user add you@example.org --admin       # prints your invite link
corpus doctor                                 # checks everything, including the AI provider

docker compose --profile https up -d
```

Open the link `user add` printed. More on accounts: [users.md](users.md). On AI providers: [providers.md](providers.md).

- **HTTPS.** The `https` profile runs [Caddy](https://caddyserver.com), which gets a certificate for the domain in `site/Caddyfile`. `init` writes that file if you give it an `https` address. If you change the address later, change it there and in `AUTH_URL` in `site/.env`.
- **Your own reverse proxy.** Run `docker compose up -d` instead. The app is then at `127.0.0.1:3000` on the server only (`PORT=8080 docker compose up -d` for another port; if you open the site at that port, `AUTH_URL` must have it too). The proxy must set `X-Forwarded-For`, which limits password guessing, and must not buffer responses, or answers appear all at once (`proxy_buffering off;` in nginx). Allow at least 10 minutes for a response (`proxy_read_timeout 600s;`).
- **Trying it on your own computer.** Answer `http://localhost:3000` to `init`'s question about the address and run `docker compose up`. If you have no documents at hand, use the sample:

  ```bash
  docker compose run --rm app sh -c 'cp /app/sample/corpus.yaml . && corpus init && corpus import folder /app/sample/files && corpus build'
  ```
- **Who owns the files.** The app runs as the user who owns the `site` folder, and writes nothing outside it. If root owns the folder, the app runs as root inside the container, so prefer a normal user.

## Without Docker

You need Node 22 or later. Nothing has to be compiled.

```bash
sudo useradd --system --create-home --home-dir /srv/archive archive
sudo git clone https://github.com/fadilf/corpus-search-app.git /opt/corpus-search && cd /opt/corpus-search
sudo npm ci && sudo npm run build

# The command, run as the site's user on the site's folder
sudo tee /usr/local/bin/corpus >/dev/null <<'EOF'
#!/bin/sh
exec sudo -u archive SITE_DIR=/srv/archive node /opt/corpus-search/.next/standalone/corpus.mjs "$@"
EOF
sudo chmod +x /usr/local/bin/corpus

corpus init                                   # then as above: import, build, user add, doctor
corpus import folder /path/to/documents       # user `archive` must be able to read them

sudo cp deploy/corpus-search.service /etc/systemd/system/
sudo systemctl enable --now corpus-search
```

The unit expects Node at `/usr/bin/node`; change it if `command -v node` says otherwise. `journalctl -u corpus-search` shows why it didn't start. The app listens on `127.0.0.1:3000`; put a reverse proxy in front as described above. The `Caddyfile` that `init` wrote works with `localhost:3000` in place of `app:3000`.

`.next/standalone` is complete in itself: you can build it on another machine with the same operating system and processor type, and copy only that folder.

## Container hosts

The same image runs on any host that offers a persistent volume:

- Mount **one volume at `/site`**, and run **one instance**. Two would each have their own accounts and conversations, or damage a shared file.
- Set the variables from `.env` in the host's settings instead of a file. Those win if both exist.
- Turn off scale-to-zero, or the host may stop the app in the middle of an answer.
- Health check: `GET /api/health`. The app listens on `PORT` (3000 unless the host sets it).
- Prepare the corpus on your computer, then copy `corpus.yaml`, `bundle/files` and `data/` to the volume with the host's own tools. Page files can go in a bucket instead (`PDF_SOURCE=s3://…`, see `.env.example`).
- Until the volume holds a corpus the app exits with a message, so either copy first using the host's shell or set the start command to `sleep infinity` while you do.

## Afterwards

**New or changed documents.** `corpus import folder documents`, `corpus build`, then restart (`docker compose restart app` or `systemctl restart corpus-search`). If the build finds errors, the old corpus stays. Until the restart, the running site mixes the old database with new text files, so don't wait long.

**Backups.** `data/app.db` holds accounts and conversations and can't be made again. While the app runs, recent changes may still be in `app.db-wal`, so stop it for the copy:

```bash
docker compose stop app && cp site/data/app.db* /your/backups/ && docker compose start app
```

Also keep `corpus.yaml`, `.env`, and your documents or the bundle. Everything else can be rebuilt.

**Updates.** Back up, then `git pull && docker compose build`, `corpus build` if the app says the database was made by another version, and `docker compose --profile https up -d` (without `--profile https` if you use your own proxy). Without Docker: `git pull && npm ci && npm run build`, then restart.

**When something is wrong.** `corpus doctor` checks the settings, corpus, page files, single sign-on and AI provider and says what to do. It asks each model a few short questions, which costs a fraction of a cent on most; `--offline` skips everything that uses the network. `docker compose logs app` shows errors while running.
