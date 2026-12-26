// Runs the real 004 migration on a real Postgres, and checks the daily route records
// what the WhatsApp relay said.

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { recordDigest } from "./digestLog";
import { PgHarness, pgError } from "./testing/pgHarness";

const mocks = vi.hoisted(() => ({ getAdminClient: vi.fn() }));
vi.mock("@/lib/server/admin", () => ({ getAdminClient: mocks.getAdminClient }));
import { GET } from "@/app/api/cron/digest/route";

describe("migration 004", () => {
  let pg: PgHarness;
  beforeAll(async () => {
    pg = await PgHarness.createMigrated();
  });
  afterAll(() => pg.close());

  it("is safe to re-run, and only the server can use the table", async () => {
    await pg.applyMigration("004_digest_log.sql");
    const insert = "insert into digest_log (source, ok, detail) values ('daily', false, 'x')";
    await pg.asService().query(insert);
    expect(await pg.asService().query("select ok, detail from digest_log")).toEqual([
      { ok: false, detail: "x" },
    ]);
    const user = pg.asUser(await pg.createUser());
    for (const s of [user, pg.asAnon()]) {
      expect((await pgError(s.query("select * from digest_log"))).code).toBe("42501");
      expect((await pgError(s.query(insert))).code).toBe("42501");
    }
  });
});

/** Just enough of the Supabase client for the route, remembering what was inserted. */
function fakeAdmin(insertError: { message: string } | null = null) {
  const inserted: unknown[] = [];
  const client = {
    rpc: async () => ({ data: [], error: null }),
    from: () => ({
      select: () => ({ eq: async () => ({ data: [], error: null }) }),
      insert: async (row: unknown) => {
        inserted.push(row);
        return { error: insertError };
      },
      delete: () => ({ lt: async () => ({ error: null }) }),
    }),
  } as unknown as SupabaseClient;
  return { client, inserted };
}

describe("recording the daily digest", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const run = async (reply: string) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("CRON_SECRET", "s");
    vi.stubEnv("OWNER_USER_ID", "owner");
    vi.stubEnv("CALLMEBOT_PHONE", "61400000000");
    vi.stubEnv("CALLMEBOT_APIKEY", "123456");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(reply)));
    const { client, inserted } = fakeAdmin();
    mocks.getAdminClient.mockReturnValue(client);
    const res = await GET(
      new Request("https://x.test/api/cron/digest", { headers: { authorization: "Bearer s" } }),
    );
    return { status: res.status, inserted };
  };

  it("saves the relay's reason and fails the run when the message is refused", async () => {
    const { status, inserted } = await run("APIKey is invalid");
    expect(status).toBe(502);
    expect(inserted).toEqual([
      { source: "daily", ok: false, detail: "HTTP 200: APIKey is invalid | No device has notifications on" },
    ]);
  });

  it("saves a success too", async () => {
    const { status, inserted } = await run("Message queued.");
    expect(status).toBe(200);
    expect(inserted).toEqual([{ source: "daily", ok: true, detail: "Message queued." }]);
  });

  it("never throws when the log cannot be saved", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { client } = fakeAdmin({ message: "no table" });
    await expect(recordDigest(client, "button", { ok: true, detail: "" })).resolves.toBeUndefined();
  });
});
