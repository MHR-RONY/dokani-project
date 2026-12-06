<div align="center">

<img src="assets/banner.svg" alt="Dokani banner" width="100%">

<p><code>A multi-tenant e-commerce SaaS for small shops: one backend, one database and one dashboard, with a domain and a theme per shop, tenant isolation enforced in code and verified payments</code></p>

<p>
<img src="https://img.shields.io/badge/STATUS-In%20active%20development-fbbf24?style=for-the-badge&labelColor=0B0E1A" alt="Status: in active development">
<img src="https://img.shields.io/badge/LIVE-Coming%20soon%20at%20dokani.devstationit.com-8B7CF6?style=for-the-badge&labelColor=0B0E1A" alt="Coming soon at dokani.devstationit.com">
<img src="https://img.shields.io/badge/SOURCE-Private%20(samples%20only)-6366F1?style=for-the-badge&logo=github&logoColor=C084FC&labelColor=0B0E1A" alt="Source: private, samples only">
</p>

<p>
<img src="https://img.shields.io/badge/Next.js%2016-0B0E1A?style=flat-square&logo=nextdotjs&logoColor=8B7CF6" alt="Next.js 16">
<img src="https://img.shields.io/badge/React%2019-0B0E1A?style=flat-square&logo=react&logoColor=8B7CF6" alt="React 19">
<img src="https://img.shields.io/badge/TypeScript-0B0E1A?style=flat-square&logo=typescript&logoColor=8B7CF6" alt="TypeScript">
<img src="https://img.shields.io/badge/Express-0B0E1A?style=flat-square&logo=express&logoColor=8B7CF6" alt="Express">
<img src="https://img.shields.io/badge/MongoDB-0B0E1A?style=flat-square&logo=mongodb&logoColor=8B7CF6" alt="MongoDB">
<img src="https://img.shields.io/badge/Zod-0B0E1A?style=flat-square&logo=zod&logoColor=8B7CF6" alt="Zod">
<img src="https://img.shields.io/badge/Tailwind%20CSS-0B0E1A?style=flat-square&logo=tailwindcss&logoColor=8B7CF6" alt="Tailwind CSS">
<img src="https://img.shields.io/badge/npm%20workspaces-0B0E1A?style=flat-square&logo=npm&logoColor=8B7CF6" alt="npm workspaces">
<img src="https://img.shields.io/badge/GitHub%20Actions-0B0E1A?style=flat-square&logo=githubactions&logoColor=8B7CF6" alt="GitHub Actions">
</p>

<p>
<a href="#-showcase-notice">Notice</a> · <a href="#-overview">Overview</a> · <a href="#-highlights">Highlights</a> · <a href="#-architecture">Architecture</a> · <a href="#-engineering-notes">Engineering</a> · <a href="#-repository-structure">Structure</a> · <a href="#-code-samples">Code samples</a> · <a href="#-tech-stack">Tech Stack</a> · <a href="#-whats-in-the-private-repository">Private repo</a> · <a href="#-author">Author</a>
</p>

</div>

<img src="assets/divider.svg" width="100%" alt="">

## ◈ Showcase notice

> **This is a showcase repository.** It contains selected, simplified code samples only. The full source code is private. Please contact me before any use or collaboration: [mhrrony.com](https://mhrrony.com)

Dokani is my own product, built under DevStation IT. It is **in active development and not live yet**. It will be at `https://dokani.devstationit.com/`. There are no screenshots here for that reason, and I would rather show nothing than a mock-up. Nothing in this repository runs on its own. See [What's in the private repository](#-whats-in-the-private-repository).

<img src="assets/divider.svg" width="100%" alt="">

## ◈ Overview

Dokani lets a small business owner in Bangladesh open an online shop on a cheap monthly plan, with a free trial. The owner gets a hosted store on a subdomain or on their own domain, picks a theme, and runs products, orders, payments and couriers from one dashboard. They never get source code, a server or a database.

I built it to replace four separate shops I had already shipped (an apparel store, a fashion store, a gadget store and a grocery store). Each had its own backend and its own admin. Dokani turns them into **four themes on one platform**. Adding a shop adds data. It never adds a server, a database or a deployment.

The hard part of a multi-tenant system is that one mistake can show a shop's data to another shop. So the design is built around making that mistake hard to write and easy to catch:

- **The tenant never comes from the browser.** For a shopper it comes from the request host. For a shop owner it comes from a verified membership. A tenant id in a body or a query is ignored.
- **Tenant isolation is in the code, not in a convention.** Handlers use a tenant-scoped repository, and a Mongoose plugin throws on any query that is not scoped to exactly one tenant.
- **Tests try to break it.** Most API modules have tests where tenant A tries to read or change tenant B's data by id, by host and with a forged tenant id.
- **A payment is paid only when the gateway says so.** A redirect or a webhook is a hint. The server asks the gateway, then checks amount, currency and ids.

> **Status.** The API (29 modules), the dashboard (29 modules) and the first theme are built. The other three themes are being converted. The platform has not been used by a real shop yet, so I do not publish traffic or load figures.

<img src="assets/divider.svg" width="100%" alt="">

## ◈ Highlights

<table width="100%">
<tr>
<td width="33%" valign="top">

**Host-based multi-tenancy**<br/>
A shop is found by its host. A storefront proxy rewrites the URL so the page cache key is per shop, and an unknown or suspended host never renders.

</td>
<td width="33%" valign="top">

**Tenant guard in two layers**<br/>
A scoped repository overwrites any tenant id the caller supplies. A Mongoose plugin throws on any unscoped query, aggregate or bulk write.

</td>
<td width="33%" valign="top">

**A greppable escape hatch**<br/>
The only way past the guard is a function that needs a written reason. There are 12 call sites, and every one can be found with one search.

</td>
</tr>
<tr>
<td width="33%" valign="top">

**One middleware for the dashboard**<br/>
Login, membership of this shop, shop and plan state, module, owner-only and permission, in a fixed order. An unknown shop answers 404, never 403.

</td>
<td width="33%" valign="top">

**Plans as modules and limits**<br/>
Core modules, a store type, the plan's modules and per-shop overrides decide what a shop sees. Limits are enforced on the server.

</td>
<td width="33%" valign="top">

**Verified payments**<br/>
One function applies a gateway result for the return page, the webhook and a sweep. Amount, currency, ids and uniqueness are checked before anything is credited.

</td>
</tr>
<tr>
<td width="33%" valign="top">

**SSRF-safe gateway client**<br/>
HTTPS only, DNS checked against private ranges, the connection pinned to the checked address, no redirects, time and size caps.

</td>
<td width="33%" valign="top">

**Courier adapters**<br/>
Pathao, Steadfast and RedX behind one contract. An adapter never touches the database and never throws for a courier-side outcome.

</td>
<td width="33%" valign="top">

**Encrypted merchant secrets**<br/>
AES-256-GCM with a key version and data that binds each blob to its own document, so a copied blob fails to decrypt.

</td>
</tr>
<tr>
<td width="33%" valign="top">

**Integer money**<br/>
Every amount is an integer in paisa. Orders copy name and price per line, and use an idempotency key plus a body hash for safe retries.

</td>
<td width="33%" valign="top">

**Tenant-tagged cache**<br/>
Cache tags always contain the tenant id and are built by one validated function. The revalidate endpoint refuses the whole call if one tag is unknown.

</td>
<td width="33%" valign="top">

**Platform admin with support mode**<br/>
Two-factor required. A read-only support session on one shop needs a reason and is logged. Sensitive areas are on an allow-list, not a deny-list.

</td>
</tr>
</table>

Beyond that: custom domains verified by DNS with on-demand certificates, a media pipeline with WebP variants, staff invitations and ownership transfer, reviews, newsletter, pre-orders, a CMS for pages and blocks, analytics, and an audit log.

<img src="assets/divider.svg" width="100%" alt="">

## ◈ Architecture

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

### A shopper's request: the host decides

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

### An owner's request: the membership decides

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
  J -- yes --> K["req.tenantCtx set"]
  K --> L["Handler uses tenantRepo(Model, ctx.tenantId)"]
```

### Verifying an online payment

```mermaid
flowchart TD
  R["Return page, webhook or sweep"] --> V["Ask the gateway: verify this invoice"]
  V --> A{"Row already closed?"}
  A -- "closed, paid or failed" --> A1["Report the stored answer, change nothing"]
  A -- open --> S{"Gateway state"}
  S -- pending --> S1["Bind the invoice id, answer pending"]
  S -- failed --> S2["Close the row as failed, cancel the order if nothing else is open"]
  S -- paid --> C{"Our order and payment ids in the metadata,<br/>currency and amount match to the paisa?"}
  C -- no --> C1["Close as failed, flag it, never paid"]
  C -- yes --> U{"Invoice or transaction id used by another row?"}
  U -- yes --> U1["409, nothing changes"]
  U -- no --> W["Claim the row with one conditional update"]
  W --> O["Credit the order, capped at its total"]
  O --> Z{"Order was cancelled meanwhile?"}
  Z -- yes --> Z1["Keep the payment, flag a refund due, leave the order"]
  Z -- no --> Z2["Audit: payment verified"]
```

### Order status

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

A shipped order cannot be cancelled. It ends as returned. A change is one conditional update on the status that was read, so two staff members cannot overwrite each other.

### Data model

```mermaid
erDiagram
  USER ||--o{ MEMBERSHIP : holds
  TENANT ||--o{ MEMBERSHIP : has
  TENANT ||--o{ DOMAIN : answers_on
  TENANT ||--|| SUBSCRIPTION : has
  PLAN ||--o{ SUBSCRIPTION : snapshot_into
  TENANT ||--o{ PRODUCT : owns
  PRODUCT ||--o{ VARIANT : has
  TENANT ||--o{ CUSTOMER : serves
  CUSTOMER ||--o{ ORDER : places
  ORDER ||--o{ PAYMENT : paid_by
  ORDER ||--o{ SHIPMENT : sent_by
  ORDER ||--o{ STOCK_MOVEMENT : causes
  TENANT ||--o{ PAYMENT_CONFIG : accepts
  TENANT ||--o{ COURIER_CONFIG : uses
```

More: [`docs/architecture.md`](docs/architecture.md) · [`docs/database-design.md`](docs/database-design.md) · [`docs/api-overview.md`](docs/api-overview.md)

<img src="assets/divider.svg" width="100%" alt="">

## ◈ Engineering notes

| Challenge | What I did |
|---|---|
| **One missing filter shows one shop's data to another** | Handlers cannot call a model directly. They use `tenantRepo(Model, tenantId)`, which writes the tenant id last into every filter and document. A Mongoose plugin on top throws if a query, aggregate or bulk write is not scoped to one concrete tenant id. |
| **A guard that a clever filter can slip past** | The plugin checks the **type**, not the presence of the key. `{ tenantId: { $exists: true } }`, `{ $in: [A, B] }` and a plain string all throw, because only one ObjectId narrows to one shop. |
| **Some queries must span shops** | There is one escape hatch, `crossTenant(reason, fn)`. It rejects an empty reason, lasts only for the callback, and has 12 call sites, so an audit is a single search. |
| **Proving it stays isolated** | 65 of the 114 API test files include cross-tenant cases. The tenant package has its own tests: queries without a tenant throw, a repo for A cannot read, change or delete B's document, a forged tenant id on create is overwritten, and a guard returns after the escape hatch. |
| **A shop's cached page served to another shop** | The storefront proxy rewrites the URL to a per-theme, per-tenant path before rendering, so the Next.js cache key is tenant-specific. Cache tags are built by one function that validates them, and the revalidate route accepts only tags that function would produce. |
| **Telling a shop owner another shop exists** | An unknown shop, a shop you are not a member of, and a shop still provisioning all answer the same 404. |
| **A staff member removed but still working** | The membership is read from the database on every request, and the access token carries a version that logout and revocation change. Nothing is cached. |
| **A trial that has ended** | The shop turns read-only. The API checks it on each request, and the dashboard uses the same rule to hide write buttons. |
| **Same-site cookies are not enough** | Shop subdomains and the dashboard are same-site, so a shop page could post to the dashboard. Every cookie write must carry an `Origin` equal to its own host. |
| **A redirect that says "paid"** | A redirect and a webhook are hints. Both, and a sweep, call one function that asks the gateway, then checks the ids in the metadata, the currency and the amount to the paisa before one conditional update claims the row. |
| **Money arriving for an order that was cancelled** | The payment is kept, the order is left alone, and the row is flagged `refundDue`, so staff return the money. A payment our own timeout had closed can still be reopened by a verified payment. |
| **A shop owner typing an address the server will call** | Gateway calls go through an SSRF-safe client that resolves DNS, rejects private and reserved ranges (including IPv6 forms that embed an IPv4 address), pins the connection to the checked address, refuses redirects and caps time and size. |
| **A courier booking that timed out** | A booking is not idempotent, so the result is "unknown", never retried blindly. The owner reconciles it, and the adapter has an optional look-up by merchant reference. |
| **Copying a stolen credential blob into another document** | The additional authenticated data binds each encrypted blob to its tenant and document, so it will not decrypt anywhere else. |
| **Two sign-ups racing for the one free trial** | A partial unique index on the trial owner makes the rule hold under concurrency. An existence check alone would race. |
| **A support engineer seeing too much** | Support mode is an allow-list of read-only areas, so a route added later is refused until someone adds it on purpose. Credentials, staff, billing, customers and signed proof links are excluded. |

<img src="assets/divider.svg" width="100%" alt="">

## ◈ Repository structure

This is the layout of the private monorepo. Files marked **sample** are published in [`code-samples/`](code-samples/). The rest are private.

```text
dokani/
├── package.json                    # npm workspaces, one lockfile
├── apps/
│   ├── api/src/                    # 212 TypeScript files outside tests, 114 test files
│   │   ├── app.ts · server.ts      # middleware order, route mounts, boot (private)
│   │   ├── config/ · db/
│   │   ├── lib/
│   │   │   ├── host.ts             # sample: hostname normalisation and slug rules
│   │   │   ├── crypto.ts           # sample: AES-256-GCM with bound data
│   │   │   ├── errors.ts           # sample: one error class with typed codes
│   │   │   └── tokens · audit · mailer · twoFactor · password · time · http ...
│   │   ├── middleware/
│   │   │   ├── tenantContext.ts    # sample: member(), the dashboard gate
│   │   │   ├── hostTenant.ts       # sample: the storefront gets its tenant from the host
│   │   │   ├── origin.ts           # sample: same-origin check for cookie writes
│   │   │   ├── rateLimit.ts        # sample: limiter factory
│   │   │   └── auth · errorHandler · validate
│   │   └── modules/                # 29 feature modules
│   │       ├── domains/            # domains.service.ts is a sample
│   │       ├── memberships/        # permissions.ts is a sample
│   │       ├── subscriptions/      # subscriptions.service.ts is a sample
│   │       ├── payments/           # gateway.service.ts, providers/safeFetch.ts, providers/types.ts are samples
│   │       ├── courier/            # adapter.ts is a sample. Three adapters, webhooks and a sweep are private
│   │       ├── orders/             # order.model.ts is a sample
│   │       └── auth · tenants · products · media · cart · customers · coupons · inventory
│   │           reviews · newsletter · preorders · cms · pages · analytics · audit · notifications ...
│   ├── storefront/src/
│   │   ├── proxy.ts                # sample: host to shop to theme
│   │   ├── lib/                    # routing, tenant, tags, revalidate, host (samples) · commerce.ts (private)
│   │   ├── app/_sites/<theme>/     # one route subtree per theme
│   │   └── themes/                 # outland · tayaaki · nextgear · gramerbazar (private)
│   ├── dashboard/src/
│   │   ├── lib/api/client.ts       # sample: typed client with shared refresh
│   │   ├── lib/tenant/permissions.ts # sample: UI-only permission rule
│   │   └── modules/                # 29 dashboard modules, each a folder of pages and rules (private)
│   └── marketing/                  # public site (private)
├── packages/
│   ├── tenant-core/                # plugin.ts, repo.ts, index.ts, tenant.test.ts are samples
│   ├── shared-types/               # types, enums and error codes shared by every app
│   └── config/ · bd-geo/           # lint and TypeScript presets, Bangladesh divisions and districts
├── deploy/                         # reverse proxy, process manager, monitoring (private)
└── .github/workflows/              # lint, typecheck, test and build every workspace (private)
```

### How a dashboard request moves through these folders

`PATCH /api/v1/admin/tenants/:tenantId/products/:id`

| Step | File | What happens |
|---|---|---|
| 1 | `app.ts` | Helmet, JSON parsing with a size cap, `Cache-Control: private, no-store`, same-origin check for cookie writes |
| 2 | `middleware/tenantContext.ts` | `member({ permission: "products:edit", module: "catalog" })`: membership, plan state, module, permission |
| 3 | `modules/products/products.routes.ts` | Zod validation of the body |
| 4 | `modules/products/products.service.ts` | `tenantRepo(Product, ctx.tenantId)` for every read and write |
| 5 | `packages/tenant-core` | The repo overwrites any tenant id. The plugin throws on an unscoped query |
| 6 | `lib/audit.ts` | An audit row with the actor and the changes |
| 7 | Storefront revalidate | The API sends the tenant-tagged cache tags for that product |
| 8 | `middleware/errorHandler.ts` | An `AppError` becomes the failure envelope |

<img src="assets/divider.svg" width="100%" alt="">

## ◈ Code samples

Nineteen backend files and eight frontend files (about 2,500 lines), copied from the production source. I added a header comment to each. References to private design documents and to a payment provider's name were reworded, and nothing else was edited. They do not run on their own, because the models, config and modules around them are private.

### Backend

| File | What it shows |
|---|---|
| [`tenant-core/plugin.ts`](code-samples/backend/tenant-core/plugin.ts) | The tenant guard as a Mongoose plugin, and `crossTenant(reason, fn)` |
| [`tenant-core/repo.ts`](code-samples/backend/tenant-core/repo.ts) | The scoped repository. The tenant id is written last |
| [`tenant-core/index.ts`](code-samples/backend/tenant-core/index.ts) | The whole public surface of the package, four names |
| [`tenant-core/tenant.test.ts`](code-samples/backend/tenant-core/tenant.test.ts) | The cross-tenant test habit, on an in-memory MongoDB |
| [`middleware/tenantContext.ts`](code-samples/backend/middleware/tenantContext.ts) | `member()`: the fixed order of checks for every dashboard request |
| [`middleware/hostTenant.ts`](code-samples/backend/middleware/hostTenant.ts) | The storefront API takes its tenant from the host only |
| [`middleware/origin.ts`](code-samples/backend/middleware/origin.ts) | A same-origin check for cookie writes |
| [`middleware/rateLimit.ts`](code-samples/backend/middleware/rateLimit.ts) | A limiter factory with a pluggable key |
| [`lib/host.ts`](code-samples/backend/lib/host.ts) | Hostname normalisation, reserved labels, slug rules |
| [`lib/crypto.ts`](code-samples/backend/lib/crypto.ts) | AES-256-GCM with a key version and bound data, constant-time compare |
| [`lib/errors.ts`](code-samples/backend/lib/errors.ts) | One `AppError` with a typed code |
| [`domains/domains.service.ts`](code-samples/backend/domains/domains.service.ts) | Host to shop, DNS verification, the certificate ask |
| [`memberships/permissions.ts`](code-samples/backend/memberships/permissions.ts) | Permission keys where edit implies view and a missing key means no |
| [`subscriptions/subscriptions.service.ts`](code-samples/backend/subscriptions/subscriptions.service.ts) | Plan snapshots, enabled modules, limits, read-only after expiry |
| [`payments/gateway.service.ts`](code-samples/backend/payments/gateway.service.ts) | The one place an online payment becomes paid |
| [`payments/safeFetch.ts`](code-samples/backend/payments/safeFetch.ts) | An SSRF-safe HTTPS client |
| [`payments/providerTypes.ts`](code-samples/backend/payments/providerTypes.ts) | The gateway adapter interface |
| [`courier/adapter.ts`](code-samples/backend/courier/adapter.ts) | The courier adapter contract with typed results |
| [`orders/order.model.ts`](code-samples/backend/orders/order.model.ts) | Integer money, line snapshots, a transition table, idempotency and tenant-first indexes |

### Frontend

| File | What it shows |
|---|---|
| [`storefront/proxy.ts`](code-samples/frontend/storefront/proxy.ts) | Host to shop to theme in one proxy |
| [`storefront/routing.ts`](code-samples/frontend/storefront/routing.ts) | The proxy decision as a pure function, with a total record over themes |
| [`storefront/tenant.ts`](code-samples/frontend/storefront/tenant.ts) | A small LRU and TTL host resolver that does not cache a failed lookup |
| [`storefront/tags.ts`](code-samples/frontend/storefront/tags.ts) | Cache tags that always carry the tenant id |
| [`storefront/revalidate.ts`](code-samples/frontend/storefront/revalidate.ts) | An internal revalidation endpoint with all-or-nothing tag checks |
| [`storefront/host.ts`](code-samples/frontend/storefront/host.ts) | Host normalisation on the storefront side |
| [`dashboard/permissions.ts`](code-samples/frontend/dashboard/permissions.ts) | The permission rule used only to hide buttons |
| [`dashboard/client.ts`](code-samples/frontend/dashboard/client.ts) | A typed client with one shared refresh and typed errors |

<img src="assets/divider.svg" width="100%" alt="">

## ◈ Tech Stack

| Layer | Technologies | Purpose |
|---|---|---|
| Monorepo | npm workspaces, one lockfile | Four apps and shared packages |
| Storefront and dashboard | Next.js 16, React 19, TypeScript, Tailwind CSS | Themed storefront, merchant and platform admin |
| Backend | Node.js, Express, TypeScript | One API, 29 feature modules |
| Database | MongoDB with Mongoose | One database, tenant id on every shop document |
| Validation | Zod | Every request body |
| Auth | JWT in httpOnly host-only cookies, Argon2id, TOTP with recovery codes | Sessions, passwords, platform admin two-factor |
| Security | Helmet, rate limits, same-origin check, AES-256-GCM, SSRF-safe client | Headers, abuse, secrets, outbound calls |
| Media | S3-compatible object storage, sharp | Uploads and WebP variants |
| Payments and shipping | Gateway adapters, Pathao, Steadfast, RedX | Online payment and parcels |
| Email | Transactional email API | Codes and notices |
| Testing | Node test runner, Vitest, in-memory MongoDB | 248 test files across the API, dashboard, storefront and tenant package |
| CI | GitHub Actions | Lint, typecheck, test, build, theme CSS check, standalone packages |

<img src="assets/divider.svg" width="100%" alt="">

## ◈ My role

I designed and am building the whole platform: the tenancy model and its guard, the API, the dashboard, the storefront engine and the theme system, the payment and courier layers, the security model, the tests and the delivery pipeline. The four themes come from four shops I built earlier. The decisions behind them are written down in design documents inside the private repository.

<img src="assets/divider.svg" width="100%" alt="">

## ◈ What's in the private repository

This repository is a guided excerpt. These parts exist in the full project and are **not published here**:

| Area | Private |
|---|---|
| Backend | `app.ts` and `server.ts`, the full source of all 29 modules except the samples above, all models and routes, the three courier adapters, the gateway adapters, webhooks, sweeps, and the platform admin |
| Frontend | The four themes, all dashboard modules, the marketing site, the storefront data layer |
| Shared packages | The shared types, enums and error codes |
| Design documents | Data model, API contract, tenancy rules, auth and permissions, payments, couriers, domains and caching, deployment and the roadmap |
| Operations | Deployment scripts, reverse proxy and process configuration, monitoring, CI workflows |
| Content | Plans and prices, shop data, customer, order and payment records |

[`.env.example`](.env.example) lists the names of the variables the project reads, with placeholder values only.

<img src="assets/divider.svg" width="100%" alt="">

## ◈ Author

**Mhr Rony**: Full-stack developer (MERN and TypeScript) from Bangladesh. Founder of DevStation IT.

<p>
  <a href="https://mhrrony.com"><img src="https://img.shields.io/badge/Portfolio-mhrrony.com-0B0E1A?style=flat-square&logo=googlechrome&logoColor=9B8CFA" alt="Portfolio"></a>
  <a href="https://github.com/MHR-RONY"><img src="https://img.shields.io/badge/GitHub-MHR--RONY-0B0E1A?style=flat-square&logo=github&logoColor=EEF0FA" alt="GitHub"></a>
  <a href="https://devstationit.com"><img src="https://img.shields.io/badge/DevStation%20IT-devstationit.com-0B0E1A?style=flat-square&logo=googlechrome&logoColor=8B7CF6" alt="DevStation IT"></a>
</p>

<sub>All rights reserved. See [LICENSE](LICENSE). Please contact me before any use or collaboration.</sub>
