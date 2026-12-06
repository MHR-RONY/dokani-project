// Demonstrates: the checks every dashboard request passes, in a fixed order: login, membership of THIS shop, shop and subscription state, enabled module, owner-only, permission. An unknown shop answers 404, never 403.
// Copied from the production source. Added: this header. References to private design documents and to a payment provider name were reworded. Not runnable on its own.

import type { Request, RequestHandler } from "express";
import type { Types } from "mongoose";
import type { ModuleCode, PermissionKey, SupportSession } from "@dokani/shared-types";
import { actorOf, audit } from "../lib/audit.ts";
import { AppError, tenantNotFound, unauthenticated } from "../lib/errors.ts";
import { toObjectId } from "../lib/http.ts";
import { supportAccess } from "../modules/auth/support.access.ts";
import { Membership, type MembershipRecord } from "../modules/memberships/membership.model.ts";
import { hasPermission, permissionsOf } from "../modules/memberships/permissions.ts";
import { Subscription, type SubscriptionRecord } from "../modules/subscriptions/subscription.model.ts";
import { enabledModules, subscriptionUsable } from "../modules/subscriptions/subscriptions.service.ts";
import { Tenant, type TenantRecord } from "../modules/tenants/tenant.model.ts";
import type { UserRecord } from "../modules/users/user.model.ts";
import { loadAuth } from "./auth.ts";

// the design notes step 7.
export interface TenantCtx {
  tenantId: Types.ObjectId;
  tenant: TenantRecord;
  user: UserRecord;
  membership: MembershipRecord;
  subscription: SubscriptionRecord;
  modules: ModuleCode[];
  permissions: PermissionKey[];
  /** Set only for a platform admin in a read-only support session (no real membership). */
  supportSession?: SupportSession;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      tenantCtx?: TenantCtx;
    }
  }
}

export interface MemberRule {
  permission?: PermissionKey;
  owner?: boolean;
  module?: ModuleCode;
  // Lets this one write through when the trial or paid period has ended (billing/plan: that is when
  // an owner most needs to ask for a plan). A manually suspended shop is still blocked.
  allowExpired?: boolean;
}

const READS = new Set(["GET", "HEAD"]);

// Every /admin/tenants/:tenantId route, in the order of the design notes. The membership is
// read on every request (not cached), so removing a staff member takes effect at once. The tenant
// comes only from :tenantId checked against the membership, never from the body, query or host.
export function member(rule: MemberRule = {}): RequestHandler {
  return async (req, _res, next) => {
    const auth = await loadAuth(req);
    if (!auth) throw unauthenticated();
    const tenantId = toObjectId(req.params.tenantId);
    if (!tenantId) throw tenantNotFound();
    const [membership, tenant, subscription] = await Promise.all([
      Membership.findOne({ tenantId, userId: auth.user._id, status: "active" }).lean<MembershipRecord>(),
      Tenant.findById(tenantId).lean<TenantRecord>(),
      Subscription.findOne({ tenantId }).lean<SubscriptionRecord>(),
    ]);
    // No membership: only a platform admin with an open support session for exactly this shop gets in
    // (read-only, audited; support.access.ts). A real membership always wins and skips this call.
    const support = membership || !tenant || !subscription ? null : await supportAccess(req, auth, tenant, rule);
    const seat = membership ?? support?.membership;
    // 404, not 403: the API never confirms that another shop's id exists.
    if (!seat || !tenant || !subscription || tenant.status === "provisioning" || tenant.status === "closed") {
      throw tenantNotFound();
    }
    // A suspended shop, or one whose trial or paid period has ended, is read-only.
    // ponytail: billing routes are not built yet; let them through here when they are.
    if (!READS.has(req.method)) {
      if (tenant.status === "suspended") throw new AppError(403, "TENANT_SUSPENDED", "This shop is suspended");
      if (!rule.allowExpired && !subscriptionUsable(subscription)) {
        throw new AppError(403, "TENANT_SUSPENDED", "The shop's trial or paid period has ended");
      }
    }
    const modules = enabledModules(tenant, subscription);
    if (rule.module && !modules.includes(rule.module)) {
      throw new AppError(403, "MODULE_DISABLED", "This module is not enabled for the shop");
    }
    if (rule.owner && seat.role !== "owner") throw new AppError(403, "OWNER_ONLY", "Only the shop owner can do this");
    if (rule.permission && !hasPermission(seat, rule.permission)) {
      await audit(req, tenantId, actorOf(auth.user), {
        action: "auth.denied",
        note: `${req.method} ${req.originalUrl.split("?")[0]} needs ${rule.permission}`,
        success: false,
      });
      throw new AppError(403, "PERMISSION_DENIED", "You do not have access to this");
    }
    req.auth = auth;
    req.tenantCtx = {
      tenantId,
      tenant,
      user: auth.user,
      membership: seat,
      subscription,
      modules,
      permissions: permissionsOf(seat),
      ...(support ? { supportSession: support.supportSession } : {}),
    };
    next();
  };
}

export function ctxOf(req: Request): TenantCtx {
  if (!req.tenantCtx) throw unauthenticated();
  return req.tenantCtx;
}
