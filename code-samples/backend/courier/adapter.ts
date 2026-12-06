// Demonstrates: a courier adapter contract. An adapter only talks to the courier: it never reads the database, never logs, and never throws for a courier-side outcome. Results are typed values.
// Copied from the production source. Added: this header. References to private design documents and to a payment provider name were reworded. Not runnable on its own.

import type { Address, CourierProvider, ProviderMode, ShipmentStatus } from "@dokani/shared-types";

// the design notes. One adapter per courier. An adapter only talks to the courier:
// it never reads the database, never logs, and never throws for a courier-side outcome. The courier
// module (configs, shipments, webhooks, sweep) owns everything else.

export const COURIER_TIMEOUT_MS = 15_000;

export type CourierFetch = typeof fetch;

export interface CourierSettings {
  storeId?: string;
  pickupStoreId?: string;
  defaultWeightGrams: number;
  deliveryType?: string;
}

/** Pathao only. The service keeps it encrypted on the config (AAD `<tenantId>:courier_configs:<configId>:token`). */
export interface TokenCache {
  accessToken: string;
  refreshToken: string;
  expiresAt: Date;
}

export interface TokenStore {
  load(): Promise<TokenCache | null>;
  save(cache: TokenCache): Promise<void>;
}

/** Everything an adapter needs for one call. Built by the service from the decrypted config. */
export interface AdapterContext {
  mode: ProviderMode;
  /** Decrypted credentials. Never log, never put in an error message. */
  credentials: Readonly<Record<string, string>>;
  settings: Readonly<CourierSettings>;
  tokens?: TokenStore;
  /** Tests inject a fetch that points at a fake server. Production uses the global fetch. */
  fetch?: CourierFetch;
  /** Tests only. Production is COURIER_TIMEOUT_MS. */
  timeoutMs?: number;
  now?: () => Date;
}

export interface BookInput {
  /** `<orderNumber>-<attempt>`. Sent as the courier's merchant order id. */
  merchantRef: string;
  recipient: Address;
  /** Cash to collect, in paisa. 0 when the order is paid. */
  codAmountMinor: number;
  weightGrams: number;
  note?: string;
  itemDescription?: string;
  itemQuantity: number;
}

export interface BookValue {
  consignmentId: string;
  trackingCode?: string;
  feeMinor?: number;
  rawStatus?: string;
}

/** What the courier calls a parcel we already booked. */
export interface ParcelRef {
  consignmentId: string;
  trackingCode?: string;
  merchantRef: string;
}

export interface StatusValue {
  rawStatus: string;
  /** null: a word we do not know. Record an event, change nothing. */
  status: ShipmentStatus | null;
  message?: string;
}

export interface PickupStore {
  id: string;
  name: string;
}

/**
 * - rejected: the courier looked at the request and refused it (4xx with a reason). Nothing was booked.
 * - unauthorized: 401 or 403. The service marks the config `credentialsRejected` and stops calls on it.
 * - unavailable: timeout, network error or 5xx. For a booking this means "result unknown".
 * - not_found: 404.
 * `message` is safe to show the shop owner: no URL, header, key or raw body.
 */
export type CallErrorKind = "rejected" | "unauthorized" | "unavailable" | "not_found";

export interface CallError {
  kind: CallErrorKind;
  message: string;
}

export type CallResult<T> = { ok: true; value: T } | { ok: false; error: CallError };

export const okResult = <T>(value: T): CallResult<T> => ({ ok: true, value });
export const errResult = (kind: CallErrorKind, message: string): CallResult<never> => ({ ok: false, error: { kind, message } });

export interface WebhookRequest {
  rawBody: Buffer;
  headers: Readonly<Record<string, string | string[] | undefined>>;
  query: Readonly<Record<string, unknown>>;
}

/** The ids are hints. The service looks them up inside the resolved shop only. */
export interface WebhookUpdate {
  consignmentId?: string;
  trackingCode?: string;
  merchantRef?: string;
  rawStatus: string;
  message?: string;
}

export interface CourierAdapter {
  readonly provider: CourierProvider;
  /** Modes this adapter will call. Steadfast has no sandbox, so it lists only `live`. */
  readonly modes: readonly ProviderMode[];
  /** Credential field names, all required. Checked before they are stored. */
  readonly credentialFields: readonly string[];
  /** Fixed in code. A shop never sends a base URL. Throws for a mode that is not in `modes`. */
  baseUrl(mode: ProviderMode): string;

  /** One call, never retried by the adapter. */
  book(ctx: AdapterContext, input: BookInput): Promise<CallResult<BookValue>>;
  status(ctx: AdapterContext, ref: ParcelRef): Promise<CallResult<StatusValue>>;
  /** Proves the keys work. Must not book or change anything. */
  test(ctx: AdapterContext): Promise<CallResult<{ message: string }>>;
  /** The courier's own pickup stores, for the dashboard picker. */
  listPickupStores?(ctx: AdapterContext): Promise<CallResult<PickupStore[]>>;
  /** Only where the courier has a cancel call. */
  cancel?(ctx: AdapterContext, ref: ParcelRef, reason: string): Promise<CallResult<void>>;
  /** Only where the courier can look a parcel up by merchant ref. null: not found there. */
  findByRef?(ctx: AdapterContext, merchantRef: string): Promise<CallResult<BookValue | null>>;

  /** Exact words only (the design notes). null for anything not listed. */
  mapStatus(rawStatus: string): ShipmentStatus | null;

  readonly webhook: {
    /** Constant-time check of the courier's signature or token against the config's webhook secret. */
    verify(req: WebhookRequest, secret: string): boolean;
    /** null: a payload we do not act on (wrong type, no status). The service answers 200 and does nothing. */
    parse(body: unknown): WebhookUpdate | null;
  };
}
