# Triply Links (Kutt for the affiliate programme)

This repository is Triply's fork of [thedevs-network/kutt](https://github.com/thedevs-network/kutt) (MIT).
**Upstream code is unmodified.** Everything Triply-specific lives in this `triply/` folder, so upstream
releases merge cleanly. The GHCR image workflow ships as `triply/github-workflows/triply-image.yml`; copy it to
`.github/workflows/` from a checkout whose GitHub token has the `workflow` scope (or add it through the GitHub UI).

Design of record: backend `dev-docs/tr-1046-affiliate-module-design-v4.1.md` section 2b (decisions K1 to K9),
ticket TR-1229 (BE-INFRA). Topology A: a partner shares `https://<short host>/X7KD9Q` (this Kutt) which
302s to the backend's attribution redirect `https://<api host>/r/X7KD9Q`, which records the click and 302s
to the booking site. Kutt is never the only hop: it drops query strings and only keeps hourly counters.

## Branches

- `main` tracks upstream `main`. Never commit here; sync with `git fetch upstream && git merge upstream/main`.
- `triply-dev` = upstream tag `v3.2.6` + this folder. Deploy from this branch (or from the image it builds).

Upgrade: `git fetch upstream --tags && git checkout triply-dev && git merge vX.Y.Z`, resolve nothing outside
`triply/`, run `triply/smoke.sh` against a staging instance, then tag `triply-vX.Y.Z-N`.

## Configuration (all environments)

| Variable | Value | Why |
|---|---|---|
| `SITE_NAME` | `Triply Links` | Shown in the admin UI |
| `DEFAULT_DOMAIN` | `go.triply.co` (uat: `go-uat.triply.co`) | Host the short links are minted on; confirm with Bady before DNS |
| `DISALLOW_REGISTRATION` | `true` | One service user, created by the bootstrap script |
| `DISALLOW_ANONYMOUS_LINKS` | `true` | Only the backend (API key) creates links |
| `TRUST_PROXY` | `true` | Behind the reverse proxy / TLS terminator |
| `ENABLE_RATE_LIMIT` | `true` | Public redirect surface |
| `LINK_LENGTH` | `6` | Matches the backend's link codes |
| `LINK_CUSTOM_ALPHABET` | `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` | The house alphabet (no I O 0 1), so generated deep-link addresses look like our codes |
| `JWT_SECRET` | random 64+ chars | `openssl rand -hex 48` |
| `MAIL_ENABLED` | `false` | No signup / reset mail flows |
| `REDIS_ENABLED` | `true` with the compose file | Visit queue and caches |
| `DB_CLIENT` / `DB_FILENAME` | `better-sqlite3` / `/var/lib/kutt/data.sqlite` | Smallest footprint; one file to back up |

Copy `triply/.env.triply.example` to `triply/.env.triply` on the host and fill in the blanks. The file is
git-ignored by pattern `.env*` upstream; never commit it.

## Hosting (decision recorded in TR-1229)

Option A (recommended, smallest footprint): the backend GCE VM, `docker compose -f triply/docker-compose.triply.yml up -d`,
behind the existing reverse proxy, TLS at the proxy. Option B: a small separate VM or container with the
`docker-compose.postgres.yml` preset, isolating the public redirect from the API host. Record the choice
and why on the ticket.

## Provisioning runbook (human steps)

1. DNS: `A`/`CNAME` for the short host to the proxy. TLS certificate at the proxy. Verify `https://<short host>/` serves Kutt.
2. On the host: clone this repo at `triply-dev` (or pull `ghcr.io/tripitaca-inc/triply-links:triply-dev`),
   create `triply/.env.triply`, then `docker compose -f triply/docker-compose.triply.yml up -d`.
   The container runs migrations on start (`npm run migrate && npm start`).
3. Bootstrap the service user and API key (works only while the instance has no users):
   `triply/bootstrap-admin.sh https://<short host> links-bot@triply.co '<strong password>'`.
   It prints the API key once. Store it in Infisical as `KUTT_API_KEY` together with
   `KUTT_API_URL=https://<short host>` (the backend appends `/api/v2`) for **uat** and **prod** separately
   (separate instances or separate users per environment). Backend also needs `AFFILIATE_SHORTENER=kutt`
   and `AFFILIATE_REDIRECT_BASE_URL=https://<api host>`.
4. Smoke test: `triply/smoke.sh https://<short host> <api key> https://<api host>/r/TEST01`
   (creates `TEST01`, expects a 302 to the target, deletes it).
5. Backups: `triply/backup-sqlite.sh` nightly from cron on the host; it snapshots the SQLite file with
   `.backup` (consistent while running) and copies it to the backup bucket. Rehearse one restore.
6. Uptime check: `GET https://<short host>/<a known test code>` expecting **302**, and
   `GET https://<short host>/api/v2/health` expecting 200, alerting to the usual channel.
   A Kutt outage is partner-facing; the admin UI shows `directLink` (our `/r/` URL) as the fallback partners can use.
7. Runbook page on TR-1229: host, image tag, backup location, restore steps.

## Known Kutt behaviours (verified against v3.2.6)

| Behaviour | Consequence |
|---|---|
| Query string on the short URL is dropped on redirect | Deep links are separate Kutt links (backend BE-B); never publish `go.triply.co/CODE?d=...` |
| Unknown address renders a 404 page | Accepted on Kutt's namespace; the backend's `/r/` never 404s |
| Lookups are case-sensitive | Partners copy links, they do not retype them |
| Visits are hourly aggregates, bots filtered | Kutt `visit_count` never matches the backend's clicks and is not shown in the product |
| Targets must have a public TLD; localhost / private IPs are refused | Local testing uses a tunnel host or `api.localtest.me` |
| Duplicate `customurl` is HTTP 500 "Custom URL is already in use." | The backend adopts the existing link on conflict |
| Node 22 only (Node 24 crashes with better-sqlite3) | The image is `node:22-alpine` |

## Local development

Node 22 (`fnm use 22`), `npm ci`, copy `.example.env` to `.env` with the values above and
`DEFAULT_DOMAIN=localhost:3300`, `PORT=3300`, `TRUST_PROXY=false`, then `npm run migrate && npm start`.
Create the admin at `http://localhost:3300/create-admin`, generate the API key under Settings, and point the
backend at it with `KUTT_API_URL=http://localhost:3300`.
