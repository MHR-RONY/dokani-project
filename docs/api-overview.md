# API overview

Method, route and purpose only. All routes are under `/api/v1`. No request or response bodies.

Every response uses one envelope: `{ success: true, data }` or `{ success: false, error: { code, message, details? } }`. The error codes come from a shared package, so the dashboard and the storefront use the same list.

Access levels: **Public**, **Customer** (a shopper of one shop), **Member** (a signed-in shop owner or staff member, with a permission key), **Owner** (owner only), **Platform** (platform admin with two-factor done in this session), **Internal** (loopback and an internal token).

## Auth (`/auth`)

| Method | Route | Purpose |
|---|---|---|
| POST | `/signup`, `/signup/resend`, `/signup/verify` | Sign-up with an email code |
| POST | `/login`, `/2fa/verify` | Sign in, then the second step |
| POST | `/refresh`, `/logout` | Rotate the session, end it |
| POST | `/password/forgot`, `/password/reset`, `/password/change` | Password recovery and change |
| GET, PATCH | `/me` | Current user |
| GET, DELETE | `/sessions`, `/sessions/:id` | List and revoke sessions |
| POST | `/step-up` | Prove identity again before a risky action |
| POST | `/2fa/setup`, `/2fa/enable`, `/2fa/disable`, `/2fa/recovery-codes` | Two-factor management |
| POST | `/invitations/accept` | Join a shop by invitation |

## Shop onboarding

| Method | Route | Purpose |
|---|---|---|
| GET | `/plans` | Public plan list |
| GET | `/tenants/slug-available` | Check a shop address |
| POST | `/tenants` | Create a shop and start provisioning |
| GET | `/tenants/:tenantId/provisioning` | Provisioning progress |

## Storefront API (`/store/*`, tenant from the host only)

| Area | Routes | Purpose |
|---|---|---|
| Catalog | `/bootstrap`, `/categories`, `/categories/:slug`, `/products`, `/products/:idOrSlug`, `/products/:idOrSlug/related`, `/brands`, `/search/suggest` | Everything a theme needs |
| Content | pages, CMS blocks, offers, size charts | Editable storefront content |
| Reviews, wishlist, newsletter, pre-orders | per-area routes | Engagement |
| Cart | cart routes | Server-side cart |
| Checkout | `GET /payment-methods`, `GET /idempotency-key`, `POST /orders` | Quote check, stock, coupon, order |
| Order tracking | `POST /orders/track` | Order number plus phone, same answer for either mismatch |
| Account | `/account/orders`, `/account/orders/:orderNumber`, `/account/orders/:orderNumber/cancel`, profile routes | A customer's own orders |
| Payments | verify route per gateway | Return page asks the server to verify |

A customer token from another shop answers 401 on every store route.

## Dashboard API (`/admin/tenants/:tenantId/*`, Member)

Each route declares the permission key, the module and whether it is owner-only. The middleware checks them in a fixed order.

| Mount | Purpose |
|---|---|
| `/context`, `/billing`, `/settings`, `/settings/tracking-secrets` | Shop context for the UI, plan and usage, store settings |
| `/dashboard`, `/analytics` | Numbers and reports |
| `/products`, `/brands`, `/attribute-sets`, `/categories`, `/size-charts` | Catalog, variants, bulk, export, publish, archive, duplicate |
| `/media` | Upload in two steps (start, complete), then variants are generated |
| `/inventory` | Stock overview and adjustments |
| `/orders` | List, summary, detail, edit, status change, history, mark paid, refunds, manual orders |
| `/orders/:id/shipments`, `/shipments` | Book a courier, refresh, reconcile, cancel |
| `/payment-methods`, `/payments` | Payment configs, credentials, webhook secret, connection test, verify or reject a manual payment |
| `/courier-configs` | Courier configs, credentials, webhook secret, pickup stores, connection test |
| `/customers`, `/reviews`, `/newsletter`, `/preorders`, `/wishlist` | Engagement management |
| `/coupons`, `/auto-discounts` | Promotions |
| `/pages`, `/cms`, `/offers` | Storefront content |
| `/staff` (Owner) | Invite, change permissions, transfer ownership |
| `/domains` (Owner) | Add a custom domain, verify by DNS, set primary, remove |
| `/audit-logs`, `/notifications` | Activity and counters |

## Platform admin (`/platform/*`, Platform)

| Mount | Purpose |
|---|---|
| `/overview`, `/audit-logs` | Platform-wide numbers and the audit trail |
| `/tenants` | List, detail, edit, suspend, restore, close, retry provisioning, change a subscription |
| `/domains` | List, verify, remove |
| `/plans`, `/plan-requests` | Manage plans, decide plan change requests |
| `/support-sessions` | Open a read-only support session on one shop, with a reason. Logged |

## Webhooks and internal

| Method | Route | Access | Purpose |
|---|---|---|---|
| POST | `/webhooks/payments/:provider/:tenantId/:configId` | Signed, 20 KB cap | Payment notification. A hint only, verified with the gateway before it counts |
| POST | `/webhooks/couriers/:provider/:tenantId/:configId` | Signed on the raw bytes | Parcel status |
| GET | `/internal/domains/resolve` | Internal | Host to shop lookup for the storefront |
| GET | `/internal/domains/allow` | Internal | Certificate ask for on-demand TLS |
| GET | `/health` | Public | Liveness and database state |

## Cross-cutting rules

- Webhook and internal routes use no cookies, so they sit before the same-origin check.
- Every cookie write must carry an `Origin` equal to its own host. Shop subdomains and the dashboard are same-site, so `SameSite` alone does not stop a shop page from posting to the dashboard.
- Everything private answers `Cache-Control: private, no-store`. Public catalog routes set their own.
- Rate limits are per IP, with a pluggable key.
