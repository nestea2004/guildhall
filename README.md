# Guildhall (alpha)

A community site for World of Warcraft: Forever players: Discourse-style forums with live replies, and Battle.net linking that shows your Forever characters' armory on your profile and next to your posts.

## What's in the alpha

- **Accounts:** register, sign in, sign out. The first account created becomes the admin.
- **Forums:** categories, topics, replies, paging, and live updates (new replies appear without refreshing).
- **Battle.net link:** sign in with Battle.net, import your Forever characters, pick a main, refresh or unlink.
- **Armory:** level, race, class, faction, guild, achievement points and equipped gear (quality colours, item level, enchants), cached in Postgres and refreshed in the background.

## Account security

- **Two-factor sign-in** with any authenticator app (TOTP), plus 10 one-time recovery codes. Codes can't be reused, and turning 2FA off or making new recovery codes needs your password and a current code.
- **Brute-force protection:** an account locks for 15 minutes after 5 wrong passwords or codes, an address after 20, and sign-in routes are rate-limited per address.
- **Passwords** need at least 10 characters, can't be common or contain your username or email, and are hashed with scrypt at a high cost setting. Alpha accounts are upgraded automatically at their next sign-in.
- **Password reset by email:** one-hour, single-use links; the request page never reveals whether an email has an account; a reset signs out every device.
- **Sessions:** only a SHA-256 of each session id is stored, so a database leak can't be used to sign in. Cookies are HttpOnly and SameSite, and use the `__Host-` prefix over HTTPS. Settings lists your signed-in devices so you can sign any of them out. Changing your password signs out your other devices.
- **Cross-site protection:** every request that changes something must carry a custom header and come from this site's address.
- **Encryption at rest:** 2FA secrets and Battle.net tokens are encrypted with AES-256-GCM using `APP_SECRET`.
- **Security headers:** a strict Content Security Policy, no framing, nosniff and a referrer policy; HTTPS mode adds HSTS through Caddy.
- **Activity log and alerts:** Settings shows recent sign-ins, failed attempts and security changes. Password, 2FA and recovery-code events also send an email alert.

Keep `.env` private and back up `APP_SECRET`: if it's lost or changed, everyone's 2FA has to be set up again and Battle.net has to be relinked.

Email: set `SMTP_URL` (for example `smtps://user:password@smtp.example.com:465`) and `MAIL_FROM`. Until then, emails are written to the API log so you can still pass on a reset link.

## Stack

| Part | Tech |
|---|---|
| Web (`apps/web`) | Next.js 15 (server-rendered pages), React 19 |
| API (`apps/api`) | Node.js, Fastify 5, TypeScript |
| Data | Postgres 16 (SQL migrations run on start) |
| Live updates | Socket.IO, with the Redis adapter so it scales across API instances |

The browser calls `/api/*` on the website's own address and Next.js forwards those calls to the API, so session cookies work without any CORS setup.

## Run it with Docker

```bash
cp .env.example .env     # BNET_MOCK=true by default: sample characters, no Battle.net account needed
                         # (on CachyOS, ./deploy/cachyos-setup.sh does all of this for you)
docker compose up --build
```

Open http://localhost:3000, create an account, go to **Settings → Link Battle.net**.

## Run it without Docker

Requires Node 22+ and a Postgres database (Redis is optional).

```bash
npm install
# terminal 1
cd apps/api && BNET_MOCK=true DATABASE_URL=postgres://user:pass@localhost:5432/guildhall npm run dev
# terminal 2
cd apps/web && npm run dev
```

## Connecting real Battle.net data

1. Create a client at https://develop.battle.net.
2. Add the redirect URL `http://localhost:3000/api/bnet/callback` (or your real domain's).
3. In `.env`, set `BNET_CLIENT_ID`, `BNET_CLIENT_SECRET`, `BNET_REGION` (`us`, `eu`, `kr` or `tw`) and `BNET_MOCK=false`.

How it works: the user signs in with the `wow.profile` scope, `/profile/user/wow` lists their characters, and each character's summary, equipment and media are fetched in the `profile-forever-{region}` namespace with the site's own client token.

Things to know about the Forever API:

- **Characters have no realm.** They're addressed as `{name}-{surname}`.
- **Data updates when the character logs out** of the game, not live.
- **The Forever namespace is undocumented** (it was found by community developers), so every call fails gracefully and keeps the cached data.
- **Item level** has been reported missing from some Forever profiles since the late-November maintenance, so nothing here depends on it.

## Running live on CachyOS

From the project folder, as your normal user:

```bash
chmod +x deploy/cachyos-setup.sh
./deploy/cachyos-setup.sh
```

It installs Docker, asks how people should reach the site, writes `.env` (with a random database password), opens the firewall if ufw or firewalld is on, builds everything and starts it. The containers restart by themselves after a reboot.

| Choice | Address | Notes |
|---|---|---|
| 1. This computer only | http://localhost:3000 | For trying it out |
| 2. Home network | http://your-lan-ip:3000 | Phones and other PCs at home |
| 3. Internet | https://your-domain | Caddy gets an HTTPS certificate automatically; only ports 80 and 443 are exposed |

For choice 3, point your domain's A record at your home's public IP and forward ports 80 and 443 on your router to this computer.

Day-to-day commands (add `-f docker-compose.public.yml` after `-f docker-compose.yml` in internet mode):

```bash
docker compose -f docker-compose.yml logs -f api web        # watch the logs
docker compose -f docker-compose.yml ps                     # what's running
./deploy/cachyos-setup.sh                                   # update after changing the code
docker compose -f docker-compose.yml exec db pg_dump -U guildhall guildhall > backup.sql   # back up the database
```

To change the setup (for example, to add real Battle.net keys), edit `.env` and run the setup script again, or delete `.env` and re-run it to answer the questions again.

### Behind a home connection

If your provider blocks ports 80/443, your IP changes, or you'd rather not open ports, use a Cloudflare Tunnel instead of choice 3:

1. Run the setup script with choice 1.
2. In `.env`, set `WEB_ORIGIN`, `REALTIME_PUBLIC_URL` and the start of `BNET_REDIRECT_URI` to `https://your-domain`, and `COOKIE_SECURE=true`. Then run the script again.
3. `sudo pacman -S cloudflared`, then `cloudflared tunnel login` and `cloudflared tunnel create guildhall`.
4. Route two paths in the tunnel's config (`~/.cloudflared/config.yml`):
   ```yaml
   tunnel: guildhall
   credentials-file: /home/YOU/.cloudflared/<tunnel-id>.json
   ingress:
     - hostname: your-domain
       path: ^/socket.io
       service: http://localhost:4000
     - hostname: your-domain
       service: http://localhost:3000
     - service: http_status:404
   ```
5. `cloudflared tunnel route dns guildhall your-domain`, then `sudo cloudflared service install` so it starts at boot.

## Scaling later

To scale, run more `api` and `web` containers behind a load balancer. Redis keeps live updates in sync between them.

## Not in the alpha yet

Markdown and images in posts, editing and deleting posts, moderation tools, notifications, search, the WordPress-style CMS and plugin system, email verification, changing your email, and passkeys.
