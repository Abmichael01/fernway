import "server-only";
import { BlockList, isIP } from "node:net";
import { headers } from "next/headers";

const LOCAL_DJANGO_PORTS = ["8137", "8000", "8003"] as const;
const DEFAULT_PROD_INTERNAL_API = "http://sharptoolz-backend-gc5ukq:8000/api";
const DEFAULT_TIMEOUT_MS = 15_000;

const CLOUDFLARE_EDGES = (() => {
  const list = new BlockList();
  for (const cidr of [
    "173.245.48.0/20",
    "103.21.244.0/22",
    "103.22.200.0/22",
    "103.31.4.0/22",
    "141.101.64.0/18",
    "108.162.192.0/18",
    "190.93.240.0/20",
    "188.114.96.0/20",
    "197.234.240.0/22",
    "198.41.128.0/17",
    "162.158.0.0/15",
    "104.16.0.0/13",
    "104.24.0.0/14",
    "172.64.0.0/13",
    "131.0.72.0/22",
  ]) {
    const [addr, prefix] = cidr.split("/");
    list.addSubnet(addr, Number(prefix), "ipv4");
  }
  for (const cidr of [
    "2400:cb00::/32",
    "2606:4700::/32",
    "2803:f800::/32",
    "2405:b500::/32",
    "2405:8100::/32",
    "2a06:98c0::/29",
    "2c0f:f248::/32",
  ]) {
    const [addr, prefix] = cidr.split("/");
    list.addSubnet(addr, Number(prefix), "ipv6");
  }
  return list;
})();

function normalizeApiBase(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  return trimmed.endsWith("/api") ? trimmed : `${trimmed}/api`;
}

function validIp(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const candidate = raw.trim();
  return isIP(candidate) !== 0 ? candidate : null;
}

function isCloudflareIp(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return CLOUDFLARE_EDGES.check(ip, "ipv4");
  if (family === 6) return CLOUDFLARE_EDGES.check(ip, "ipv6");
  return false;
}

/**
 * Resolves the authoritative client IP from proxy headers without trusting
 * client-spoofed leading X-Forwarded-For entries. Traefik appends the TCP peer
 * last; CF-Connecting-IP is honored only when that peer is a Cloudflare edge.
 */
export function resolveClientIpFromHeaders(hdrs: Pick<Headers, "get">): string {
  const forwarded = hdrs.get("x-forwarded-for") || "";
  const parts = forwarded
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  const lastHop = validIp(parts.at(-1));
  const cfClient = validIp(hdrs.get("cf-connecting-ip"));

  if (lastHop && isCloudflareIp(lastHop) && cfClient) {
    return cfClient;
  }
  if (lastHop) {
    return lastHop;
  }
  return "local";
}

/**
 * True when an API base points to a private/local/Docker-Swarm HTTP upstream
 * where internal proxy headers (`X-Forwarded-Proto: https`, `X-Forwarded-For`)
 * should be forwarded directly to Django's TrustedProxyMiddleware.
 */
export function isInternalApiBase(apiBase: string): boolean {
  try {
    const parsed = new URL(apiBase);
    if (parsed.protocol !== "http:") return false;
    const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    if (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      !host.includes(".") ||
      host.endsWith(".internal") ||
      host.endsWith(".local")
    ) {
      return true;
    }
    if (/^10\.\d+\.\d+\.\d+$/.test(host) || /^192\.168\.\d+\.\d+$/.test(host)) {
      return true;
    }
    const m172 = /^172\.(\d+)\.\d+\.\d+$/.exec(host);
    if (m172) {
      const second = Number(m172[1]);
      return second >= 16 && second <= 31;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Returns ordered SharpToolz Django API base URLs (ending in `/api`).
 * - In production, tries `SHARPTOOLZ_INTERNAL_API_URL` (defaulting to the internal
 *   Dokploy Docker Swarm service `http://sharptoolz-backend-gc5ukq:8000/api`) FIRST
 *   so server-to-server requests stay on the private network instead of hairpinning
 *   through Cloudflare from the host's public IP, then falls back to `SHARPTOOLZ_API_URL`.
 * - In local development, falls back to local Django ports when unset.
 */
export function getSharpToolzApiBases(): string[] {
  const bases: string[] = [];
  const addCsv = (raw: string) => {
    for (const part of raw.split(",")) {
      const normalized = normalizeApiBase(part);
      if (normalized && !bases.includes(normalized)) {
        bases.push(normalized);
      }
    }
  };

  addCsv(process.env.SHARPTOOLZ_INTERNAL_API_URL || "");
  if (
    process.env.NODE_ENV === "production" &&
    bases.length === 0 &&
    process.env.SHARPTOOLZ_DISABLE_INTERNAL_API !== "true"
  ) {
    bases.push(DEFAULT_PROD_INTERNAL_API);
  }

  addCsv(process.env.SHARPTOOLZ_API_URL || process.env.NEXT_PUBLIC_SHARPTOOLZ_API_URL || "");

  if (process.env.NODE_ENV !== "production" || bases.length === 0) {
    for (const port of LOCAL_DJANGO_PORTS) {
      const localUrl = `http://127.0.0.1:${port}/api`;
      if (!bases.includes(localUrl)) {
        bases.push(localUrl);
      }
    }
  }

  return bases;
}

async function readIncomingHeaders(): Promise<Headers | null> {
  try {
    return new Headers(await headers());
  } catch {
    return null;
  }
}

async function isRetryableGatewayBlock(res: Response): Promise<boolean> {
  if (res.status === 502 || res.status === 503 || res.status === 504) {
    return true;
  }
  if (res.status !== 403) {
    return false;
  }
  const contentType = (res.headers.get("content-type") || "").toLowerCase();
  if (contentType.includes("text/html")) {
    return true;
  }
  try {
    const body = (await res.clone().json()) as { code?: string };
    return body?.code === "ip_blocked";
  } catch {
    return false;
  }
}

export interface SharpToolzFetchInit extends RequestInit {
  timeoutMs?: number;
}

/**
 * Calls a SharpToolz Django `/api<path>` endpoint across configured API bases,
 * preferring internal Docker Swarm communication and forwarding verified proxy
 * headers so Django's TrustedProxyMiddleware & SECURE_SSL_REDIRECT work cleanly.
 */
export async function fetchSharpToolzApi(path: string, init: SharpToolzFetchInit = {}): Promise<Response> {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const bases = getSharpToolzApiBases();
  const incoming = await readIncomingHeaders();
  const { timeoutMs = DEFAULT_TIMEOUT_MS, ...restInit } = init;

  let lastResponse: Response | null = null;
  let lastError: unknown = null;

  for (let idx = 0; idx < bases.length; idx += 1) {
    const apiBase = bases[idx];
    const reqHeaders = new Headers(restInit.headers);

    if (isInternalApiBase(apiBase)) {
      if (!reqHeaders.has("x-forwarded-proto")) {
        reqHeaders.set("X-Forwarded-Proto", "https");
      }
      if (incoming) {
        const xff = incoming.get("x-forwarded-for");
        const cfIp = incoming.get("cf-connecting-ip");
        if (xff && !reqHeaders.has("x-forwarded-for")) {
          reqHeaders.set("X-Forwarded-For", xff);
        }
        if (cfIp && !reqHeaders.has("cf-connecting-ip")) {
          reqHeaders.set("CF-Connecting-IP", cfIp);
        }
      }
    }

    try {
      const res = await fetch(`${apiBase}${normalizedPath}`, {
        ...restInit,
        headers: reqHeaders,
        cache: restInit.cache ?? "no-store",
        signal: restInit.signal ?? AbortSignal.timeout(timeoutMs),
      });

      const hasMoreBases = idx < bases.length - 1;
      if (hasMoreBases && (await isRetryableGatewayBlock(res))) {
        lastResponse = res;
        continue;
      }
      return res;
    } catch (error) {
      lastError = error;
    }
  }

  if (lastResponse) {
    return lastResponse;
  }
  throw lastError instanceof Error ? lastError : new Error("SharpToolz API is unreachable.");
}
