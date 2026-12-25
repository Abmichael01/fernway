import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

let mockedHeaders: Headers | null = null;
vi.mock("next/headers", () => ({
  headers: async () => {
    if (!mockedHeaders) throw new Error("Outside request scope");
    return mockedHeaders;
  },
}));

const {
  fetchSharpToolzApi,
  getSharpToolzApiBases,
  isInternalApiBase,
  resolveClientIpFromHeaders,
} = await import("./sharptoolz-api");

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  mockedHeaders = null;
});

describe("getSharpToolzApiBases", () => {
  it("prioritizes internal Docker Swarm service before public Cloudflare URL in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SHARPTOOLZ_INTERNAL_API_URL", "");
    vi.stubEnv("SHARPTOOLZ_API_URL", "https://api.sharptoolz.com/api");

    expect(getSharpToolzApiBases()).toEqual([
      "http://sharptoolz-backend-gc5ukq:8000/api",
      "https://api.sharptoolz.com/api",
    ]);
  });

  it("honors explicit SHARPTOOLZ_INTERNAL_API_URL override first", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SHARPTOOLZ_INTERNAL_API_URL", "http://custom-backend:8000");
    vi.stubEnv("SHARPTOOLZ_API_URL", "https://api.sharptoolz.com");

    expect(getSharpToolzApiBases()).toEqual([
      "http://custom-backend:8000/api",
      "https://api.sharptoolz.com/api",
    ]);
  });
});

describe("isInternalApiBase", () => {
  it("identifies private/Swarm HTTP endpoints and excludes public HTTPS endpoints", () => {
    expect(isInternalApiBase("http://sharptoolz-backend-gc5ukq:8000/api")).toBe(true);
    expect(isInternalApiBase("http://127.0.0.1:8000/api")).toBe(true);
    expect(isInternalApiBase("http://10.0.1.199:8000/api")).toBe(true);
    expect(isInternalApiBase("https://api.sharptoolz.com/api")).toBe(false);
  });
});

describe("resolveClientIpFromHeaders", () => {
  it("uses the authoritative last X-Forwarded-For hop and rejects spoofed leading entries or fake CF headers", () => {
    const directSpoof = new Headers({
      "x-forwarded-for": "1.1.1.1, 102.89.45.12",
      "cf-connecting-ip": "8.8.8.8",
    });
    expect(resolveClientIpFromHeaders(directSpoof)).toBe("102.89.45.12");
  });

  it("trusts CF-Connecting-IP when the last hop is a verified Cloudflare edge", () => {
    const viaCloudflare = new Headers({
      "x-forwarded-for": "198.51.100.10, 172.70.1.5",
      "cf-connecting-ip": "198.51.100.10",
    });
    expect(resolveClientIpFromHeaders(viaCloudflare)).toBe("198.51.100.10");
  });
});

describe("fetchSharpToolzApi", () => {
  it("forwards X-Forwarded-Proto and verified client headers to internal bases and falls back on ip_blocked", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SHARPTOOLZ_INTERNAL_API_URL", "http://sharptoolz-backend-gc5ukq:8000/api");
    vi.stubEnv("SHARPTOOLZ_API_URL", "https://api.sharptoolz.com/api");

    mockedHeaders = new Headers({
      "x-forwarded-for": "102.89.45.12, 172.70.1.5",
      "cf-connecting-ip": "102.89.45.12",
    });

    const calls: Array<{ url: string; headers: Headers }> = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      const hdrs = new Headers(init?.headers);
      calls.push({ url, headers: hdrs });
      if (url.startsWith("http://sharptoolz-backend-gc5ukq:8000")) {
        return new Response(JSON.stringify({ code: "ip_blocked", detail: "Blocked" }), {
          status: 403,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    const res = await fetchSharpToolzApi("/fernway/client/auth/login/", { method: "POST" });
    expect(res.status).toBe(200);
    expect(calls).toHaveLength(2);

    // Internal Swarm base receives HTTPS proto + forwarded client identity
    expect(calls[0].headers.get("x-forwarded-proto")).toBe("https");
    expect(calls[0].headers.get("x-forwarded-for")).toBe("102.89.45.12, 172.70.1.5");
    expect(calls[0].headers.get("cf-connecting-ip")).toBe("102.89.45.12");

    // External HTTPS base does not receive synthetic internal proxy headers
    expect(calls[1].headers.get("x-forwarded-proto")).toBeNull();
  });
});
