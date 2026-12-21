import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

const first = "00000000-0000-4000-8000-000000000001";
const second = "00000000-0000-4000-8000-000000000002";
const v1 = "00000000-0000-4000-8000-000000000003";
const v2 = "00000000-0000-4000-8000-000000000004";

test("migration enforces anonymous denial and per-owner reads and writes", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      create table auth.users(id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      grant usage on schema auth to authenticated;
      insert into auth.users values ('${first}'), ('${second}');
    `);
    await db.exec(
      await readFile(
        new URL(
          "../supabase/migrations/202612210001_app_documents.sql",
          import.meta.url,
        ),
        "utf8",
      ),
    );

    const assume = async (role, user = "") => {
      await db.exec(`set role ${role};`);
      await db.query("select set_config('request.jwt.claim.sub', $1, false)", [
        user,
      ]);
    };
    const insert = (user, value, app = "running-ledger") =>
      db.query("insert into public.app_documents values ($1, $2, $3, $4)", [
        user,
        app,
        v1,
        { value },
      ]);
    const read = () =>
      db.query(
        "select user_id, app_id, data, version from public.app_documents order by app_id",
      );
    const update = (user, expected) =>
      db.query(
        "update public.app_documents set version=$3, data=$4 where user_id=$1 and app_id='running-ledger' and version=$2 returning version",
        [user, expected, v2, { value: "updated" }],
      );

    await assume("authenticated", first);
    await insert(first, "first");
    await insert(first, "weekly", "weekly-life-planner");
    await insert(first, "strength", "strength");
    await assert.rejects(insert(first, "duplicate"), { code: "23505" });
    await assert.rejects(insert(second, "spoofed"), { code: "42501" });
    assert.equal((await update(first, v1)).rows[0].version, v2);
    assert.deepEqual((await update(first, v1)).rows, []);
    assert.deepEqual((await read()).rows, [
      {
        user_id: first,
        app_id: "running-ledger",
        version: v2,
        data: { value: "updated" },
      },
      {
        user_id: first,
        app_id: "strength",
        version: v1,
        data: { value: "strength" },
      },
      {
        user_id: first,
        app_id: "weekly-life-planner",
        version: v1,
        data: { value: "weekly" },
      },
    ]);

    await assume("authenticated", second);
    assert.deepEqual((await read()).rows, []);
    assert.deepEqual((await update(first, v2)).rows, []);
    await insert(second, "second");
    await assert.rejects(
      db.query("update public.app_documents set user_id=$1", [first]),
      { code: "42501" },
    );
    assert.deepEqual(
      (await read()).rows.map((row) => row.user_id),
      [second],
    );

    await assume("anon");
    await assert.rejects(read(), { code: "42501" });
    await assert.rejects(update(first, v2), { code: "42501" });
    await assert.rejects(insert(first, "anonymous"), { code: "42501" });
    await assume("authenticated");
    assert.deepEqual((await read()).rows, []);
    await assert.rejects(insert(first, "missing subject"), { code: "42501" });
  } finally {
    await db.close();
  }
});
