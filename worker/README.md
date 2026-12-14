# Shared builds Worker

The Shared Builds tab and the Build Lab's **Share build** button talk to this Cloudflare Worker. Builds are stored in Cloudflare D1. The static site stays on GitHub Pages; until it is configured, the button and tab say sharing is off.

## What protects it

- **Turnstile** (Cloudflare's CAPTCHA, usually invisible) on every share, verified server-side.
- **Daily limits:** 5 shares per IP and 300 site-wide (`DAILY_LIMIT_PER_IP`, `DAILY_LIMIT_TOTAL`). IPs are stored only as salted hashes and pruned after two days.
- **Strict validation** (`src/validate.js`): only Build Lab v2 codes are accepted. They are decoded, range-checked against the attribute budget, every item and skill ID is checked against `src/known-ids.json`, and the code is re-encoded, so only canonical data is stored. Exact duplicates are refused.
- **Text limits:** the build name (40 characters) and username (24) are optional. They allow letters and numbers in any script plus simple punctuation: no `<`, `/`, `:`, quotes, or invisible/bidi characters, so no markup or links. `BLOCKED_WORDS` adds a word filter. The site also renders all text with `textContent`/escaping, and the page's Content-Security-Policy blocks inline scripts.
- **Likes:** one per IP per build (stored as the same salted hash), toggled with `POST /builds/<id>/like`. They skip Turnstile so a like is one click, and are capped at 200 like/unlike clicks per IP a day (`DAILY_LIKE_LIMIT_PER_IP`). Someone with many IP addresses could still inflate a count; you can remove a build's likes with the Inspect commands below.
- **Only you delete:** visitors can only add builds. `DELETE` needs your `ADMIN_TOKEN`, is checked before the build is even looked up, and isn't allowed from web pages (CORS), only from the command line.
- **Other:** parameterised SQL only, 8 KB body cap, and writes accepted only from `ALLOWED_ORIGINS`.

## One-time setup

You need a free Cloudflare account (no payment method required). On the Free plan, going over the limits makes requests fail rather than creating a bill.

```sh
cd worker
npx wrangler login
npx wrangler d1 create fo2-shared-builds          # copy the database_id into wrangler.toml
npx wrangler d1 execute fo2-shared-builds --remote --file=schema.sql
```

Create a Turnstile widget in the Cloudflare dashboard (**Turnstile → Add widget**). Add the hostname `uiopfish.github.io`, choose **Managed** mode, and note the site key and secret key. Then set the secrets:

```sh
npx wrangler secret put TURNSTILE_SECRET   # the Turnstile secret key
npx wrangler secret put IP_HASH_SALT       # any long random string, e.g. `openssl rand -hex 32`
npx wrangler secret put ADMIN_TOKEN        # another long random string; keep it to remove builds (this repo's is in ~/.config/fo2-shared-builds/admin-token)
npx wrangler deploy                        # prints https://fo2-shared-builds.<you>.workers.dev
```

Finally, switch it on in `web/index.html`:

1. Set `<meta name="shared-builds-api" content="https://fo2-shared-builds.<you>.workers.dev">`.
2. Set `<meta name="turnstile-site-key" content="<site key>">`.
3. Add the same Worker origin to `connect-src` in the Content-Security-Policy meta tag, e.g. `connect-src 'self' https://fo2-shared-builds.<you>.workers.dev`.

## Day to day

- **After game data changes:** run `python3 scripts/build-worker-ids.py` from the repo root, then `npx wrangler deploy`. Otherwise builds using new items are refused.
- **Remove a build:** `curl -X DELETE -H "Authorization: Bearer $(cat ~/.config/fo2-shared-builds/admin-token)" https://<worker>/builds/<id>`. Find the ID with the Inspect query below, or from the card's `data-shared-build` attribute.
- **Migrations:** a database created before a feature existed needs its file from `migrations/` run once, before deploying the Worker that uses it: `npx wrangler d1 execute fo2-shared-builds --remote --file=migrations/0001_likes.sql` (likes).
- **Inspect:** `npx wrangler d1 execute fo2-shared-builds --remote --command "SELECT id, name, author, created_at FROM builds ORDER BY id DESC LIMIT 20"`.
- **Tests:** `node --test test/` (Node 22.5+; uses the built-in `node:sqlite` as a stand-in for D1).
- **Local testing:** add `http://127.0.0.1:4173` to `ALLOWED_ORIGINS`. Turnstile's test keys (site `1x00000000000000000000AA`, secret `1x0000000000000000000000000000000AA`) always pass.
