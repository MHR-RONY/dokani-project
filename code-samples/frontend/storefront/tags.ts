// Demonstrates: cache tags that always carry the tenant id, built through one validated function and checked again by the revalidate route.
// Copied from the production source. Added: this header. References to private design documents and to a payment provider name were reworded. Not runnable on its own.

// Next.js cache tags, always scoped to one tenant (the design notes).
export type ListTag = "settings" | "nav" | "categories" | "products" | "pages" | "cms" | "all";
export type ItemTag = "category" | "product" | "page";

const LIST = "settings|nav|categories|products|pages|cms|all";
const ITEM = "category|product|page";
// Ids are ObjectIds; page and category keys are slugs.
const KEY = "[a-z0-9][a-z0-9-]{0,99}";
const VALID = new RegExp(`^tenant:[a-f0-9]{24}:(?:(?:${LIST})|(?:${ITEM}):${KEY})$`);

export function tenantTag(tenantId: string, kind: ListTag): string;
export function tenantTag(tenantId: string, kind: ItemTag, key: string): string;
export function tenantTag(tenantId: string, kind: ListTag | ItemTag, key?: string): string {
  const tag = key === undefined ? `tenant:${tenantId}:${kind}` : `tenant:${tenantId}:${kind}:${key}`;
  if (!VALID.test(tag)) throw new Error(`invalid cache tag: ${tag}`);
  return tag;
}

/** True only for a tag this app itself produces. Used by the revalidate route as its whitelist. */
export const isTenantTag = (tag: unknown): tag is string => typeof tag === "string" && VALID.test(tag);
