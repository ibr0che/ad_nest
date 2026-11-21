# Shopify developer handoff

Status recorded on November 20, 2026.

## Registered app

The Shopify Partner onboarding is complete and the AdNest app has been created.
Use this existing app for the integration rather than creating a duplicate.

| Setting                      | Current value                               |
| ---------------------------- | ------------------------------------------- |
| App name                     | AdNest                                      |
| Shopify organization ID      | `249079930`                                 |
| Shopify dashboard app ID     | `450071855105`                              |
| Active configuration version | `adnest-1`                                  |
| App URL                      | `https://shopify.dev/apps/default-app-home` |
| Embedded in Shopify admin    | No                                          |
| Allowed redirect URLs        | None configured                             |
| API scopes                   | None configured                             |
| Legacy install flow          | Disabled                                    |
| Webhooks API version         | `2026-10`                                   |

[Open AdNest in the Shopify Dev Dashboard](https://dev.shopify.com/dashboard/249079930/apps/450071855105/versions).
Access requires the appropriate Shopify organization permissions; GitHub repository
access does not grant Shopify dashboard access.

The dashboard app ID above is **not** the OAuth client ID. The client ID and client
secret have not been copied into this repository or configured in the running app.
An authorized developer can retrieve the credentials from the app's Settings in
Shopify. Keep secrets in server-side environment configuration or a secret manager,
never in Git, browser code, `VITE_` variables, or PR comments.

## What is working now

Only the Shopify app registration and initial configuration are complete. The active
version means the configuration was released in the developer dashboard; it does
not mean AdNest is approved for public distribution or connected to a store.

AdNest currently runs locally. The Shopify app URL is Shopify's default homepage,
not a hosted copy of AdNest. No development store has been created or installed as
part of this setup, and no store data access has been tested.

In the repository, `apps/web/src/pages/customer/ConnectionsPage.tsx` shows Shopify
with a disabled Connect button. There is no implemented Shopify authorization,
callback, data sync, or token storage yet. No Shopify environment variables were
added because the application does not consume them yet.

## Intended integration

AdNest should let **other businesses connect their own Shopify stores**. The owner
does not have a Shopify store. Plan for public distribution and merchant
authorization; do not configure a single-store custom distribution or rely on an
own-organization client-credentials flow for customers.

## Next implementation steps

1. Obtain access to the existing Shopify app and configure its credentials securely
   on the API server.
2. Create a development store for testing. Choose a reachable HTTPS development
   URL, then a production hosting URL; replace the default app homepage and register
   the actual authorization callback URL once that endpoint exists.
3. Implement Shopify's supported merchant authorization flow on the server,
   validating requests and binding each installation to the correct AdNest
   organization. Store tokens securely and enforce organization isolation.
4. Choose the minimum data scopes needed for products, orders, and advertising
   analytics. Request any required protected customer data access before relying
   on it. No scopes have been selected in this initial registration.
5. Implement data sync, uninstall handling, and applicable privacy/compliance
   webhooks, then enable the existing Connect UI and test the complete flow on the
   development store.
6. Complete public distribution configuration and Shopify's applicable review
   requirements before onboarding other businesses.

## Shopify references

- [Create apps using the Dev Dashboard](https://shopify.dev/docs/apps/build/dev-dashboard/create-apps-using-dev-dashboard)
- [Distribution options](https://shopify.dev/docs/apps/launch/distribution)
- [Access scopes](https://shopify.dev/docs/apps/build/authentication-authorization/manage-access-scopes)
- [Protected customer data](https://shopify.dev/docs/apps/launch/protected-customer-data)

The dashboard setup is a starting point for development. Follow Shopify's current
CLI and distribution guidance when implementing the public app.
