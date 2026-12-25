import { afterEach, describe, expect, it, vi } from "vitest";
import { signInSchema } from "@/schemas/auth";

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  headers: async () => {
    throw new Error("Outside request scope");
  },
}));

const createDjangoSessionMock = vi.fn(async () => {});
const createSessionMock = vi.fn(async () => {});

vi.mock("@/server/auth/session", () => ({
  createDjangoSession: createDjangoSessionMock,
  createSession: createSessionMock,
}));

vi.mock("@/server/db/client", () => ({
  db: () => {
    throw new Error("Local PostgreSQL offline in production");
  },
}));

const { clearThrottle, signIn } = await import("./auth");
const { HttpError } = await import("@/server/http");

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  createDjangoSessionMock.mockClear();
  createSessionMock.mockClear();
  clearThrottle("198.51.100.42|friend@lindenwaybank.com");
});

describe("signInSchema", () => {
  it("accepts 4+ character passwords created in SharpToolz and rejects <4 character passwords", () => {
    expect(
      signInSchema.safeParse({ email: "friend@lindenwaybank.com", password: "pass" }).success,
    ).toBe(true);
    expect(
      signInSchema.safeParse({ email: "friend@lindenwaybank.com", password: "abc" }).success,
    ).toBe(false);
  });
});

describe("signIn upstream state machine", () => {
  it("signs the customer in when SharpToolz returns 200", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SHARPTOOLZ_INTERNAL_API_URL", "http://sharptoolz-backend-gc5ukq:8000/api");
    vi.stubEnv("SHARPTOOLZ_API_URL", "");

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          token: "tok-123456",
          user: {
            id: "970fed68-9335-4441-b5e8-58f22e58a9f5",
            email: "friend@lindenwaybank.com",
            first_name: "Muhammed",
            last_name: "Salihu",
            theme: "emerald-forest",
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const user = await signIn("Friend@LindenwayBank.com", "pass", "198.51.100.42", "Vitest");
    expect(user.email).toBe("friend@lindenwaybank.com");
    expect(createDjangoSessionMock).toHaveBeenCalledWith("tok-123456");
  });

  it("reports 401 credential mismatch only when SharpToolz actually returns 401", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SHARPTOOLZ_INTERNAL_API_URL", "http://sharptoolz-backend-gc5ukq:8000/api");
    vi.stubEnv("SHARPTOOLZ_API_URL", "");

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ detail: "Invalid email or password." }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      }),
    );

    await expect(
      signIn("friend@lindenwaybank.com", "wrongpass", "198.51.100.42"),
    ).rejects.toMatchObject({
      status: 401,
      message: "That email and password don't match.",
    });
  });

  it("surfaces 503 service unavailable instead of wrong-password when upstream returns 403 or 502", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SHARPTOOLZ_INTERNAL_API_URL", "http://sharptoolz-backend-gc5ukq:8000/api");
    vi.stubEnv("SHARPTOOLZ_API_URL", "");

    for (const status of [403, 502]) {
      vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
        new Response(JSON.stringify({ detail: "Access denied.", code: "ip_blocked" }), {
          status,
          headers: { "Content-Type": "application/json" },
        }),
      );

      try {
        await signIn("friend@lindenwaybank.com", "correctpass", "198.51.100.42");
        expect.unreachable("Expected HttpError");
      } catch (err) {
        expect(err).toBeInstanceOf(HttpError);
        expect((err as InstanceType<typeof HttpError>).status).toBe(503);
        expect((err as InstanceType<typeof HttpError>).message).not.toContain("password");
      }
    }
  });

  it("preserves 429 rate-limit responses from SharpToolz", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SHARPTOOLZ_INTERNAL_API_URL", "http://sharptoolz-backend-gc5ukq:8000/api");
    vi.stubEnv("SHARPTOOLZ_API_URL", "");

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ detail: "Request was throttled." }), {
        status: 429,
        headers: { "Content-Type": "application/json" },
      }),
    );

    await expect(
      signIn("friend@lindenwaybank.com", "correctpass", "198.51.100.42"),
    ).rejects.toMatchObject({
      status: 429,
    });
  });
});
