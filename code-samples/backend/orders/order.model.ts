// Demonstrates: an order with integer money in minor units, line snapshots, a transition table, an idempotency key and hash, and tenant-first indexes.
// Copied from the production source. Added: this header. References to private design documents and to a payment provider name were reworded. Not runnable on its own.

import { Schema, model, type Types } from "mongoose";
import { tenantPlugin } from "@dokani/tenant-core";
import { actorSchema } from "../../db/auditLog.model.ts";
import type { Actor } from "../../lib/audit.ts";
import { addressFields, type AddressRecord } from "../customers/customer.model.ts";

// the design notes.
export const ORDER_STATUSES = ["pending", "confirmed", "processing", "shipped", "delivered", "cancelled", "returned"] as const;
export type OrderStatusValue = (typeof ORDER_STATUSES)[number];
export const PAYMENT_STATUSES = ["unpaid", "pending", "paid", "failed", "refunded", "partially_refunded"] as const;

// the design notes. shipped cannot be cancelled: it ends as returned.
export const TRANSITIONS: Record<OrderStatusValue, readonly OrderStatusValue[]> = {
  pending: ["confirmed", "processing", "shipped", "delivered", "cancelled"],
  confirmed: ["processing", "shipped", "delivered", "cancelled"],
  processing: ["shipped", "delivered", "cancelled"],
  shipped: ["delivered", "returned"],
  delivered: ["returned"],
  cancelled: [],
  returned: [],
};

const optionSchema = new Schema({ name: String, value: String }, { _id: false });

const lineSchema = new Schema(
  {
    lineId: { type: String, required: true },
    productId: { type: Schema.Types.ObjectId, required: true },
    variantId: { type: Schema.Types.ObjectId, required: true },
    sku: { type: String, required: true },
    name: { type: String, required: true },
    variantLabel: { type: String, default: "" },
    options: { type: [optionSchema], default: [] },
    measure: { type: new Schema({ unit: String, amount: Number }, { _id: false }), default: undefined },
    imageKey: String,
    unitPriceMinor: { type: Number, required: true },
    compareAtMinor: Number,
    qty: { type: Number, required: true, min: 1 },
    lineDiscountMinor: { type: Number, required: true, default: 0 },
    lineTotalMinor: { type: Number, required: true },
    // Not in the design notes: true when this line took stock at placement (tracked variants only),
    // so a cancel gives back exactly what was taken even if tracking was switched on later.
    stockTaken: { type: Boolean, required: true, default: false },
  },
  { _id: false },
);

const historySchema = new Schema(
  {
    field: { type: String, enum: ["status", "paymentStatus"], required: true },
    from: { type: String, required: true },
    to: { type: String, required: true },
    at: { type: Date, required: true },
    actor: { type: actorSchema, required: true },
    note: String,
  },
  { _id: false },
);

const orderSchema = new Schema(
  {
    orderNumber: { type: Number, required: true },
    channel: { type: String, enum: ["web", "manual"], required: true, default: "web" },
    customerId: { type: Schema.Types.ObjectId, default: null },
    contact: { name: { type: String, required: true }, phone: { type: String, required: true }, email: String },
    items: { type: [lineSchema], required: true },
    currency: { type: String, required: true, default: "BDT" },
    subtotalMinor: { type: Number, required: true },
    discounts: {
      type: [
        new Schema(
          {
            source: { type: String, enum: ["coupon", "auto"], required: true },
            refId: { type: Schema.Types.ObjectId, required: true },
            code: String,
            label: { type: String, required: true },
            amountMinor: { type: Number, required: true },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
    discountMinor: { type: Number, required: true, default: 0 },
    shippingMinor: { type: Number, required: true, default: 0 },
    taxMinor: { type: Number, required: true, default: 0 },
    totalMinor: { type: Number, required: true },
    shippingAddress: { type: new Schema(addressFields, { _id: false }), default: undefined },
    delivery: {
      method: { type: String, enum: ["courier", "pickup"], required: true },
      zoneCode: String,
      pickupLocationId: String,
      pickupLocationName: String,
    },
    payment: {
      method: { type: String, enum: ["cod", "manual_mfs", "gateway"], required: true },
      paymentConfigId: Schema.Types.ObjectId,
      provider: String,
      paidMinor: { type: Number, required: true, default: 0 },
    },
    paymentStatus: { type: String, enum: PAYMENT_STATUSES, required: true, default: "unpaid" },
    status: { type: String, enum: ORDER_STATUSES, required: true, default: "pending" },
    stockApplied: { type: Boolean, required: true, default: false },
    couponReserved: { type: Boolean, required: true, default: false },
    statusHistory: { type: [historySchema], default: [] },
    notes: { customer: String, internal: String },
    cancellation: {
      type: new Schema({ reason: String, at: Date, actor: actorSchema }, { _id: false }),
      default: undefined,
    },
    refund: {
      type: [new Schema({ amountMinor: Number, reason: String, at: Date, actor: actorSchema, ref: String }, { _id: false })],
      default: [],
    },
    activeShipmentId: { type: Schema.Types.ObjectId, default: null },
    tracking: { type: new Schema({ fbp: String, fbc: String, pageUrl: String }, { _id: false }), default: undefined },
    client: { type: new Schema({ ipHash: String, userAgent: String }, { _id: false }), default: undefined },
    idempotencyKey: String,
    // Not in the design notes: SHA-256 of the first request body, so a reused key with another body
    // answers IDEMPOTENCY_CONFLICT (the design notes).
    idempotencyHash: String,
    placedAt: { type: Date, required: true },
  },
  { timestamps: true, minimize: false },
);

orderSchema.plugin(tenantPlugin);
orderSchema.index({ tenantId: 1, orderNumber: 1 }, { unique: true });
orderSchema.index({ tenantId: 1, idempotencyKey: 1 }, { unique: true, partialFilterExpression: { idempotencyKey: { $type: "string" } } });
orderSchema.index({ tenantId: 1, createdAt: -1, _id: -1 });
orderSchema.index({ tenantId: 1, status: 1, createdAt: -1 });
orderSchema.index({ tenantId: 1, paymentStatus: 1, createdAt: -1 });
orderSchema.index({ tenantId: 1, customerId: 1, createdAt: -1 });
orderSchema.index({ tenantId: 1, "contact.phone": 1, createdAt: -1 });
orderSchema.index({ tenantId: 1, "discounts.code": 1, createdAt: -1 });

export const Order = model("Order", orderSchema, "orders");

export interface OrderLineRecord {
  lineId: string;
  productId: Types.ObjectId;
  variantId: Types.ObjectId;
  sku: string;
  name: string;
  variantLabel: string;
  options: { name: string; value: string }[];
  measure?: { unit: string; amount: number };
  imageKey?: string;
  unitPriceMinor: number;
  compareAtMinor?: number;
  qty: number;
  lineDiscountMinor: number;
  lineTotalMinor: number;
  stockTaken: boolean;
}

export interface HistoryRecord {
  field: "status" | "paymentStatus";
  from: string;
  to: string;
  at: Date;
  actor: Actor;
  note?: string;
}

export interface OrderRecord {
  _id: Types.ObjectId;
  tenantId: Types.ObjectId;
  orderNumber: number;
  channel: "web" | "manual";
  customerId: Types.ObjectId | null;
  contact: { name: string; phone: string; email?: string };
  items: OrderLineRecord[];
  currency: "BDT";
  subtotalMinor: number;
  discounts: { source: "coupon" | "auto"; refId: Types.ObjectId; code?: string; label: string; amountMinor: number }[];
  discountMinor: number;
  shippingMinor: number;
  taxMinor: number;
  totalMinor: number;
  shippingAddress?: AddressRecord;
  delivery: { method: "courier" | "pickup"; zoneCode?: string; pickupLocationId?: string; pickupLocationName?: string };
  payment: { method: "cod" | "manual_mfs" | "gateway"; paymentConfigId?: Types.ObjectId; provider?: string; paidMinor: number };
  paymentStatus: (typeof PAYMENT_STATUSES)[number];
  status: OrderStatusValue;
  stockApplied: boolean;
  couponReserved: boolean;
  statusHistory: HistoryRecord[];
  notes: { customer?: string; internal?: string };
  cancellation?: { reason: string; at: Date; actor: Actor };
  refund: { amountMinor: number; reason: string; at: Date; actor: Actor; ref?: string }[];
  activeShipmentId: Types.ObjectId | null;
  idempotencyKey?: string;
  idempotencyHash?: string;
  placedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}
