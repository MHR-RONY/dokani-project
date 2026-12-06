// Demonstrates: host normalisation on the storefront side, matching the API rules.
// Copied from the production source. Added: this header. References to private design documents and to a payment provider name were reworded. Not runnable on its own.

// Host normalization, same rules as apps/api/src/lib/host.ts (the design notes step 2):
// lowercase, no port, no trailing dot, IDN to punycode. Null for IP literals, empty or too long hosts.
const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;

export function normalizeHost(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const host = raw.trim().toLowerCase();
  if (host.startsWith("[")) return null; // IPv6 literal
  const bare = host.replace(/:\d+$/, "").replace(/\.$/, "");
  if (bare === "" || bare.length > 253 || IPV4.test(bare)) return null;
  // `new URL` would read "a@shop.com" as "shop.com", so URL syntax characters are refused first.
  if (/[\s:/@?#\\%]/.test(bare)) return null;
  let ascii: string;
  try {
    ascii = new URL(`http://${bare}`).hostname; // WHATWG URL does the punycode conversion
  } catch {
    return null;
  }
  return ascii === "" || ascii.length > 253 || ascii !== ascii.replace(/[^a-z0-9.-]/g, "") ? null : ascii;
}

/** Tenant ids are Mongo ObjectIds. Anything else in the /_sites segment is not a tenant. */
export const TENANT_ID = /^[a-f0-9]{24}$/;
