# Architecture

Dokani turns several separate shops into one platform. One Express API, one MongoDB database, one storefront app with a theme per shop, and one dashboard. Adding a shop adds rows of data. It never adds a server, a database or a deployment.

## System overview

```mermaid
flowchart LR
  subgraph Users
    SH["Shoppers<br/>shop.platform.example or a custom domain"]
    OW["Shop owners and staff<br/>app.platform.example"]
    PA["Platform admin<br/>/admin in the dashboard"]
  end
  PX["Reverse proxy<br/>TLS, routes by host, keeps the Host header"]
  subgraph Apps["Next.js apps"]
    SF["storefront<br/>proxy: host to shop to theme"]
    DB["dashboard<br/>merchant area + platform admin<br/>module registry"]
  end
  API["Express API (TypeScript)<br/>one process, 29 feature modules"]
  PKG["packages<br/>tenant-core, shared-types"]
  MG[("MongoDB<br/>one database, tenantId on every shop document")]
  ST["Object storage<br/>media and variants"]
  PV["Payment gateways<br/>behind one adapter interface"]
  CR["Couriers<br/>Pathao, Steadfast, RedX adapters"]
  EM["Email"]

  SH --> PX
  OW --> PX
  PA --> PX
  PX --> SF
  PX --> DB
  PX -- "/api" --> API
  SF -- "server fetch, tagged cache" --> API
  DB --> API
  API --> PKG
  API --> MG
  API --> ST
  API <--> PV
  API <--> CR
  API --> EM
```

## Workspaces

| Workspace | What it is |
|---|---|
| `apps/api` | The Express API. Feature modules, each with routes, schemas, service, model and tests |
| `apps/storefront` | One Next.js app. A proxy maps the host to a shop and a theme. Four themes, each with its own route subtree |
| `apps/dashboard` | Next.js. Merchant area and the platform admin. A registry builds the sidebar from the modules a shop has |
| `apps/marketing` | The public marketing site |
| `packages/tenant-core` | The tenant plugin and the tenant-scoped repository, with their own tests |
| `packages/shared-types` | Types, enums and error codes shared by every app, so a client and the server cannot drift |

## How a request knows its shop

There are two kinds of request, and they find the tenant in two different, never mixed ways.

### Storefront request: the host decides

```mermaid
sequenceDiagram
  autonumber
  actor S as Shopper
  participant X as Reverse proxy
  participant P as Storefront proxy
  participant A as API
  participant D as MongoDB
  S->>X: GET fashionbd.example/product/123
  X->>P: same request, Host header kept
  P->>P: normalise the host, look in the in-process LRU cache
  P->>A: internal host lookup (token + loopback only)
  A->>D: find the verified domain, then its shop
  A-->>P: tenant id, theme, status, primary host
  alt unknown, reserved or unverified host
    P-->>S: 404
  else suspended shop
    P-->>S: 503 shop unavailable
  else not the primary host
    P-->>S: 308 redirect to the primary host
  else
    P->>P: rewrite to /_sites/theme/tenant/host/product/123
    Note over P: the tenant is now part of the path, so the page cache key is per shop
    P->>A: server fetch with tags tenant:id:product:123
    A-->>P: data, cached for 60 s under those tags
    P-->>S: page rendered with the shop's theme
  end
```

The browser never sends a tenant id. Any `x-tenant-*` header it does send is stripped by the proxy.

### Dashboard request: the membership decides

Every route under `/admin/tenants/:tenantId` runs one middleware, `member()`, in a fixed order.

```mermaid
flowchart TD
  A["Request with session cookies"] --> B{"Valid access token,<br/>active user, matching tokenVersion,<br/>live session row?"}
  B -- no --> B1["401"]
  B -- yes --> C["Load membership, shop and subscription together"]
  C --> D{"Active membership for THIS shop?"}
  D -- no --> E{"Platform admin with an open<br/>read-only support session for this shop?"}
  E -- no --> E1["404 TENANT_NOT_FOUND<br/>the API never confirms another shop exists"]
  E -- yes --> F
  D -- yes --> F{"Shop provisioning or closed?"}
  F -- yes --> E1
  F -- no --> G{"Write on a suspended shop,<br/>or trial or paid period over?"}
  G -- yes --> G1["403 TENANT_SUSPENDED<br/>reads still work"]
  G -- no --> H{"Module enabled by the plan?"}
  H -- no --> H1["403 MODULE_DISABLED"]
  H -- yes --> I{"Owner-only route?"}
  I -- "yes, and not owner" --> I1["403 OWNER_ONLY"]
  I -- ok --> J{"Role has the permission key?"}
  J -- no --> J1["Audit the denial, 403 PERMISSION_DENIED"]
  J -- yes --> K["req.tenantCtx set: tenantId, shop, user, membership,<br/>subscription, modules, permissions"]
  K --> L["Handler uses tenantRepo(Model, ctx.tenantId)"]
```

The `:tenantId` in the URL is only a request. The membership is the proof. The membership is read on every request and never cached, so removing a staff member takes effect at once.

## The tenant guard

Two layers back each other up.

1. **`tenantRepo(Model, tenantId)`** is the only way handlers touch a shop collection. It writes `tenantId` last into every filter and every new document, so a `tenantId` in the caller's filter or body is overwritten, never trusted.
2. **A Mongoose plugin** on every shop-owned schema throws if a query, aggregate or bulk write does not carry exactly one concrete tenant id. An operator such as `$exists`, `$ne` or `$in` does not count, and neither does a string.

The one way past the guard is `crossTenant(reason, fn)`. It needs a written reason, it only lasts for the callback, and every use can be found with one search. It is used for the host lookup (the shop is not known yet), a user's own memberships and platform admin lists.

Indexes start with `tenantId`, and uniqueness is per shop, for example `(tenantId, slug)` and `(tenantId, sku)`. Most API modules have cross-tenant tests that try to read or change another shop's data by id, by host and with a forged tenant id.

## Plans, modules and limits

- A shop's plan is **copied onto the shop** as a snapshot, so editing a plan does not silently change existing shops.
- **Enabled modules** are computed as: core modules, plus the shop's vertical (fashion, gadgets or grocery), plus the plan's modules, plus per-shop overrides, minus per-shop disables.
- **Limits** (products, staff, orders per month, media storage, custom domains) are enforced by the backend. Hiding a button is not security.
- A trial or paid period that has ended makes the shop **read-only**. The dashboard hides write buttons using the same rule, and the API refuses the writes.

## Orders and stock

Money is stored as integers in minor units (paisa), never as floats. An order is placed in a fixed sequence: price every line from the database and compare with the quote the shopper saw, claim the coupon, take stock with conditional updates, insert the order. A failure at any step gives back the stock and the coupon. An idempotency key plus a hash of the request body make a retried checkout safe, and a reused key with a different body is refused.

```mermaid
stateDiagram-v2
  [*] --> pending
  pending --> confirmed
  pending --> processing
  pending --> shipped
  pending --> delivered
  pending --> cancelled
  confirmed --> processing
  confirmed --> shipped
  confirmed --> cancelled
  processing --> shipped
  processing --> cancelled
  shipped --> delivered
  shipped --> returned
  delivered --> returned
  cancelled --> [*]
  returned --> [*]
```

A status change is one conditional update on the status that was read, with the history written in the same update. If nothing matches, the state changed meanwhile and the answer is a 409. A shipped order cannot be cancelled. It ends as returned.

## Online payments

A payment sits behind one adapter interface, so a gateway is added without touching the order code. The rule is that **a redirect or a webhook never marks an order paid**. They are hints. Three callers reach the same function, `applyResult`: the shopper's return page, the webhook, and a sweep that asks the gateway about payments still open. So the checks cannot drift apart.

```mermaid
flowchart TD
  R["Return page, webhook or sweep"] --> V["Ask the gateway: verify this invoice"]
  V --> A{"Row already closed?"}
  A -- "closed, paid or failed" --> A1["Report the stored answer, change nothing"]
  A -- open --> S{"Gateway state"}
  S -- pending --> S1["Bind the invoice id, answer pending"]
  S -- failed --> S2["Close the row as failed, cancel the order if nothing else is open"]
  S -- paid --> C{"Our order and payment ids in the gateway metadata,<br/>currency matches, amount matches to the paisa?"}
  C -- no --> C1["Close as failed, flag it, never paid"]
  C -- yes --> U{"Invoice or transaction id used by another row?"}
  U -- yes --> U1["409, nothing changes"]
  U -- no --> W["Claim the row with one conditional update"]
  W --> O["Credit the order, capped at its total,<br/>paid or partially paid"]
  O --> Z{"Order was cancelled meanwhile?"}
  Z -- yes --> Z1["Keep the payment, flag a refund due, leave the order"]
  Z -- no --> Z2["Audit: payment verified"]
```

Two more rules. A row that our own timeout expired can be reopened if the gateway later says it was paid, because money must never be lost to our own clock. And the address a shop owner typed for a gateway is called through an SSRF-safe client: HTTPS only, DNS resolved and checked against private and reserved ranges, the connection pinned to the address that was checked, no redirects, and time and size caps.

## Couriers

Each courier is one adapter. An adapter only talks to the courier. It never reads the database, never logs, and never throws for a courier-side outcome. It returns a typed result: ok, rejected, unauthorized, unavailable or not found. The courier module owns everything else (configs, shipments, webhooks and the polling sweep).

- A shipment never moves backwards, and a final state never changes. A webhook or a poll can never leave `unknown` or `booking`.
- A booking is **not idempotent**, so a booking whose result is unknown is never blindly retried. The shop owner reconciles it.
- Webhooks carry the shop in the path, and the signature is checked in constant time against the raw bytes. Every id in the payload is only a hint, looked up inside that shop.
- Merchant credentials are encrypted with AES-256-GCM, with additional authenticated data that binds each blob to its own document, so a copied blob fails to decrypt. They are never returned to the browser.

## Cache

| Layer | Strategy |
|---|---|
| Storefront pages and data | Next.js fetch cache, 60 seconds, with tags that always contain the tenant id (`tenant:<id>:products`) |
| Revalidation | After an admin write, the API calls an internal endpoint with a list of tags. It checks a constant-time token, caps the body, and refuses the whole call if one tag is not a tag the app itself produces |
| Host to shop | A small in-process LRU with a short TTL. A failed lookup is not cached |
| Private data | Carts, checkout, accounts, the dashboard and auth answers are never cached publicly (`Cache-Control: private, no-store`) |

## Frontend

- The dashboard sidebar comes from a **module registry**. A module is a folder with its pages, navigation entry and permission keys, and it shows only if the shop's plan includes it and the member's role allows it.
- The dashboard API client uses httpOnly cookies, shares one refresh among many failed calls, retries once, and throws a typed error with a code and field details.
- The permission check in the browser is the same rule as the API's, used only to hide buttons.
- Each storefront theme is its own route subtree, so a shop loads only its own theme's code and CSS. The theme list is a total record, so adding a theme without a route subtree fails the build.

## Delivery

GitHub Actions lint, typecheck, test and build every workspace, check that generated theme CSS is committed, and package the standalone builds. The build runs in CI and never on the server.

## Status

The platform core, the dashboard and the first theme are built. The other three themes are being converted into storefront themes. The platform is not live yet. The four existing shops are planned as its first tenants.
