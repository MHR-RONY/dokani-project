// Demonstrates: plan snapshots copied onto a shop, enabled modules computed from core plus plan plus overrides, usage limits, and read-only mode after a trial or paid period ends.
// Copied from the production source. Added: this header. References to private design documents and to a payment provider name were reworded. Not runnable on its own.

import type { Request } from "express";
import type { Types } from "mongoose";
import type {
  LimitKey,
  LimitUsage,
  ModuleCode,
  PlanInterval,
  Subscription as SubscriptionDto,
  SubscriptionStatus,
  CurrencyCode,
} from "@dokani/shared-types";
import { tenantRepo } from "@dokani/tenant-core";
import { actorOf, platformAudit, type Change } from "../../lib/audit.ts";
import { Media } from "../media/media.model.ts";
import { Order } from "../orders/order.model.ts";
import { Product } from "../products/product.model.ts";
import { AppError, notFound } from "../../lib/errors.ts";
import { iso } from "../../lib/http.ts";
import { startOfMonthDhaka } from "../../lib/time.ts";
import { Domain } from "../domains/domain.model.ts";
import { Membership } from "../memberships/membership.model.ts";
import { Plan, type PlanRecord } from "../plans/plan.model.ts";
import { Tenant, type TenantRecord } from "../tenants/tenant.model.ts";
import type { UserRecord } from "../users/user.model.ts";
import { Subscription, type SubscriptionRecord } from "./subscription.model.ts";

// the design notes.
export const CORE_MODULES = [
  "dashboard",
  "catalog",
  "categories",
  "media",
  "inventory",
  "orders",
  "customers",
  "payments",
  "promotions",
  "settings",
  "staff",
  "audit",
] as const satisfies readonly ModuleCode[];

export const MODULE_CODES = [
  ...CORE_MODULES,
  "fashion",
  "gadgets",
  "grocery",
  "bd_payments",
  "bd_shipping",
  "reviews",
  "newsletter",
  "analytics",
  "cms",
  "notifications",
  "preorders",
  "order_control",
  "wishlist",
] as const satisfies readonly ModuleCode[];

export const LIMIT_KEYS = ["products", "staff", "ordersPerMonth", "mediaStorageMb", "customDomains"] as const;

const VERTICAL_MODULE: Record<string, ModuleCode | null> = {
  fashion: "fashion",
  gadgets: "gadgets",
  grocery: "grocery",
  general: null,
};

type Limits = Record<LimitKey, number | null>;

const limitsOf = (source: Partial<Record<LimitKey, number | null | undefined>> | null | undefined): Limits =>
  Object.fromEntries(LIMIT_KEYS.map((key) => [key, source?.[key] ?? null])) as Limits;

// Copied on assignment, so editing a plan does not silently change existing shops.
export function planSnapshot(plan: PlanRecord) {
  return {
    code: plan.code,
    name: plan.name,
    priceMinor: plan.priceMinor,
    currency: plan.currency,
    interval: plan.interval,
    limits: limitsOf(plan.limits),
    modules: [...plan.modules],
    themes: [...plan.themes],
    removePoweredBy: plan.features?.removePoweredBy === true,
  };
}

// Core + the tenant's vertical + plan modules + overrides.enable − overrides.disable (the design notes).
export function enabledModules(tenant: TenantRecord, sub: SubscriptionRecord): ModuleCode[] {
  const modules = new Set<string>([...CORE_MODULES, ...sub.planSnapshot.modules, ...(tenant.moduleOverrides?.enable ?? [])]);
  const vertical = VERTICAL_MODULE[tenant.vertical];
  if (vertical) modules.add(vertical);
  for (const code of tenant.moduleOverrides?.disable ?? []) modules.delete(code);
  return [...modules] as ModuleCode[];
}

// A trial past trialEndsAt, or a paid period past currentPeriodEnd, makes the shop read-only.
// ponytail: checked on each request; no sweep moves tenant.status yet. Add the trial-expiry sweep
// (the design notes) when the platform admin needs the status in lists.
export function subscriptionUsable(sub: SubscriptionRecord, now = new Date()): boolean {
  if (sub.status === "trialing") return !sub.trialEndsAt || sub.trialEndsAt > now;
  if (sub.status === "active" || sub.status === "past_due") return !sub.currentPeriodEnd || sub.currentPeriodEnd > now;
  return false;
}

export const countProducts = (tenantId: Types.ObjectId) =>
  tenantRepo(Product, tenantId).countDocuments({ status: { $ne: "archived" } });

const countOrdersThisMonth = (tenantId: Types.ObjectId) =>
  tenantRepo(Order, tenantId).countDocuments({ placedAt: { $gte: startOfMonthDhaka() } });

export async function mediaBytes(tenantId: Types.ObjectId): Promise<number> {
  // the design notes: the original plus its WebP variants.
  const variantBytes = ["thumb", "card", "detail"].map((name) => ({ $ifNull: [`$variants.${name}.bytes`, 0] }));
  const [row] = await tenantRepo(Media, tenantId).aggregate([
    { $group: { _id: null, bytes: { $sum: { $add: ["$bytes", ...variantBytes] } } } },
  ]);
  return (row as { bytes?: number } | undefined)?.bytes ?? 0;
}

export async function usage(tenantId: Types.ObjectId, sub: SubscriptionRecord): Promise<Record<LimitKey, LimitUsage>> {
  const [staff, customDomains, products, ordersPerMonth, bytes] = await Promise.all([
    Membership.countDocuments({ tenantId, role: "staff" }),
    Domain.countDocuments({ tenantId, type: "custom" }),
    countProducts(tenantId),
    countOrdersThisMonth(tenantId),
    mediaBytes(tenantId),
  ]);
  const mediaStorageMb = Math.ceil(bytes / 1_048_576);
  const used: Record<LimitKey, number> = { products, staff, ordersPerMonth, mediaStorageMb, customDomains };
  const limits = limitsOf(sub.planSnapshot.limits);
  return Object.fromEntries(LIMIT_KEYS.map((key) => [key, { limit: limits[key], used: used[key] }])) as Record<
    LimitKey,
    LimitUsage
  >;
}

export function assertWithinLimit(sub: SubscriptionRecord, key: LimitKey, used: number): void {
  const limit = limitsOf(sub.planSnapshot.limits)[key];
  if (limit !== null && used >= limit) {
    throw new AppError(403, "PLAN_LIMIT_REACHED", "The shop's plan does not allow more", [
      { path: key, message: `Limit is ${limit}` },
    ]);
  }
}

// Storefront checkout (no membership context): the shop's period must be usable and the monthly
// order limit not reached. Commerce code calls this instead of reading platform models.
export async function assertCanTakeOrder(tenantId: Types.ObjectId): Promise<void> {
  const sub = await Subscription.findOne({ tenantId }).lean<SubscriptionRecord>();
  if (!sub || !subscriptionUsable(sub)) throw new AppError(403, "TENANT_SUSPENDED", "This shop is not taking orders right now");
  assertWithinLimit(sub, "ordersPerMonth", await countOrdersThisMonth(tenantId));
}

// Modules a storefront theme may care about (vertical, add-ons). Core modules are always on.
export async function storefrontModules(tenantId: Types.ObjectId): Promise<string[]> {
  const [tenant, sub] = await Promise.all([
    Tenant.findById(tenantId).lean<TenantRecord>(),
    Subscription.findOne({ tenantId }).lean<SubscriptionRecord>(),
  ]);
  if (!tenant || !sub) return [];
  const core = new Set<string>(CORE_MODULES);
  return enabledModules(tenant, sub).filter((code) => !core.has(code));
}

export function toSubscriptionDto(sub: SubscriptionRecord): SubscriptionDto {
  const snap = sub.planSnapshot;
  return {
    id: String(sub._id),
    tenantId: String(sub.tenantId),
    planId: String(sub.planId),
    planSnapshot: {
      code: snap.code,
      priceMinor: snap.priceMinor,
      currency: snap.currency as CurrencyCode,
      interval: snap.interval as PlanInterval,
      limits: limitsOf(snap.limits),
      modules: snap.modules as ModuleCode[],
    },
    status: sub.status as SubscriptionStatus,
    ...(sub.trialEndsAt ? { trialEndsAt: iso(sub.trialEndsAt) as string } : {}),
    ...(sub.currentPeriodEnd ? { currentPeriodEnd: iso(sub.currentPeriodEnd) as string } : {}),
    ...(sub.cancelAt ? { cancelAt: iso(sub.cancelAt) as string } : {}),
  };
}

export interface SubscriptionPatch {
  reason: string;
  planCode?: string;
  status?: SubscriptionStatus;
  trialEndsAt?: string;
  currentPeriodEnd?: string;
  reapplyPlan?: boolean;
}

const MIRROR: Partial<Record<string, string>> = { trialing: "trial", active: "active", past_due: "past_due" };

// The tenant status that matches a subscription status. Cancelled and expired shops read as past_due.
export const tenantStatusFor = (status: string | undefined): string => (status && MIRROR[status]) || "past_due";

// PATCH /platform/tenants/:tenantId/subscription. No billing provider yet: the platform admin
// sets currentPeriodEnd by hand after a manual payment (PHASE2_the design notes).
export async function updateSubscription(
  req: Request,
  admin: UserRecord,
  tenantId: Types.ObjectId,
  input: SubscriptionPatch,
): Promise<SubscriptionDto> {
  const sub = await Subscription.findOne({ tenantId }).lean<SubscriptionRecord>();
  if (!sub) throw notFound("Subscription not found");
  const set: Record<string, unknown> = {};
  const changes: Change[] = [];
  if (input.planCode || input.reapplyPlan) {
    const plan = await Plan.findOne({ code: input.planCode ?? sub.planSnapshot.code }).lean<PlanRecord>();
    if (!plan) throw new AppError(400, "VALIDATION_FAILED", "Unknown plan", [{ path: "planCode", message: "Unknown plan" }]);
    set.planId = plan._id;
    set.planSnapshot = planSnapshot(plan);
    changes.push({ field: "plan", from: sub.planSnapshot.code, to: plan.code });
  }
  if (input.status) {
    set.status = input.status;
    changes.push({ field: "status", from: sub.status, to: input.status });
  }
  for (const field of ["trialEndsAt", "currentPeriodEnd"] as const) {
    const value = input[field];
    if (value === undefined) continue;
    set[field] = new Date(value);
    changes.push({ field, from: iso(sub[field]) ?? null, to: value });
  }
  const updated = await Subscription.findOneAndUpdate({ tenantId }, { $set: set }, { returnDocument: "after" }).lean<SubscriptionRecord>();
  if (!updated) throw notFound("Subscription not found");
  // The tenant status mirrors the subscription, except a manual suspension or closure.
  const mirror = MIRROR[updated.status];
  if (mirror) {
    await Tenant.updateOne({ _id: tenantId, status: { $in: ["trial", "active", "past_due"] } }, { $set: { status: mirror } });
  }
  await platformAudit(req, actorOf(admin, "platform_admin"), {
    action: "subscription.updated",
    tenantId,
    target: { type: "subscription", id: updated._id },
    reason: input.reason,
    changes,
  });
  return toSubscriptionDto(updated);
}
