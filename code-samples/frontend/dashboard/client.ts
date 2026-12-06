// Demonstrates: a typed API client over httpOnly cookies: one shared refresh for many failed calls, one retry, and a typed error with codes and field details.
// Copied from the production source. Added: this header. References to private design documents and to a payment provider name were reworded. Not runnable on its own.

import type { ApiResponse, ErrorCode, FieldError } from "@dokani/shared-types";

// The API's codes, plus one for "the request never got an answer".
export type ClientErrorCode = ErrorCode | "NETWORK_ERROR";

export class ApiError extends Error {
  readonly status: number;
  readonly code: ClientErrorCode;
  readonly details: FieldError[];

  constructor(status: number, code: ClientErrorCode, message: string, details: FieldError[] = []) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const isApiError = (error: unknown, code?: ClientErrorCode): error is ApiError =>
  error instanceof ApiError && (code === undefined || error.code === code);

type Query = Record<string, string | number | boolean | undefined>;

export interface RequestOptions {
  body?: unknown;
  query?: Query;
  signal?: AbortSignal;
  /** Login and other auth screens: a 401 is an answer, so no refresh and no redirect. */
  anonymous?: boolean;
}

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface ApiClientOptions {
  fetch?: typeof fetch;
  baseUrl?: string;
  /** Called once the refresh attempt has failed. The browser client sends the user to /login. */
  onUnauthenticated?: () => void;
}

const REFRESH_PATH = "/auth/refresh";

function queryString(query: Query | undefined): string {
  if (!query) return "";
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) if (value !== undefined) params.set(key, String(value));
  const s = params.toString();
  return s ? `?${s}` : "";
}

// Same-origin /api/v1 with the httpOnly session cookies. Tokens never touch JS or storage.
export function createApiClient({ fetch: doFetch = (...args) => fetch(...args), baseUrl = "/api/v1", onUnauthenticated = () => {} }: ApiClientOptions = {}) {
  async function send<T>(method: Method, path: string, opts: RequestOptions): Promise<T> {
    const hasBody = opts.body !== undefined;
    let res: Response;
    try {
      res = await doFetch(`${baseUrl}${path}${queryString(opts.query)}`, {
        method,
        credentials: "include",
        cache: "no-store",
        headers: hasBody ? { Accept: "application/json", "Content-Type": "application/json" } : { Accept: "application/json" },
        ...(hasBody ? { body: JSON.stringify(opts.body) } : {}),
        ...(opts.signal ? { signal: opts.signal } : {}),
      });
    } catch (error) {
      if ((error as { name?: string } | null)?.name === "AbortError") throw error;
      throw new ApiError(0, "NETWORK_ERROR", "Could not reach the server. Check your connection and try again.");
    }
    const body = (await res.json().catch(() => null)) as ApiResponse<T> | null;
    if (body && typeof body === "object" && typeof body.success === "boolean") {
      if (body.success) return body.data;
      const { code, message, details } = body.error;
      throw new ApiError(res.status, code, message, details ?? []);
    }
    // A proxy error page or an empty body: no envelope to read.
    throw new ApiError(res.status, "INTERNAL_ERROR", res.ok ? "Unexpected response from the server" : `Server error (${res.status})`);
  }

  // One refresh for every request that hit the same expired access cookie.
  let refreshing: Promise<boolean> | null = null;
  function refresh(): Promise<boolean> {
    refreshing ??= send<unknown>("POST", REFRESH_PATH, {})
      .then(
        () => true,
        () => false,
      )
      .finally(() => {
        refreshing = null;
      });
    return refreshing;
  }

  async function request<T>(method: Method, path: string, opts: RequestOptions = {}): Promise<T> {
    try {
      return await send<T>(method, path, opts);
    } catch (error) {
      if (opts.anonymous || path === REFRESH_PATH || !isApiError(error, "UNAUTHENTICATED")) throw error;
      if (!(await refresh())) {
        onUnauthenticated();
        throw error;
      }
    }
    try {
      return await send<T>(method, path, opts);
    } catch (error) {
      if (isApiError(error, "UNAUTHENTICATED")) onUnauthenticated();
      throw error;
    }
  }

  return {
    get: <T>(path: string, opts?: Omit<RequestOptions, "body">) => request<T>("GET", path, opts),
    post: <T>(path: string, opts?: RequestOptions) => request<T>("POST", path, opts),
    put: <T>(path: string, opts?: RequestOptions) => request<T>("PUT", path, opts),
    patch: <T>(path: string, opts?: RequestOptions) => request<T>("PATCH", path, opts),
    del: <T>(path: string, opts?: Omit<RequestOptions, "body">) => request<T>("DELETE", path, opts),
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
