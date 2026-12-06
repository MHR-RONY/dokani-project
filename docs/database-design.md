# Database design

MongoDB with Mongoose. Models and relations only. There is no real data in this repository. The API has 39 model files in its modules. 34 files use the tenant plugin, which covers every shop-owned collection. This page shows the ones that explain the design.

```mermaid
erDiagram
  USER ||--o{ MEMBERSHIP : holds
  TENANT ||--o{ MEMBERSHIP : has
  TENANT ||--o{ DOMAIN : answers_on
  TENANT ||--|| SUBSCRIPTION : has
  PLAN ||--o{ SUBSCRIPTION : snapshot_into
  TENANT ||--o{ PRODUCT : owns
  PRODUCT ||--o{ VARIANT : has
  PRODUCT }o--|| CATEGORY : in
  TENANT ||--o{ CUSTOMER : serves
  CUSTOMER ||--o{ ORDER : places
  ORDER ||--o{ PAYMENT : paid_by
  ORDER ||--o{ SHIPMENT : sent_by
  ORDER ||--o{ STOCK_MOVEMENT : causes
  TENANT ||--o{ PAYMENT_CONFIG : accepts
  TENANT ||--o{ COURIER_CONFIG : uses
  TENANT ||--o{ AUDIT_LOG : records
  USER ||--o{ SESSION : signs_in_with

  TENANT {
    string slug "immutable, unique"
    string theme "outland, tayaaki, nextgear, gramerbazar"
    string vertical "fashion, gadgets, grocery, general"
    string status "provisioning, trial, active, past_due, suspended, closed"
    objectid ownerUserId
    object moduleOverrides "enable, disable"
    object provisioning "step, attempts, lastError"
  }
  DOMAIN {
    objectid tenantId
    string hostname "unique across the platform"
    string type "subdomain, custom"
    string status "verified when the DNS check passes"
    boolean isPrimary
  }
  MEMBERSHIP {
    objectid tenantId
    objectid userId
    string role "owner, staff"
    array permissions "area:view, area:edit"
    string status
  }
  SUBSCRIPTION {
    objectid tenantId
    object planSnapshot "price, limits, modules, themes"
    string status
    date trialEndsAt
    date currentPeriodEnd
  }
  PRODUCT {
    objectid tenantId
    string slug "unique per shop"
    string sku "unique per shop"
    string status
    object attributes "by store type"
  }
  ORDER {
    objectid tenantId
    number orderNumber "unique per shop"
    array items "name, sku, price, qty copied"
    number subtotalMinor "integer minor units"
    number totalMinor
    string status "7 states"
    string paymentStatus
    object payment "method, provider, paidMinor"
    string idempotencyKey "partial unique"
    string idempotencyHash
    array statusHistory
  }
  PAYMENT {
    objectid tenantId
    objectid orderId
    string kind "cod, manual_mfs, gateway"
    string providerRef "unique per shop and provider"
    string transactionId "unique per shop and provider"
    number amountMinor
    string status
    boolean refundDue
  }
  PAYMENT_CONFIG {
    objectid tenantId
    string kind
    object credentials "AES-256-GCM blob, select false"
    object credentialHints "last four characters"
  }
```

## Rules that shape the schemas

- **Every shop-owned document has an immutable, required `tenantId`.** The plugin adds it. There is no stand-alone `tenantId` index, because every compound index starts with it.
- **Uniqueness is per shop.** Examples: `(tenantId, orderNumber)`, `(tenantId, slug)`, `(tenantId, sku)`. Hostnames are the exception. They are unique across the platform, because one host must resolve to one shop.
- **Money is an integer in minor units.** Field names end in `Minor`. There is no float money anywhere.
- **Order lines are snapshots.** Name, SKU, price and options are copied at placement, so old orders do not change when the catalog does.
- **Idempotency is stored.** A partial unique index on `(tenantId, idempotencyKey)` backs the API check, and a hash of the first request body detects a reused key with a different body.
- **Transaction ids are unique per shop and provider**, so one payment can pay only one order.
- **The plan is snapshotted onto the subscription.** Changing a plan later does not move existing shops.
- **One free trial per account.** `trialOwnerUserId` has a partial unique index, so the rule holds under two concurrent sign-ups. An existence check alone would race.
- **Secrets are encrypted at rest** (AES-256-GCM with a key version and additional authenticated data bound to the document). They are hidden from queries by default and the API returns only a hint such as the last four characters.
- **Webhook events are stored** with a unique key, so a repeated delivery is recognised and ignored.
- **Audit rows are append-only** and written for security-relevant actions, including denials and refusals.
- **A counter document** gives each shop its own order numbers.

## Query habits

- Every query goes through the tenant-scoped repository or carries the tenant id.
- Lists sort with `_id` as a tie-breaker, so a page boundary never repeats or skips a row.
- Independent reads run in parallel.
- Internal fields (stock flags, idempotency hashes, client details) are removed before an order is returned.
