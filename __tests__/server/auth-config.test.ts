import clientPromise from "@/db/mongodb";
import { runScout } from "@/util/scout";
import { createSessionToken, verifySessionToken } from "@/util/session";
import { checkAdmin, loginAdmin, rejectListing } from "@app/actions/admin";
import { getCurrentUser, registerUser } from "@app/actions/user-auth";
import { GET } from "@app/api/cron/scout/route";
import { cookies } from "next/headers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/util/scout", () => ({
  runScout: vi.fn().mockResolvedValue({ success: true }),
}));

const store = { get: vi.fn(), set: vi.fn(), delete: vi.fn() };

function withCookie(name: string, value: string) {
  store.get.mockImplementation((n: string) =>
    n === name ? { value } : undefined,
  );
}

const cronRequest = (authorization?: string) =>
  new Request("http://localhost/api/cron/scout", {
    headers: authorization ? { authorization } : {},
  });

describe("auth configuration", () => {
  beforeEach(() => {
    store.get.mockReset();
    store.set.mockReset();
    (cookies as any).mockImplementation(() => store);
    vi.stubEnv("SESSION_SECRET", "test-session-secret");
    vi.stubEnv("ADMIN_PASSWORD", "test-admin-password");
    vi.stubEnv("CRON_SECRET", "test-cron-secret");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("rejects an unsigned admin cookie", async () => {
    withCookie("mobb_admin_token", "true");
    expect(await checkAdmin()).toBe(false);
  });

  it("does not write to the database for an unsigned admin cookie", async () => {
    withCookie("mobb_admin_token", "true");
    const client = await clientPromise;
    const pending = client.db("test-db").collection("pending_listings");
    const res = await rejectListing("64a1b2c3d4e5f60000000000");
    expect(res.success).toBe(false);
    expect(pending.updateOne).not.toHaveBeenCalled();
  });

  it("signs the admin session on password sign-in", async () => {
    expect((await loginAdmin("test-admin-password")).success).toBe(true);
    const [name, token] = store.set.mock.calls[0];
    withCookie(name, token);
    expect(await checkAdmin()).toBe(true);
  });

  it("rejects a wrong password", async () => {
    expect((await loginAdmin("nope")).success).toBe(false);
    expect(store.set).not.toHaveBeenCalled();
  });

  it.each(["ADMIN_PASSWORD", "SESSION_SECRET"])(
    "refuses admin sign-in when %s is unset",
    async (name) => {
      vi.stubEnv(name, "");
      expect((await loginAdmin("test-admin-password")).success).toBe(false);
      expect((await loginAdmin("mobbadmin123")).success).toBe(false);
      expect(store.set).not.toHaveBeenCalled();
    },
  );

  it("does not create an account when sessions cannot be signed", async () => {
    vi.stubEnv("SESSION_SECRET", "");
    const client = await clientPromise;
    const users = client.db("test-db").collection("users");
    const res = await registerUser({
      email: "a@example.com",
      password: "password123",
    });
    expect(res.success).toBe(false);
    expect(users.insertOne).not.toHaveBeenCalled();
  });

  it("ignores sessions signed with another secret", async () => {
    const token = createSessionToken({ id: "1", role: "ADMIN" });
    vi.stubEnv("SESSION_SECRET", "rotated");
    withCookie("mobb_user_session", token);
    expect(await getCurrentUser()).toBeNull();
  });

  it("expires sessions", () => {
    vi.useFakeTimers();
    const token = createSessionToken({ role: "ADMIN" }, 60);
    expect(verifySessionToken(token)).toEqual({ role: "ADMIN" });
    vi.advanceTimersByTime(61_000);
    expect(verifySessionToken(token)).toBeNull();
  });

  it("refuses the scheduled job when CRON_SECRET is unset", async () => {
    vi.stubEnv("CRON_SECRET", "");
    expect((await GET(cronRequest("Bearer "))).status).toBe(401);
    expect((await GET(cronRequest("Bearer undefined"))).status).toBe(401);
    expect(runScout).not.toHaveBeenCalled();
  });

  it("runs the scheduled job only with the right secret", async () => {
    expect((await GET(cronRequest())).status).toBe(401);
    expect(runScout).not.toHaveBeenCalled();
    expect((await GET(cronRequest("Bearer test-cron-secret"))).status).toBe(200);
  });
});
