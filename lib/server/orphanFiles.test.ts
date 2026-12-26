import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { removeOrphanFiles } from "./orphanFiles";
import { PgHarness, pgError } from "./testing/pgHarness";

describe("migration 005", () => {
  let pg: PgHarness;
  beforeAll(async () => {
    pg = await PgHarness.createMigrated();
  });
  afterAll(() => pg.close());

  it("lists only old files with no CV record, and only for the server", async () => {
    await pg.applyMigration("005_orphan_files.sql"); // re-running is safe
    const user = await pg.createUser();
    const id = "11111111-1111-4111-8111-111111111111";
    await pg.admin("insert into cvs (id, user_id, name, path) values ($1::uuid, $2::uuid, 'a.pdf', $3)", [id, user, `${user}/${id}`]);
    const file = (name: string, age: string, bucket = "cvs") =>
      pg.admin("insert into storage.objects (bucket_id, name, created_at) values ($1, $2, now() - $3::interval)", [bucket, name, age]);
    await pg.admin("insert into storage.buckets (id, name) values ('other', 'other')");
    await file(`${user}/${id}`, "9 days"); // in use
    await file(`${user}/stray`, "9 days"); // abandoned
    await file(`${user}/fresh`, "1 hour"); // may still be uploading
    await file("x/y", "9 days", "other"); // not a CV file

    const sql = "select path from orphan_cv_files()";
    expect(await pg.asService().query(sql).catch((e) => e.message)).toEqual([{ path: `${user}/stray` }]);
    expect((await pgError(pg.asUser(user).query(sql))).code).toBe("42501");
    expect((await pgError(pg.asAnon().query(sql))).code).toBe("42501");
  });
});

describe("removeOrphanFiles", () => {
  const client = (rpc: unknown, remove = vi.fn()) =>
    ({ rpc: async () => rpc, storage: { from: () => ({ remove }) } }) as unknown as SupabaseClient;

  it("removes exactly the files the database named", async () => {
    const remove = vi.fn(async () => ({ data: [{}, {}], error: null }));
    expect(await removeOrphanFiles(client({ data: [{ path: "u/1" }, { path: "u/2" }], error: null }, remove))).toBe(2);
    expect(remove).toHaveBeenCalledWith(["u/1", "u/2"]);
  });

  it("removes nothing when the list is empty or could not be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const remove = vi.fn();
    expect(await removeOrphanFiles(client({ data: [], error: null }, remove))).toBe(0);
    expect(await removeOrphanFiles(client({ data: null, error: { message: "down" } }, remove))).toBe(0);
    expect(remove).not.toHaveBeenCalled();
  });
});
