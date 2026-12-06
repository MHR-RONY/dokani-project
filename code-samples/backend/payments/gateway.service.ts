// Demonstrates: the one place an online payment becomes paid. The return page, the webhook and a sweep all end in applyResult, so the checks cannot drift apart.
// Amount, currency and ids are verified, the claim is a conditional update, a duplicate transaction is refused, and a webhook is only a hint.
// Copied from the production source. Added: this header. References to private design documents and to a payment provider name were reworded. Not runnable on its own.

import type { Request } from "express";
import type { Types } from "mongoose";
import { tenantRepo } from "@dokani/tenant-core";
import { AuditLog } from "../../db/auditLog.model.ts";
import type { Actor, Change } from "../../lib/audit.ts";
import { AppError, isDuplicateKey, notFound } from "../../lib/errors.ts";
import { clientOf, toObjectId } from "../../lib/http.ts";
import { Order, type HistoryRecord, type OrderRecord } from "../orders/order.model.ts";
import { PaymentConfig, type PaymentConfigRecord } from "../orders/paymentConfig.model.ts";
import { GATEWAY_PROVIDERS, openCredentials } from "./credentials.ts";
import { Payment, type PaymentRecord } from "./payment.model.ts";
import { getProvider, hasProvider } from "./providers/registry.ts";
import { ProviderError, type PaymentProvider, type ProviderCreds, type VerifyResult, type VerifyState } from "./providers/types.ts";
import { WebhookEvent, type WebhookOutcome } from "./webhookEvent.model.ts";

// the design notes. The one place a gateway payment becomes paid. Three callers
// reach it: the storefront return page (verifyInvoice), the webhook (handleWebhook) and the sweep
// (gateway.sweep.ts). All three end in applyResult, so the checks cannot drift apart.

const OPEN_STATUSES: PaymentRecord["status"][] = ["initiated", "pending"];
/** failureReason of a row our own sweep closed. Only such a row can be reopened by a verified payment. */
export const EXPIRED_REASON = "expired";
/** failureReason of a row closed because the provider reported money at another amount. A retry must not start while this stands. */
export const AMOUNT_MISMATCH_REASON = "The paid amount does not match the order";
const system: Actor = { type: "system", name: "Online payment" };

/** What the browser gets. No provider payload, no amounts, no keys. */
export interface StoreVerifyResponse {
  status: VerifyState;
  orderNumber: number;
  message: string;
}

const MESSAGES: Record<VerifyState, string> = {
  paid: "Payment received",
  pending: "Your payment is being confirmed",
  failed: "The payment did not go through",
};
const reply = (status: VerifyState, orderNumber: number): StoreVerifyResponse => ({ status, orderNumber, message: MESSAGES[status] });
const conflict = () => new AppError(409, "CONFLICT", "This payment cannot be applied");
const clip = (value: string | undefined, fallback: string): string => (value?.trim() || fallback).slice(0, 200);

// A closed row keeps its answer. A refunded payment was paid.
const storedState = (status: PaymentRecord["status"]): VerifyState =>
  status === "paid" || status === "refunded" ? "paid" : status === "failed" || status === "rejected" ? "failed" : "pending";

export interface GatewayCtx {
  tenantId: Types.ObjectId;
  config: PaymentConfigRecord;
  /** Decrypted. Never log it, never return it. */
  creds: ProviderCreds;
  adapter: PaymentProvider;
  req?: Request | undefined;
}

// Shop audit row written by the system. A failed write is logged by action only (audit.ts rule).
async function record(
  tenantId: Types.ObjectId,
  req: Request | undefined,
  entry: { action: string; target?: { type: string; id: Types.ObjectId; label?: string }; changes?: Change[]; note?: string; success?: boolean },
): Promise<void> {
  try {
    const where = req ? clientOf(req) : { ip: "system", userAgent: "system" };
    await tenantRepo(AuditLog, tenantId).create({ actor: system, ...entry, success: entry.success ?? true, ...where } as never);
  } catch {
    console.error("audit_logs write failed", { action: entry.action, tenantId: String(tenantId) });
  }
}

/** The shop's gateway config with its credentials opened, or null. Looked up inside one shop only. */
export async function gatewayFor(
  tenantId: Types.ObjectId,
  where: { provider?: string; configId?: Types.ObjectId; activeOnly: boolean },
): Promise<GatewayCtx | null> {
  const filter: Record<string, unknown> = { kind: "gateway" };
  if (where.provider) filter.provider = where.provider;
  if (where.configId) filter._id = where.configId;
  if (where.activeOnly) filter.status = "active";
  const config = await tenantRepo(PaymentConfig, tenantId).findOne(filter, "+credentials").lean<PaymentConfigRecord>();
  if (!config || !hasProvider(config.provider)) return null;
  let creds: ProviderCreds;
  try {
    creds = openCredentials(config);
  } catch {
    // A blob from another shop or document, or a damaged one. Say nothing about why.
    console.error("gateway credentials could not be opened", { tenantId: String(tenantId), configId: String(config._id) });
    return null;
  }
  if (!creds.apiKey || !creds.baseUrl) return null;
  return { tenantId, config, creds, adapter: getProvider(config.provider) };
}

// ---- Closing a payment as failed ----

/** Failed or expired: one guarded write on the row, then the order goes to failed only when nothing
 *  else is open or paid on it (the rule of rejectPayment in payments.service.ts). */
export async function failPayment(
  ctx: { tenantId: Types.ObjectId; req?: Request | undefined },
  row: PaymentRecord,
  reason: string,
  action = "payment.failed",
  // true: money may have been received that we never asked the provider about. The audit row is
  // written as unsuccessful so staff see it, and the note says what to check.
  flagged = false,
): Promise<void> {
  const payments = tenantRepo(Payment, ctx.tenantId);
  const closed = await payments.updateOne({ _id: row._id, status: { $in: OPEN_STATUSES } }, { $set: { status: "failed", failureReason: reason } });
  if (closed.modifiedCount !== 1) return;
  const orders = tenantRepo(Order, ctx.tenantId);
  const order = await orders.findOne({ _id: row.orderId }).lean<OrderRecord>();
  if (order && order.payment.paidMinor === 0 && (order.paymentStatus === "unpaid" || order.paymentStatus === "pending")) {
    const stillOpen = await payments.countDocuments({ orderId: row.orderId, status: { $in: OPEN_STATUSES } });
    if (stillOpen === 0) {
      const entry: HistoryRecord = { field: "paymentStatus", from: order.paymentStatus, to: "failed", at: new Date(), actor: system, note: reason };
      await orders.updateOne(
        { _id: order._id, paymentStatus: order.paymentStatus, "payment.paidMinor": 0 },
        { $set: { paymentStatus: "failed" }, $push: { statusHistory: entry } },
      );
    }
  }
  await record(ctx.tenantId, ctx.req, {
    action,
    target: { type: "payment", id: row._id, label: order ? `#${order.orderNumber}` : String(row.orderId) },
    changes: [{ field: "status", from: row.status, to: "failed" }],
    note: flagged ? `${reason}: the provider was never asked about this payment. If the shopper paid, check the provider panel. A later verify of the invoice still credits the order.` : reason,
    success: !flagged,
  });
}

// ---- Binding the invoice id ----

// The create answer has no invoice id, so the first verify binds it (the design notes point 4).
// It must not be bound to another row of this shop; the unique index backs this up.
async function bindInvoice(ctx: GatewayCtx, row: PaymentRecord, ref: string): Promise<void> {
  if (row.providerRef === ref) return;
  if (row.providerRef) throw conflict();
  const payments = tenantRepo(Payment, ctx.tenantId);
  if ((await payments.countDocuments({ provider: row.provider, providerRef: ref, _id: { $ne: row._id } })) > 0) throw conflict();
  try {
    await payments.updateOne({ _id: row._id, status: { $in: OPEN_STATUSES }, providerRef: { $exists: false } }, { $set: { providerRef: ref, status: "pending" } });
  } catch (error) {
    if (isDuplicateKey(error)) throw conflict();
    throw error;
  }
}

// ---- Crediting the order ----

interface Credit {
  from: string;
  to: OrderRecord["paymentStatus"];
  cancelled: boolean;
}

// Like verifyPayment for manual payments: paidMinor rises (capped at the total), the order is paid
// when it reaches the total and stays pending for an advance. Unlike the manual path the claim is
// never undone: the provider confirmed real money, so a busy order row is retried, not abandoned.
async function creditOrder(tenantId: Types.ObjectId, orderId: Types.ObjectId, amountMinor: number): Promise<Credit | null> {
  const orders = tenantRepo(Order, tenantId);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const order = await orders.findOne({ _id: orderId }).lean<OrderRecord>();
    if (!order) return null;
    // A cancelled order is never credited or reopened: its stock and coupon are already back. The
    // caller records the payment and flags it for a staff refund instead.
    if (order.status === "cancelled") return { from: order.paymentStatus, to: order.paymentStatus, cancelled: true };
    const paidMinor = Math.min(order.payment.paidMinor + amountMinor, order.totalMinor);
    const to: OrderRecord["paymentStatus"] = paidMinor >= order.totalMinor ? "paid" : "pending";
    const entry: HistoryRecord = { field: "paymentStatus", from: order.paymentStatus, to, at: new Date(), actor: system, note: "Online payment verified" };
    const updated = await orders.updateOne(
      // status is in the filter, so an order cancelled between the read and this write is not credited;
      // the next pass reads it as cancelled.
      { _id: order._id, status: { $ne: "cancelled" }, paymentStatus: order.paymentStatus, "payment.paidMinor": order.payment.paidMinor },
      { $set: { paymentStatus: to, "payment.paidMinor": paidMinor }, ...(to !== order.paymentStatus ? { $push: { statusHistory: entry } } : {}) },
    );
    if (updated.modifiedCount === 1) return { from: order.paymentStatus, to, cancelled: false };
  }
  return null;
}

// ---- The shared apply-result function ----

/**
 * Applies what the provider said about one payment row. The rules (the design notes):
 *  - a closed row never moves again (a refunded invoice verifies as "" and must not downgrade a paid row);
 *  - paid needs state paid, BDT, the exact amount in paisa, our own order and payment ids in the
 *    provider's metadata, an invoice id and a transaction id not used by another row of this shop;
 *  - an amount or currency mismatch closes the row as failed, never paid;
 *  - an id clash throws a safe 409 and changes nothing.
 */
export async function applyResult(ctx: GatewayCtx, row: PaymentRecord, result: VerifyResult): Promise<StoreVerifyResponse> {
  const { tenantId } = ctx;
  const order = await tenantRepo(Order, tenantId).findOne({ _id: row.orderId }).lean<OrderRecord>();
  if (!order) throw notFound("Payment not found");

  // A row we expired ourselves is not a provider decision: if the provider now says paid, the full
  // checks below still apply and the row is claimed again (money must never be lost to our own timeout).
  const reopen = row.status === "failed" && row.failureReason === EXPIRED_REASON && result.state === "paid";
  if (!OPEN_STATUSES.includes(row.status) && !reopen) {
    if ((row.status === "failed" || row.status === "rejected") && result.state === "paid" && result.amountMinor === row.amountMinor) {
      // Money arrived for a payment we closed (for example after the 48 hour expiry). A person decides.
      await record(tenantId, ctx.req, {
        action: "payment.paid_after_close",
        target: { type: "payment", id: row._id, label: `#${order.orderNumber}` },
        note: "The provider reports this payment as paid after it was closed. Check the provider panel.",
        success: false,
      });
    }
    return reply(storedState(row.status), order.orderNumber);
  }

  if (result.state === "pending") {
    await bindInvoice(ctx, row, result.providerRef);
    return reply("pending", order.orderNumber);
  }

  if (result.state === "failed") {
    await failPayment(ctx, row, clip(result.message, "The provider reported a failed payment"));
    return reply("failed", order.orderNumber);
  }

  // state === "paid"
  if (result.metadata?.orderId !== String(row.orderId) || result.metadata.paymentId !== String(row._id)) throw conflict();
  if (row.providerRef && row.providerRef !== result.providerRef) throw conflict();
  if (result.currency !== "BDT" || row.currency !== "BDT" || result.amountMinor !== row.amountMinor) {
    await failPayment(ctx, row, AMOUNT_MISMATCH_REASON, "payment.amount_mismatch");
    return reply("failed", order.orderNumber);
  }

  const payments = tenantRepo(Payment, tenantId);
  const tx = result.transactionId?.toUpperCase();
  const transactionId = tx && tx.length >= 4 && tx.length <= 64 ? tx : undefined;
  if ((await payments.countDocuments({ provider: row.provider, providerRef: result.providerRef, _id: { $ne: row._id } })) > 0) throw conflict();
  if (transactionId && (await payments.countDocuments({ provider: row.provider, transactionId, _id: { $ne: row._id } })) > 0) throw conflict();

  let claimed: PaymentRecord | null;
  try {
    claimed = await payments
      .findOneAndUpdate(
        { _id: row._id, $or: [{ status: { $in: OPEN_STATUSES } }, { status: "failed", failureReason: EXPIRED_REASON }] },
        {
          $set: {
            status: "paid",
            providerRef: result.providerRef,
            ...(transactionId ? { transactionId } : {}),
            verification: {
              method: "provider_api",
              verifiedAt: new Date(),
              providerAmountMinor: result.amountMinor,
              providerCurrency: result.currency,
              rawStatus: result.rawStatus,
            },
          },
          $unset: { failureReason: "" },
        },
        { returnDocument: "after" },
      )
      .lean<PaymentRecord>();
  } catch (error) {
    if (isDuplicateKey(error)) throw conflict();
    throw error;
  }
  if (!claimed) {
    // Another request settled it first (a replay or the webhook). Report what is stored.
    const current = await payments.findOne({ _id: row._id }).lean<PaymentRecord>();
    return reply(storedState(current?.status ?? row.status), order.orderNumber);
  }

  const credit = await creditOrder(tenantId, row.orderId, row.amountMinor);
  // Money arrived for an order that was cancelled. The payment stays recorded as paid, the order is
  // left exactly as it is, and the row is flagged so staff return the money from the provider panel.
  if (credit?.cancelled) await payments.updateOne({ _id: row._id }, { $set: { refundDue: true } });
  await record(tenantId, ctx.req, {
    action: credit?.cancelled ? "payment.paid_after_cancel" : "payment.verified",
    target: { type: "payment", id: row._id, label: `#${order.orderNumber}` },
    changes: [
      { field: "status", from: row.status, to: "paid" },
      ...(credit && !credit.cancelled ? [{ field: "order.paymentStatus", from: credit.from, to: credit.to }] : []),
    ],
    note: !credit
      ? "The payment is paid but the order could not be updated. Check the order."
      : credit.cancelled
        ? "Paid after the order was cancelled. The order was not changed. Return the money from the provider panel."
        : "Verified with the provider",
    success: credit !== null && !credit.cancelled,
  });
  return reply("paid", order.orderNumber);
}

// The row the provider's metadata points at, inside this shop only. Anything else is "unknown".
async function findRow(tenantId: Types.ObjectId, config: PaymentConfigRecord, result: VerifyResult): Promise<PaymentRecord | null> {
  const orderId = toObjectId(result.metadata?.orderId);
  const paymentId = toObjectId(result.metadata?.paymentId);
  if (!orderId || !paymentId) return null;
  return tenantRepo(Payment, tenantId).findOne({ _id: paymentId, orderId, kind: "gateway", provider: config.provider }).lean<PaymentRecord>();
}

/** Finds the row for a provider answer and applies it. null: no such payment in this shop. */
export async function settleInvoice(ctx: GatewayCtx, result: VerifyResult): Promise<StoreVerifyResponse | null> {
  const row = await findRow(ctx.tenantId, ctx.config, result);
  return row ? applyResult(ctx, row, result) : null;
}

// ---- POST /store/payments/:provider/verify ----

export async function verifyInvoice(req: Request, tenantId: Types.ObjectId, provider: string, invoiceId: string): Promise<StoreVerifyResponse> {
  if (!(GATEWAY_PROVIDERS as readonly string[]).includes(provider)) throw notFound("Payment not found");
  const ctx = await gatewayFor(tenantId, { provider, activeOnly: true });
  if (!ctx) throw notFound("Payment not found");
  const result = await ctx.adapter.verify(invoiceId, ctx.creds);
  // A metadata id that is not in this shop gets the same plain 404 as an unknown invoice.
  const settled = await settleInvoice({ ...ctx, req }, result);
  if (!settled) throw notFound("Payment not found");
  return settled;
}

// ---- POST /webhooks/payments/:provider/:tenantId/:configId ----

// The webhook is a hint. It never marks anything paid: it authenticates, dedupes, asks the provider
// (verify with the invoice id as a hint) and runs the same applyResult. It answers normally for any
// authentic request, even when the payment is unknown, so the provider does not retry forever.
export async function handleWebhook(req: Request, tenantId: Types.ObjectId, configId: Types.ObjectId, provider: string): Promise<void> {
  const ctx = await gatewayFor(tenantId, { provider, configId, activeOnly: true });
  if (!ctx) throw notFound();
  const parsed = ctx.adapter.parseWebhook({ headers: req.headers, body: req.body }, ctx.creds);
  if (!parsed.authentic) {
    await record(tenantId, req, { action: "payment.webhook_rejected", note: "A webhook could not be authenticated", success: false });
    throw new AppError(401, "UNAUTHENTICATED", "Unauthorized");
  }

  const events = tenantRepo(WebhookEvent, tenantId);
  let eventId: Types.ObjectId;
  try {
    eventId = (await events.create({ provider, configId, eventKey: parsed.eventKey, receivedAt: new Date(), outcome: "received" } as never))._id;
  } catch (error) {
    if (isDuplicateKey(error)) return; // already seen: do nothing else
    throw error;
  }

  let outcome: WebhookOutcome = "error";
  let keep = true;
  try {
    if (!parsed.providerRef) {
      outcome = "no_invoice";
    } else {
      const result = await ctx.adapter.verify(parsed.providerRef, ctx.creds);
      const settled = await settleInvoice({ ...ctx, req }, result);
      outcome = settled ? settled.status : "unknown_payment";
    }
  } catch (error) {
    if (error instanceof ProviderError) keep = false; // provider unreachable: drop the row so a resend can run again
    else if (error instanceof AppError && error.status === 409) outcome = "conflict";
    else console.error("payment webhook failed", { tenantId: String(tenantId), error: error instanceof Error ? error.name : "unknown" });
  }
  if (keep) await events.updateOne({ _id: eventId }, { $set: { outcome } });
  else await events.deleteOne({ _id: eventId });
}
