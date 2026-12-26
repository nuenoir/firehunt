import { createECDH, randomBytes } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { PgHarness, pgError } from "./testing/pgHarness";

const mocks = vi.hoisted(() => ({
  sendNotification: vi.fn(),
  authenticate: vi.fn(),
  getAdminClient: vi.fn(),
}));
vi.mock("web-push", async (original) => ({
  ...(await original<typeof import("web-push")>()),
  sendNotification: mocks.sendNotification,
}));
vi.mock("@/lib/server/auth", () => ({ authenticate: mocks.authenticate }));
vi.mock("@/lib/server/admin", () => ({ getAdminClient: mocks.getAdminClient }));
import { DELETE, GET, POST } from "@/app/api/push/route";
import { getPushKeys, isPushEndpoint, parseDevice, sendPush } from "./push";
import { sendDigest } from "./sendDigest";

/** A tiny in-memory stand-in for the two tables, with the few calls the code makes. */
function fakeAdmin() {
  const tables: Record<string, Record<string, unknown>[]> = { push_keys: [], push_devices: [] };
  const client = {
    from: (name: string) => {
      const filters: [string, unknown][] = [];
      let mode: "read" | "delete" = "read";
      const match = (r: Record<string, unknown>) => filters.every(([k, v]) => r[k] === v);
      const run = () => {
        const hit = tables[name].filter(match);
        if (mode === "delete") tables[name] = tables[name].filter((r) => !match(r));
        return { data: hit, error: null };
      };
      const query = {
        select: () => query,
        delete: () => ((mode = "delete"), query),
        eq: (k: string, v: unknown) => (filters.push([k, v]), query),
        maybeSingle: async () => ({ data: run().data[0] ?? null, error: null }),
        insert: async (row: Record<string, unknown>) => {
          if (tables[name].some((r) => r.id === row.id)) return { error: { message: "duplicate" } };
          tables[name].push(row);
          return { error: null };
        },
        upsert: async (row: Record<string, unknown>) => {
          tables[name] = [...tables[name].filter((r) => r.endpoint !== row.endpoint), row];
          return { error: null };
        },
        then: (done: (v: unknown) => unknown) => Promise.resolve(run()).then(done),
      };
      return query;
    },
  } as unknown as SupabaseClient;
  return { client, tables };
}

const key = () => {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return ecdh.getPublicKey("base64url");
};
const subscription = (n = 1) => ({
  endpoint: `https://fcm.googleapis.com/fcm/send/device-${n}`,
  expirationTime: null,
  keys: { p256dh: key(), auth: randomBytes(16).toString("base64url") },
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("migration 006", () => {
  let pg: PgHarness;
  beforeAll(async () => {
    pg = await PgHarness.createMigrated();
  });
  afterAll(() => pg.close());

  it("is safe to re-run, and only the server can use the tables", async () => {
    await pg.applyMigration("006_push.sql");
    const owner = await pg.createUser();
    const service = pg.asService();
    await service.query("insert into push_keys (public_key, private_key) values ('a', 'b')");
    await service.query(
      `insert into push_devices (endpoint, user_id, p256dh, auth) values ('e', '${owner}', 'p', 'a')`,
    );
    expect((await pgError(service.query("insert into push_keys (id, public_key, private_key) values (2, 'a', 'b')"))).code).toBe("23514");
    for (const s of [pg.asUser(owner), pg.asAnon()]) {
      for (const table of ["push_keys", "push_devices"]) {
        expect((await pgError(s.query(`select * from ${table}`))).code).toBe("42501");
        expect((await pgError(s.query(`delete from ${table}`))).code).toBe("42501");
      }
    }
  });
});

describe("which addresses the server will call", () => {
  it("accepts the real push services and nothing else", () => {
    for (const good of [
      "https://fcm.googleapis.com/fcm/send/x",
      "https://web.push.apple.com/x",
      "https://updates.push.services.mozilla.com/wpush/v2/x",
      "https://sg2p.notify.windows.com/w/?token=x",
    ]) expect(isPushEndpoint(good), good).toBe(true);
    for (const bad of [
      "http://fcm.googleapis.com/x",
      "https://fcm.googleapis.com.evil.test/x",
      "https://evilpush.apple.com/x",
      "https://fcm.googleapis.com:8443/x",
      "https://user@fcm.googleapis.com/x",
      "https://169.254.169.254/x",
      "https://storage.googleapis.com/x",
      "",
      null,
    ]) expect(isPushEndpoint(bad), String(bad)).toBe(false);
  });

  it("refuses malformed device keys", () => {
    const good = subscription();
    expect(parseDevice(good)).not.toBeNull();
    expect(parseDevice(null)).toBeNull();
    expect(parseDevice({ ...good, keys: {} })).toBeNull();
    expect(parseDevice({ ...good, keys: { ...good.keys, auth: "<x>" } })).toBeNull();
  });
});

describe("sending", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.sendNotification.mockResolvedValue({ statusCode: 201 });
  });

  const withDevices = (count: number) => {
    const db = fakeAdmin();
    for (let i = 1; i <= count; i++) {
      const s = subscription(i);
      db.tables.push_devices.push({ endpoint: s.endpoint, ...s.keys, user_id: "owner" });
    }
    return db;
  };
  const note = { title: "T", body: "B" };

  it("creates one key pair and keeps using it", async () => {
    const { client, tables } = fakeAdmin();
    const [a, b] = await Promise.all([getPushKeys(client), getPushKeys(client)]);
    expect(a).toEqual(b);
    expect(tables.push_keys).toHaveLength(1);
  });

  it("notifies the owner's devices only", async () => {
    const { client, tables } = withDevices(2);
    tables.push_devices.push({ endpoint: "https://fcm.googleapis.com/other", user_id: "someone" });
    expect(await sendPush(client, "owner", note)).toEqual({ ok: true, detail: "Notified 2 of 2 device(s)" });
    expect(mocks.sendNotification).toHaveBeenCalledTimes(2);
  });

  it("forgets a device that has gone, but keeps one that failed for another reason", async () => {
    const { client, tables } = withDevices(3);
    mocks.sendNotification.mockImplementation(async (s: { endpoint: string }) => {
      if (s.endpoint.endsWith("1")) throw Object.assign(new Error(), { statusCode: 410 });
      if (s.endpoint.endsWith("2")) throw Object.assign(new Error(), { statusCode: 500 });
    });
    const result = await sendPush(client, "owner", note);
    expect(result.ok).toBe(true);
    expect(result.detail).toContain("Notified 1 of 3");
    expect(tables.push_devices.map((d) => String(d.endpoint).slice(-1))).toEqual(["2", "3"]);
  });

  it("uses WhatsApp only when no device could be reached, and keeps both reasons", async () => {
    vi.stubEnv("CALLMEBOT_PHONE", "61400000000");
    vi.stubEnv("CALLMEBOT_APIKEY", "123456");
    const fetch = vi.fn(async () => new Response("You have 0 messages left. Message not sent"));
    vi.stubGlobal("fetch", fetch);
    const text = "FireHunt daily update\n\nSaved jobs: 5\n\nOpen your board: https://x.test";

    expect((await sendDigest(withDevices(1).client, "owner", text)).ok).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
    expect(JSON.parse(mocks.sendNotification.mock.calls[0][1])).toEqual({
      title: "FireHunt daily update",
      body: "Saved jobs: 5",
    });

    const refused = await sendDigest(withDevices(0).client, "owner", text);
    expect(refused.ok).toBe(false);
    expect(refused.detail).toContain("0 messages left");
    expect(refused.detail).toContain("No device has notifications on");
  });
});

describe("/api/push", () => {
  let db: ReturnType<typeof fakeAdmin>;
  beforeEach(() => {
    vi.resetAllMocks();
    db = fakeAdmin();
    vi.stubEnv("OWNER_USER_ID", "owner");
    mocks.getAdminClient.mockReturnValue(db.client);
    mocks.authenticate.mockResolvedValue({ user: { id: "owner" } });
    mocks.sendNotification.mockResolvedValue({ statusCode: 201 });
  });
  const req = (method: string, body?: unknown) =>
    new Request("https://x.test/api/push", { method, body: body === undefined ? undefined : JSON.stringify(body) });

  it("refuses everyone but the owner", async () => {
    mocks.authenticate.mockResolvedValue({ user: { id: "someone" } });
    for (const res of [await GET(req("GET")), await POST(req("POST", subscription())), await DELETE(req("DELETE", subscription()))]) {
      expect(res.status).toBe(403);
    }
    expect(db.tables).toEqual({ push_keys: [], push_devices: [] });
  });

  it("never gives out the private key", async () => {
    const body = await (await GET(req("GET"))).json();
    expect(Object.keys(body)).toEqual(["publicKey"]);
    expect(body.publicKey).toBe(db.tables.push_keys[0].public_key);
  });

  it("turns a device on with a first message, checks in quietly, and turns it off", async () => {
    const device = subscription();
    expect(await (await POST(req("POST", { ...device, hello: true }))).json()).toMatchObject({ sent: true });
    expect(await (await POST(req("POST", device))).json()).toEqual({ saved: true });
    expect(mocks.sendNotification).toHaveBeenCalledTimes(1);
    expect(db.tables.push_devices).toHaveLength(1);
    await DELETE(req("DELETE", { endpoint: device.endpoint }));
    expect(db.tables.push_devices).toEqual([]);
  });

  it("refuses bad input and an eleventh device", async () => {
    expect((await POST(req("POST", { endpoint: "https://evil.test" }))).status).toBe(400);
    for (let i = 1; i <= 10; i++) expect((await POST(req("POST", subscription(i)))).status).toBe(200);
    expect((await POST(req("POST", subscription(11)))).status).toBe(409);
  });
});
