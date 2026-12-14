# Deployment checklist

What each host needs before AdNest can run online. Both the API and the web app go on Render
(decided 2026-11-26). Nothing here has been tried on Render itself yet. The comments in `apps/api/.env.example` and
`apps/web/.env.example` say more about each value.

Two things are deployed:

- **The API** (`apps/api`): a Node 22 process on Render, which keeps it running all the
  time. `render.yaml` at the repository root describes the service and the `Dockerfile`
  beside it builds it; see "Render" below. Health check: `GET /api/v1/health`. Live at
  `https://adnest-api.onrender.com` on the always-on `0.5c-512mb` plan since 2026-11-29.
- **The web app** (`apps/web`): static files, as a free static site on Render, also described
  in `render.yaml`. Any address that is not a real file is answered with `index.html`. The
  build command in `render.yaml` was run in a clean copy on 2026-11-26 and produced the site.

Below, `https://app.example.com` stands for the web app's address and
`https://api.example.com` for the API's: `https://adnesthub.com` and
`https://api.adnesthub.com` once AdNest's own domain is set up (see "AdNest's own domain").

## API variables

Set these in the API host's settings. All of them are secrets or server settings; none belongs
in the web app.

| Variable                                                                                                 | Needed              | Value for production                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| -------------------------------------------------------------------------------------------------------- | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`                                                                                               | Yes                 | `production`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `PORT`                                                                                                   | Set                 | `10000`, already in `render.yaml`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `SUPABASE_URL`                                                                                           | Yes                 | Supabase dashboard, Project Settings, Data API, Project URL                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `SUPABASE_SERVICE_ROLE_KEY`                                                                              | Yes                 | Supabase dashboard, Project Settings, API Keys, the `service_role` key. Secret.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `CORS_ORIGIN`                                                                                            | Yes                 | `https://app.example.com`. No trailing slash. The first address in the list is also used for invitation links.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `API_PUBLIC_URL`                                                                                         | Yes                 | `https://api.example.com`. Google and Shopify send people back to this address.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `TRUST_PROXY`                                                                                            | Set                 | `1`, already in `render.yaml`. A first guess: see "After the first deploy".                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `CONNECTIONS_ENCRYPTION_KEY`                                                                             | Yes                 | **The same key your own machine uses**, because the hosted API reads the same database: a different key cannot read the connections already stored. Never change it afterwards. Secret.                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `GOOGLE_ADS_CLIENT_ID`, `..._SECRET`                                                                     | For Google Ads      | Google Cloud, Credentials, the OAuth client. Secret.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `SHOPIFY_CLIENT_ID`, `..._SECRET`                                                                        | For Shopify         | Shopify Dev Dashboard, the app's Settings. Secret.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `TIKTOK_APP_ID`, `TIKTOK_APP_SECRET`, `TIKTOK_AUTHORIZATION_URL`                                         | For TikTok          | TikTok API for Business portal, My Apps, the app, Basic Information: the App ID, the Secret (secret) and the "Advertiser authorization URL" copied as shown. All three, or TikTok cannot be connected.                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `META_APP_ID`, `META_APP_SECRET`, `META_LOGIN_CONFIG_ID`, `META_REDIRECT_URI`, `META_API_VERSION`        | For Meta            | The Meta app at developers.facebook.com: App ID and App Secret (secret) from App settings, Basic; the Facebook Login for Business configuration id (user access token; the one permission ads_read); the callback `https://api.example.com/api/integrations/meta/callback`, also added under Valid OAuth Redirect URIs. All four, or Meta cannot be connected. `META_API_VERSION` is optional (default v27.0).                                                                                                                                                                                                                   |
| `STRIPE_CLIENT_ID`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_REDIRECT_URI`, `STRIPE_APP_ID` | For Stripe          | Customers' own Stripe accounts, read only (not AdNest's billing). The Stripe App's OAuth client id, and the secret key of the Stripe account that owns the app, or a restricted key with Write on "Connect OAuth" (secret). Both, or Stripe cannot be connected. The key's mode (live or test) is the mode of the accounts that can connect. `STRIPE_WEBHOOK_SECRET` (secret) switches the webhook on; `STRIPE_REDIRECT_URI` may stay empty (the callback on `API_PUBLIC_URL`); `STRIPE_APP_ID` lets Disconnect uninstall the app. `STRIPE_AUTHORIZE_URL` is only for testing the app, and `STRIPE_PUBLISHABLE_KEY` is not used. |
| `RESEND_API_KEY`, `EMAIL_FROM`                                                                           | For approval emails | Both or neither. A Resend API key that can send (secret), and the sender on a domain verified in Resend, e.g. `AdNest <notifications@your-domain.com>`. Links in the email use the first address in `CORS_ORIGIN`. Without them no approval emails are sent.                                                                                                                                                                                                                                                                                                                                                                     |
| `ZAPIER_OAUTH_CLIENT_ID`, `..._CLIENT_SECRET`, `..._REDIRECT_URIS`                                       | For Zapier          | All three or none. Zapier connects with OAuth and AdNest is the authorization server: the id and secret are values you make up (secret: at least 32 random characters) and type into Zapier's developer platform, Authentication, OAuth v2. The redirect addresses are the ones Zapier shows there, comma-separated, each https and matched exactly. Without them nobody can connect Zapier. `ZAPIER_RATE_LIMIT_PER_MINUTE` is optional (120 per connection).                                                                                                                                                                    |
| `WEBHOOK_PUBLIC_URL`                                                                                     | No                  | Leave empty in production: webhooks then go to the https `API_PUBLIC_URL`. For a tunnel during development only.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `AI_PRICES`                                                                                              | No                  | Internal AI cost estimate (admin Billing page only): `<model>=<input>:<output>` in US dollars per million tokens, comma separated, e.g. `openai/gpt-oss-120b=0.10:0.50`. From the provider's current price list. Empty: costs show "Unknown".                                                                                                                                                                                                                                                                                                                                                                                    |
| `AI_CONTEXT_RECORDING`                                                                                   | No                  | `true` saves each AI call's prompt and raw answer (admin-only, 13 months). Leave `false` until the Privacy page and terms say AdNest keeps them. Needs migration `20261224000001_ai_contexts.sql`.                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `DAYTONA_API_KEY`, `DAYTONA_TARGET`, `SANDBOX_MAX_MINUTES`                                               | No                  | Sandboxes for running generated code (only an admin test route uses them today). The key from the Daytona Dashboard, Keys. Secret. `DAYTONA_TARGET` empty: the Daytona organization's default region. `SANDBOX_MAX_MINUTES` empty: 15.                                                                                                                                                                                                                                                                                                                                                                                           |
| `OPENROUTER_API_KEY`                                                                                     | For the AI          | openrouter.ai, Keys. Secret. `OPENROUTER_MODEL` is optional (default `openai/gpt-oss-120b`); `OPENROUTER_MODEL_ROUTINE` / `_COMPLEX` / `_REVIEWER` are optional (default `OPENROUTER_MODEL`).                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `AI_PROVIDER`                                                                                            | No                  | Leave empty: OpenRouter is used when its key is set.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `AI_EMBEDDING_MODEL`                                                                                     | No                  | Knowledge search by meaning, e.g. `openai/text-embedding-3-small` with OpenRouter. Needs migration `20270108000001`. Empty: words only.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `LOG_LEVEL`                                                                                              | No                  | Leave empty (`info`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `SHOPIFY_SYNC_INTERVAL_MINUTES`                                                                          | No                  | Leave empty (every 6 hours). Run by the background worker; see below.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `STRIPE_SYNC_INTERVAL_MINUTES`                                                                           | No                  | Leave empty (every 6 hours). Run by the background worker; see below.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `OLLAMA_*`, `ANTHROPIC_*`, `OPENAI_*`                                                                    | No                  | Leave empty unless you choose that provider instead of OpenRouter.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `SEED_ADMIN_PASSWORD`, `SEED_ADMIN_EMAIL`                                                                | No                  | Not read by the running API. Only `pnpm db:seed`, run from your own machine, uses them.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

## Render (the API and the web app)

Facts below were read on render.com/docs on 2026-11-26.

1. Push the repository to GitHub. Render builds from there, not from your machine.
2. In Render: New, Blueprint, choose the repository. Render reads `render.yaml` and creates
   two services: `adnest-api` and `adnest-web`.
3. Before creating, check two lines in `render.yaml`:
   - `region`: it cannot be changed later. Choose the one nearest your Supabase project.
   - `plan`: `0.5c-512mb` never sleeps and cost $7 a month when checked. `free` costs
     nothing but stops the API after 15 idle minutes; the next visitor then waits about a
     minute, and the automatic syncs (the background worker, run inside the API on Render:
     `RUN_WORKER_IN_API=true`) do not run while it sleeps.
4. Render asks for each value marked `sync: false`. Use the tables above and below. Two of
   them are each other's addresses, which Render forms from the service names:
   `https://adnest-api.onrender.com` (for `API_PUBLIC_URL` and `VITE_API_URL`) and
   `https://adnest-web.onrender.com` (for `CORS_ORIGIN`). If a name is taken Render adds
   letters to it; then correct the values under each service's Environment tab. The API
   restarts by itself; the web app must be deployed again, because its values are read
   when it is built.
5. Render builds the image and starts it. A deploy only goes live once
   `/api/v1/health` answers; if it does not within 15 minutes the deploy is cancelled and the
   logs say why (a missing variable is named on the first lines).

After that, every push to the branch deploys again (`autoDeployTrigger` in `render.yaml`).

While your own machine (`pnpm dev:worker`) and Render both run the worker against the same
Supabase project, they share one job queue: each job still runs once, on whichever takes it
first. That is harmless but is one more reason for a separate development project before real
customers arrive.

Not found in Render's docs, so the first deploy is the test: a maximum length for one request
(AI requests take the longest); the number of proxies in front of a service; which pnpm
version a static site's build has (the build command asks for pnpm 12 by name); and whether
a static site is asked for its `sync: false` values the same way a service is.

## AdNest's own domain (adnesthub.com)

The owner owns `adnesthub.com` (2026-12-03). The web app moves to `https://adnesthub.com` and
the API to `https://api.adnesthub.com`; both are listed under `domains` in `render.yaml`.
TikTok's developer registration does not accept a hosting provider's address such as
`onrender.com`. From Render's custom-domains pages (read 2026-12-03): the `onrender.com`
addresses keep working, so nothing breaks while this is done; Render issues and renews the
certificates itself once DNS points at it; adding the root domain makes Render add
`www.adnesthub.com` and redirect it to the root; remove any `AAAA` records; a CAA record, if
there is one, must allow `letsencrypt.org` and `pki.goog`. The workspace's plan includes a
few custom domains (Hobby: 2) and charges $0.25 a month for each one beyond them. Whether
Render takes a custom domain on a free service was not stated (the static site is free, the
API is not).

In this order:

1. **DNS**, at the domain's registrar or DNS host:
   - `adnesthub.com`: an `ALIAS` / `ANAME` record (or a flattened `CNAME`) to
     `adnest-web.onrender.com`; if the DNS host has none of those, an `A` record to
     `216.24.57.1`.
   - `www.adnesthub.com`: `CNAME` to `adnest-web.onrender.com`.
   - `api.adnesthub.com`: `CNAME` to `adnest-api.onrender.com`.
   - Leave the domain's `MX` records alone: they carry `contact@adnesthub.com`.
   - **The domain's DNS is on Cloudflare** (seen 2026-12-03). Render's Cloudflare page
     (read 2026-12-03): use `CNAME` records for the root (`@`) and `www`, not `A`; set them to
     **DNS only** until Render shows the certificates as issued (Proxied is optional after);
     set Cloudflare's SSL/TLS encryption mode to **Full**; remove any `AAAA` records.
2. **Render**: push, let the Blueprint sync the `domains` (or add them under each service,
   Settings, Custom Domains), then press Verify on each until it shows a certificate.
3. **Render, `adnest-api`, Environment**: `CORS_ORIGIN=https://adnesthub.com` (put it first:
   invitation and approval-email links use the first one; add
   `,https://adnest-web.onrender.com` after it while people still use the old address) and
   `API_PUBLIC_URL=https://api.adnesthub.com`.
4. **Render, `adnest-web`, Environment**: `VITE_API_URL=https://api.adnesthub.com`, then
   deploy the site again (the value is read when it is built).
5. **The other hosts** (table "Settings outside the two hosts", with
   `https://adnesthub.com` for the app and `https://api.adnesthub.com` for the API): Supabase
   Site URL and Redirect URLs (keep the old one listed until nobody uses it); the Google OAuth
   client's redirect URI, and `adnesthub.com` under the OAuth consent screen's authorized
   domains, home page, privacy and terms links; Shopify's redirect URL, App URL and compliance
   webhooks; the TikTok developer app's redirect URL. Add the new address beside the old one
   where a host allows several, and remove the old one later.
6. **Check**: open `https://api.adnesthub.com/api/v1/health`, sign in at
   `https://adnesthub.com`, and connect Google Ads and Shopify again once to prove the new
   redirect addresses.
7. **Later, optional**: once nothing uses the old addresses, switch off the Render subdomains
   (Settings, Custom Domains, "Render Subdomain": every request to it then gets a 404), and
   move the Zapier integration's built-in addresses (`integrations/zapier`, which still name
   `onrender.com`) and push it again. Switch them off only after that Zapier push.

## Web app variables

Render asks for these when the Blueprint is created: they are read when the site is built, and they
end up in the browser, so all of them are public.

| Variable                 | Needed | Value for production                                                                   |
| ------------------------ | ------ | -------------------------------------------------------------------------------------- |
| `VITE_SUPABASE_URL`      | Yes    | The same Project URL as the API's `SUPABASE_URL`                                       |
| `VITE_SUPABASE_ANON_KEY` | Yes    | Supabase dashboard, Project Settings, API Keys, the anon / publishable key             |
| `VITE_API_URL`           | Yes    | `https://api.example.com`, without `/api/v1`                                           |
| `VITE_SUPPORT_EMAIL`     | No     | Overrides the published contact address (contact@adnesthub.com, set in `lib/site.ts`). |

The build fails on purpose if the service-role key is found in the web app's output.

## Settings outside the two hosts

| Where                                                            | What to set                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Supabase, Authentication, URL Configuration                      | Site URL `https://app.example.com`, and the same address under Redirect URLs (magic links and password resets use it)                                                                                                                                                                                                                                                                                                                                         |
| Supabase, Authentication, email (SMTP) settings                  | A real email sender. The built-in one sends only a few emails an hour.                                                                                                                                                                                                                                                                                                                                                                                        |
| Google Cloud, the OAuth client, Authorized redirect URIs         | `https://api.example.com/api/v1/connections/google-ads/callback`                                                                                                                                                                                                                                                                                                                                                                                              |
| Shopify Dev Dashboard, the app, redirect URLs                    | `https://api.example.com/api/v1/connections/shopify/callback`                                                                                                                                                                                                                                                                                                                                                                                                 |
| TikTok API for Business, the developer app, redirect URL         | `https://api.example.com/api/tiktok/callback` (the older `/api/v1/connections/tiktok/callback` still answers)                                                                                                                                                                                                                                                                                                                                                 |
| Meta app, Facebook Login for Business, Valid OAuth Redirect URIs | `https://api.example.com/api/integrations/meta/callback` (the same as `META_REDIRECT_URI`). Meta also asks, in App settings, Basic, for a privacy policy URL (`https://adnesthub.com/privacy`) and a Data Deletion Request URL: `https://api.example.com/api/meta/data-deletion` (it answers Meta with a status link to `/data-deletion?code=…` on the web app's first `CORS_ORIGIN`).                                                                        |
| Stripe, the app's manifest (`stripe-app.json`)                   | `"stripe_api_access_type": "oauth"`, `"distribution_type": "public"`, `allowed_redirect_uris` with `https://api.example.com/api/integrations/stripe/callback`, and only these permissions: `balance_read`, `balance_transaction_source_read`, `charge_read`, `customer_read`, `payment_intent_read`, `invoice_read`, `subscription_read`, `event_read`. A Stripe App is needed because Stripe refuses Connect OAuth with `read_only` access to new platforms. |
| Stripe, Webhooks, an endpoint for events on connected accounts   | `https://api.example.com/api/webhooks/stripe`, payload format Snapshot (not Thin), with the events `payment_intent.succeeded`, `payment_intent.payment_failed`, `charge.refunded`, `charge.updated`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted` and `account.application.deauthorized`. Its signing secret is `STRIPE_WEBHOOK_SECRET`.                                                                 |
| Shopify Dev Dashboard, the app, App URL                          | The web app's Connections page                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Shopify Dev Dashboard, the app, access scopes                    | `read_products,read_orders` (AdNest asks for them when a store connects)                                                                                                                                                                                                                                                                                                                                                                                      |
| Shopify Dev Dashboard, the app, protected customer data          | Request level 1 ("customer data excluding name, address, phone and email"): orders count as customer data. Development stores need no review; any other store needs Shopify's review first.                                                                                                                                                                                                                                                                   |
| Shopify Dev Dashboard, the app, compliance webhooks              | `https://api.example.com/api/v1/webhooks/shopify` for all three (customers/data_request, customers/redact, shop/redact). Required for Shopify's review. They cannot be set through the API. Order and uninstall webhooks are subscribed by AdNest itself on every store sync.                                                                                                                                                                                 |

## What the API host must be able to do

- **Stay running, or have a worker.** The automatic Google Ads, Shopify and Stripe syncs are run by the
  background worker: its own process (`node dist/worker.js`), or inside the API when
  `RUN_WORKER_IN_API=true`. Inside an API that a host stops between requests, it only runs
  while the API is awake; the "Sync" buttons always work. Any number of workers is safe: the
  database hands each job to one of them.
- **Run one copy.** The rate limit is counted in memory, per copy.
- **Allow slow requests.** An AI request waits for the model: about 30 seconds with the local
  model on 2026-11-27; a hosted model has not been timed.

## After the first deploy

- Open `https://api.example.com/api/v1/health`.
- Sign up, sign in, and open the landing page signed out.
- Check `TRUST_PROXY`. Render's docs do not say how many proxies are in front of a service,
  so `1` is a guess. Too low is the safe mistake: visitors who arrive through the same proxy
  share one limit, and nobody can fake an address. To find the real number, look at the
  `X-Forwarded-For` header of one request: it lists one address per proxy passed. If the
  logs show an `express-rate-limit` warning naming `trust proxy`, the setting was not applied.
- Open Connections on the hosted copy. Google Ads and Shopify should already show as
  connected (same database, same encryption key). Run a sync of each, then disconnect and
  connect one again to prove the new redirect addresses work.
