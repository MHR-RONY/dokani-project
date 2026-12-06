// Demonstrates: the same permission rule as the API, used only to hide buttons. The API checks every request again.
// Copied from the production source. Added: this header. References to private design documents and to a payment provider name were reworded. Not runnable on its own.

import type { MembershipRole, ModuleCode, PermissionKey, TenantContext } from "@dokani/shared-types";

// What the dashboard knows about the signed-in member, from GET /admin/tenants/:id/context.
export interface Access {
  role: MembershipRole;
  permissions: readonly string[];
  modules: readonly ModuleCode[];
}

// "owner" marks owner-only areas (staff, integrations, domains, billing). They are never keys.
export type Requirement = PermissionKey | "owner";

// the design notes, same rule as apps/api permissions.ts: the owner has every key, edit implies
// view, a missing key means no access. UX only; the API checks every request again.
export function can(access: Access, key: Requirement): boolean {
  if (access.role === "owner") return true;
  if (key === "owner") return false;
  if (access.permissions.includes(key)) return true;
  const [area, level] = key.split(":");
  return level === "view" && access.permissions.includes(`${area}:edit`);
}

// The owner cannot open a module the plan does not include either.
export const hasModule = (access: Access, module: ModuleCode): boolean => access.modules.includes(module);

// Same rule as apps/api member() + subscriptionUsable(): a suspended shop, or one whose trial or
// paid period has ended, takes reads only. The dashboard hides write buttons; the API refuses them.
export function isReadOnly(context: Pick<TenantContext, "tenant" | "subscription">, now = Date.now()): boolean {
  const { tenant, subscription: sub } = context;
  if (tenant.status === "suspended") return true;
  const before = (iso: string | undefined) => !iso || Date.parse(iso) > now;
  if (sub.status === "trialing") return !before(sub.trialEndsAt);
  if (sub.status === "active" || sub.status === "past_due") return !before(sub.currentPeriodEnd);
  return true;
}
