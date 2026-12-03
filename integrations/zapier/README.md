# AdNest for Zapier (private integration)

A private Zapier integration, built with the Zapier Platform CLI. It does two things:

- **Actions** send business events from other tools to AdNest: Record Lead, Record Sale,
  Record Conversion, Record Revenue, Record Expense, Record Booking, Record Customer and
  Update Inventory. Each one calls `POST /api/v1/zapier/events`.
- **Triggers** tell other tools what happened in AdNest: Campaign Created, Campaign Paused or
  Resumed, Campaign Budget Changed, Performance Alert and New Recommendation Waiting. Each one
  polls `GET /api/v1/zapier/triggers/<type>`.

It only reports. Nothing in Zapier can approve, apply or change a campaign: approvals stay in
AdNest, and Google Ads and Shopify stay AdNest's own connections.

People connect with **OAuth 2.0** : they sign in to AdNest and press Allow.
There is no API key to copy any more.

This folder is on purpose **not** part of the pnpm workspace. It has its own `package.json` and
is installed with `npm`.

Statements marked **(unverified)** were not confirmed in Zapier's documentation; check them
when you reach that step.

## What is in here

| File                              | What it does                                                     |
| --------------------------------- | ---------------------------------------------------------------- |
| `index.js`                        | The entry point Zapier loads (adds the two version strings)      |
| `app.js`                          | The integration itself: authentication, triggers, actions        |
| `authentication.js`               | OAuth 2.0: the consent address, getting and refreshing tokens,   |
|                                   | the connection test, the connection's label                      |
| `lib/request.js`                  | AdNest's address, the token header, error mapping, body cleaning |
| `creates/factory.js`, `index.js`  | One factory and the eight actions made with it                   |
| `triggers/factory.js`, `index.js` | One factory and the five triggers made with it                   |
| `test/*.test.js`                  | Tests with a fake `z` object (no Zapier package needed to run)   |

## How the connection works

1. Zapier sends the person's browser to AdNest's consent page,
   `https://adnest-web.onrender.com/oauth/authorize`, with `response_type=code`, `client_id`,
   `redirect_uri` and `state`. With PKCE switched on (`enablePkce: true`) Zapier also adds
   `code_challenge` and `code_challenge_method`. (That the method is `S256` is **unverified**;
   AdNest accepts only `S256`.)
2. The person signs in to AdNest and presses Allow. Only an organization **owner** can allow.
   AdNest sends the browser back to Zapier with a code.
3. Zapier calls `getAccessToken`: `POST /api/v1/oauth/token`, form-encoded, with the code, the
   redirect address, the PKCE verifier and the client id and secret. AdNest answers with an
   access token (good for one hour) and a refresh token.
4. Every call carries `Authorization: Bearer <access token>`; a token is never put in an
   address. The scopes asked for are `events:write events:read`.
5. When AdNest answers 401, the code throws Zapier's `RefreshAuthError`. Zapier then calls
   `refreshAccessToken` and runs the step again. AdNest gives a **new refresh token on every
   refresh**; the code returns it so Zapier stores it. (What Zapier does when two steps refresh
   at the same moment is **unverified**; AdNest keeps the used refresh token working for a short
   grace time for that case.)
6. When the refresh is refused too (the connection was ended in AdNest), the person sees
   AdNest's own sentence and has to connect again.

The token calls never get a bearer header, and their errors are plain errors, so a failed
refresh cannot start another refresh. No message contains the client secret or a token.

Empty fields are left out of what is sent, the attribution fields are nested under
`attribution`, and `amount` is sent as text. A 429 from AdNest becomes Zapier's `ThrottledError`
with the wait from `Retry-After`, so Zapier tries again later.

## Tests

```
cd integrations/zapier
node --test
```

They need nothing installed (not even `npm install`).

## Setting it up (the owner's steps)

Zapier runs CLI integrations on Node.js 22. From version 19 the command is `zapier-platform`
(the older `zapier` command was removed).

1. Install the CLI (same version as `zapier-platform-core` in `package.json`):

   ```
   npm install -g zapier-platform-cli@19.3.0
   ```

2. Install this folder's one dependency:

   ```
   cd integrations/zapier
   npm install
   ```

3. Sign in to Zapier (add `--sso` if you sign in to Zapier with a Google or other SSO button):

   ```
   zapier-platform login
   ```

4. Register the integration (skip this if it is already registered: `.zapierapprc` exists).
   Answer "private" when asked who it is for. This writes `.zapierapprc` (the integration's id
   and key, no secret); Zapier's docs say to commit it.

   ```
   zapier-platform register "AdNest"
   ```

5. Get the redirect address Zapier will use. It is printed by:

   ```
   zapier-platform describe
   ```

   Copy it exactly as printed. (Its format is **unverified**; as remembered it looks like
   `https://zapier.com/dashboard/auth/oauth/return/App<number>CLIAPI/`. Use what `describe`
   prints, not this example.)

6. Invent the client id and secret. The id is any short name, for example `zapier`. The secret
   must be long and random; this prints one (works in PowerShell and Git Bash):

   ```
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```

   Keep the secret out of git, chats and screenshots.

7. Tell AdNest's API about Zapier. On Render: `adnest-api`, then Environment, add these three
   and save (Render redeploys). For local development they go in `apps/api/.env`, followed by a
   restart of `pnpm dev`.

   ```
   ZAPIER_OAUTH_CLIENT_ID=<the id from step 6>
   ZAPIER_OAUTH_CLIENT_SECRET=<the secret from step 6>
   ZAPIER_OAUTH_REDIRECT_URIS=<the address from step 5>
   ```

8. Give Zapier the same id and secret, for the version in `package.json`:

   ```
   zapier-platform env:set 1.0.0 CLIENT_ID=<the id> CLIENT_SECRET=<the secret>
   ```

   Only when AdNest is **not** at the default addresses (`https://adnest-api.onrender.com` and
   `https://adnest-web.onrender.com`), also set them. They must start with `https://`.

   ```
   zapier-platform env:set 1.0.0 ADNEST_API_URL=https://your-api.example.com ADNEST_WEB_URL=https://your-app.example.com
   ```

   `ADNEST_WEB_URL` is read when the integration's code is loaded. Whether Zapier takes the
   consent address from the upload or works it out again when it runs is **unverified**, so for
   another web address also set `ADNEST_WEB_URL` in the terminal before step 9
   (PowerShell: `$env:ADNEST_WEB_URL = 'https://your-app.example.com'`).

9. Check it, then upload it:

   ```
   zapier-platform validate
   zapier-platform push
   ```

   Environment values belong to a version. If `env:set` in step 8 says the version does not
   exist yet, push first and then run step 8.

10. Invite people. The integration stays private: only invited people see it.

    ```
    zapier-platform users:add someone@example.com
    ```

    They get an email and must accept it. Zapier allows up to 200 email invites. There is also
    an invite link anyone can use (`zapier-platform users:links`), but it cannot be revoked and
    Zapier does not list who used it, so prefer email invites. The same can be done on the
    integration's Sharing tab in Zapier's developer platform. To take access away:
    `zapier-platform users:remove someone@example.com`.

**Changing the secret later:** set the new one on Render and with `env:set`, one right after the
other. Between the two, refreshes fail and Zaps wait.

**Releasing a change later:** raise `version` in `package.json` (a new major version for
anything that breaks existing Zaps), `zapier-platform push`, set the environment values for the
new version (step 8; whether values carry over from the version before is **unverified**), then
`zapier-platform migrate <old> <new>` to move existing users.

**Version numbers:** the first upload of a new integration must be 1.x.x (Zapier refused
2.0.0 with "Version 2.0.0 requires 1.x.x to exist", seen 2026-12-03). The API-key version was
never uploaded, so OAuth is version 1.0.0. Changing the way of signing in later would be a
breaking change with no automatic migration: each person makes a new connection and points
their Zaps at it.

## Checking the connection from the terminal (as remembered)

These commands were **not** confirmed in the documentation read for this change; if one is
missing, `zapier-platform help` lists what the installed version has.

```
zapier-platform invoke auth start
zapier-platform invoke auth test
zapier-platform invoke auth label
```

As remembered, `invoke` runs the code on your machine with values from a local `.env` file in
this folder (`CLIENT_ID`, `CLIENT_SECRET`); `auth start` opens the browser for the consent page
and saves the tokens there, and it may need its own local redirect address added to
`ZAPIER_OAUTH_REDIRECT_URIS`. That `.env` holds secrets: keep it out of git. The sure way to
check is the Zap editor (next section).

## Connecting AdNest in Zapier (what a customer does)

1. In Zapier, add an AdNest step to a Zap.
2. Choose "Connect a new account". A window opens on AdNest.
3. Sign in to AdNest if asked.
4. Press **Allow**. Only an organization owner can allow; a member is told to ask an owner.
5. The window closes. Zapier calls `GET /api/v1/zapier/me` and names the connection after the
   organization.

No key is shown or copied at any point.

## Disconnecting

In AdNest: Settings, then Connections, then Zapier, and disconnect. From then on Zapier's calls
are refused and its Zaps ask for a new connection.

Deleting the connection inside Zapier may **not** tell AdNest (whether Zapier calls anything
when a connection is deleted is **unverified**, and this integration gives it nothing to call),
so end it in AdNest too.

AdNest's API also has `POST /api/v1/oauth/revoke` (`token`, `client_id`, `client_secret`), which
ends the whole connection a token belongs to. Zapier does not call it; it is there for support
and for other clients later.

## Trying a Zap without touching campaigns

First connect AdNest as above (an owner's sign-in). Every action only records an event in
AdNest. None of them can change, approve or pause anything, so these are safe to run against a
real organization. To keep test events apart, use a Source App name such as "Zapier test".

**A mock CRM lead**

1. Create a Zap. Trigger: "Webhooks by Zapier" with "Catch Hook", or your CRM's new-contact
   trigger with the sample record Zapier offers. (Trigger names are as remembered; check them
   in the editor.)
2. Send the hook a test request, for example with fields `id=deal-4821`,
   `name=Website demo request`, `gclid=test-click-1`, `utm_source=google`.
3. Action: AdNest, "Record Lead". Map Record ID to `id`, Source App to "Zapier test", Title to
   `name`, and the attribution fields to the ones you sent. Leave Customer ID empty or map an id,
   never a name, email or phone number.
4. Press "Test step". The answer shows `duplicate: false`. Press it again: `duplicate: true`,
   and nothing is counted twice.

**A mock payment**

Trigger: your payment tool's new-payment trigger with the sample record Zapier offers, or a
Catch Hook with
`id=pi_test_1`, `amount=49.90`, `currency=EUR`. Action: "Record Sale", with Amount as a plain
number in the main unit ("49.90", not cents) and the 3-letter currency.

**A mock booking**

Trigger: your booking tool's new-booking trigger with Zapier's sample record, or a Catch Hook
with `id=evt_booking_17`,
`title=Board fitting`, `start=2026-12-02T15:00:00Z`. Action: "Record Booking", with Happened At
mapped to the start time.

The events then show in AdNest under Settings, Connections, Zapier.

**Triggers**: add an AdNest trigger (for example "New Recommendation Waiting") and press "Test
trigger". Zapier shows what AdNest has recorded; with nothing recorded yet, the sample in this
code is what the editor has to offer. Asking never changes anything in AdNest.

**The refresh**: an access token lasts an hour. Test a step, wait a little over an hour and
test it again: it should work without asking to reconnect. Not yet seen working against Zapier.

## Powered by Zapier later

Not built. Powered by Zapier means showing and running Zapier inside AdNest.

- **It needs a public listing first.** The one requirement read in Zapier's docs: "Your app must
  be listed in the Zapier App Directory". This integration is private, so it would have to be
  published, which has its own review.
- **OAuth 2.0 is now in place**, which is the sign-in Zapier's publishing guidelines prefer (as
  remembered from an earlier reading; not read again for this change).
- **Unknown, to read before starting:** the full publishing requirements and how long review
  takes; whether a minimum number of users is needed; what Powered by Zapier costs and which of
  its parts (embedded editor, Zap templates, its API) each plan includes; whether its API needs
  credentials of its own and how they are given out; whether a private integration can be made
  public as it is or must be registered again.
