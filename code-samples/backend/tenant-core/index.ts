// Demonstrates: the whole public surface of the tenant package is four names.
// Copied from the production source. Added: this header. References to private design documents and to a payment provider name were reworded. Not runnable on its own.

export { tenantPlugin, hasTenant, crossTenant, TenantScopeError } from "./plugin.ts";
export { tenantRepo, type TenantRepo } from "./repo.ts";
