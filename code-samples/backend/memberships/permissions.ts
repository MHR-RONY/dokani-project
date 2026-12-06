// Demonstrates: permission keys per area, where edit implies view, a missing key means no access, and owner-only areas are not keys at all.
// Copied from the production source. Added: this header. References to private design documents and to a payment provider name were reworded. Not runnable on its own.

import type { PermissionKey } from "@dokani/shared-types";

// the design notes. `<area>:edit` includes `<area>:view`. Audit and analytics are view only. The owner-only
// areas (staff, integrations, domains, billing) are never keys: routes check the owner role.
const AREAS = [
  "products",
  "categories",
  "media",
  "inventory",
  "orders",
  "payments",
  "customers",
  "promotions",
  "settings",
  "cms",
  "audit",
  "analytics",
  "reviews",
  "newsletter",
  "preorders",
] as const;

export const PERMISSION_KEYS = AREAS.flatMap((area) =>
  area === "audit" || area === "analytics" ? [`${area}:view`] : [`${area}:view`, `${area}:edit`],
) as [PermissionKey, ...PermissionKey[]];

interface Member {
  role: string;
  permissions: string[];
}

// A missing key means no access. There is no "undefined = full access" default.
export function hasPermission(member: Member, key: PermissionKey): boolean {
  if (member.role === "owner" || member.permissions.includes(key)) return true;
  const [area, level] = key.split(":");
  return level === "view" && member.permissions.includes(`${area}:edit`);
}

export const permissionsOf = (member: Member): PermissionKey[] =>
  member.role === "owner" ? [...PERMISSION_KEYS] : (member.permissions as PermissionKey[]);
