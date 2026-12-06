// Demonstrates: the provider adapter interface that keeps every gateway behind one shape.
// Copied from the production source. Added: this header. References to private design documents and to a payment provider name were reworded. Not runnable on its own.

import type { IncomingHttpHeaders } from "node:http";
import { AppError } from "../../../lib/errors.ts";

// the design notes. One adapter per gateway. An adapter never sees the database: the
// caller opens the shop's credentials (credentials.ts openCredentials), passes them in, and applies
// the result. An adapter never marks anything paid: it only reports what the provider said.

/** The shop's decrypted credentials, for example { apiKey, baseUrl }. Never log or return them. */
export type ProviderCreds = Readonly<Record<string, string>>;

export interface CheckoutInput {
  orderId: string;
  paymentId: string;
  orderNumber: number;
  /** Integer paisa. */
  amountMinor: number;
  currency: string;
  contact: { name: string; email?: string | undefined; phone: string };
  returnUrl: string;
  cancelUrl: string;
  webhookUrl: string;
}

export interface CheckoutResult {
  /** The provider's invoice id, stored as payments.providerRef. */
  providerRef?: string | undefined;
  redirectUrl: string;
}

export type VerifyState = "paid" | "pending" | "failed";

export interface VerifyResult {
  state: VerifyState;
  /** Integer paisa, parsed from the provider's text by string maths (no floats). */
  amountMinor: number;
  currency: string;
  transactionId?: string | undefined;
  providerRef: string;
  /** What we sent at create time, echoed back by the provider. Hints only: the caller compares them. */
  metadata?: { orderId?: string | undefined; paymentId?: string | undefined } | undefined;
  paymentMethod?: string | undefined;
  /** The provider's own status word, kept for the audit trail. */
  rawStatus: string;
  message?: string | undefined;
}

/** What parseWebhook needs from an Express request. */
export interface WebhookRequest {
  headers: IncomingHttpHeaders;
  body: unknown;
}

export interface WebhookParse {
  /** The shared secret matched (constant-time compare). Still only a hint: the caller always verifies. */
  authentic: boolean;
  providerRef?: string | undefined;
  /** Stable per event, for the webhook_events dedupe. */
  eventKey: string;
}

export interface RefundInput {
  providerRef: string;
  transactionId?: string | undefined;
  paymentMethod?: string | undefined;
  amountMinor: number;
  reason: string;
}

export interface RefundResult {
  accepted: boolean;
  message?: string | undefined;
}

export interface PaymentProvider {
  /** Matches payment_configs.provider, for example "the provider". */
  readonly code: string;
  createCheckout(input: CheckoutInput, creds: ProviderCreds): Promise<CheckoutResult>;
  /** Asks the provider. Throws ProviderError when it cannot be reached or answers nonsense. */
  verify(providerRef: string, creds: ProviderCreds): Promise<VerifyResult>;
  parseWebhook(req: WebhookRequest, creds: ProviderCreds): WebhookParse;
  requestRefund?(input: RefundInput, creds: ProviderCreds): Promise<RefundResult>;
  /** A harmless read-only call that shows whether the shop's saved key is accepted ("Test connection").
   *  Throws ProviderError when the provider cannot be reached or answers something unexpected. */
  checkCredentials?(creds: ProviderCreds): Promise<"accepted" | "rejected">;
}

/** The provider reports a different amount than the one we asked for. */
export class AmountError extends AppError {
  readonly expectedMinor: number;
  readonly actualMinor: number;

  constructor(expectedMinor: number, actualMinor: number) {
    super(422, "PAYMENT_NOT_VERIFIED", "The paid amount does not match the order");
    this.name = "AmountError";
    this.expectedMinor = expectedMinor;
    this.actualMinor = actualMinor;
  }
}

/** The provider is unreachable, refused the call, or answered something we cannot use. The message
 *  is safe to show: it never carries a key, a header or a response body. */
export class ProviderError extends AppError {
  constructor(message = "The payment provider could not complete the request") {
    super(502, "PROVIDER_ERROR", message);
    this.name = "ProviderError";
  }
}
