// steampipe_query must stay read-only: a query can never end the read-only
// transaction and write. These tests run the built server (dist/) against a real
// Postgres, PGlite, served on a local port.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { DatabaseService } from "../dist/services/database.js";

const serverEntry = fileURLToPath(new URL("../dist/index.js", import.meta.url));

let pglite;
let server;
let connectionString;

before(async () => {
  pglite = await PGlite.create();
  // PGlite is one database session. With one connection allowed, a new connection is
  // reset while the last one is still closing, so allow two. Each test still runs its
  // statements on one connection, one after the other.
  server = new PGLiteSocketServer({ db: pglite, host: "127.0.0.1", port: 0, maxConnections: 2 });
  await server.start();
  connectionString = `postgresql://postgres@${server.getServerConn()}/postgres?sslmode=disable`;
});

after(async () => {
  await server.stop();
  await pglite.close();
});

async function withDatabase(fn) {
  const db = DatabaseService.getInstance();
  db.setConfig({ connectionString });
  try {
    return await fn(db);
  } finally {
    await db.close();
  }
}

async function tableExists(db, name) {
  const [row] = await db.executeQuery("select to_regclass($1) is not null as found", [name]);
  return row.found;
}

test("a single write statement is refused", async () => {
  await withDatabase(async (db) => {
    await assert.rejects(
      db.executeQuery("create table public.single_write(x int)"),
      /read-only transaction/
    );
    assert.equal(await tableExists(db, "public.single_write"), false);
  });
});

test("a COMMIT before a write cannot end the read-only transaction", async () => {
  await withDatabase(async (db) => {
    for (const sql of [
      "commit; create table public.after_commit(x int)",
      "rollback; create table public.after_commit(x int)",
      "end; begin; create table public.after_commit(x int); commit",
    ]) {
      await assert.rejects(db.executeQuery(sql), /one SQL statement per call/, sql);
    }
    assert.equal(await tableExists(db, "public.after_commit"), false);
  });
});

test("one statement cannot turn read-only off for the next call on the same connection", async () => {
  const firstStatements = [
    "set transaction read write",
    "set default_transaction_read_only = off",
    "set session characteristics as transaction read write",
    "select set_config('default_transaction_read_only', 'off', false)",
    "commit",
  ];
  await withDatabase(async (db) => {
    for (const first of firstStatements) {
      // The first call may succeed or fail. Either way the next call must stay read-only.
      await db.executeQuery(first).catch(() => {});
      await assert.rejects(
        db.executeQuery("create table public.next_call(x int)"),
        /read-only transaction/,
        first
      );
    }
    assert.equal(await tableExists(db, "public.next_call"), false);
  });
});

test("a DO block cannot write or leave the read-only transaction", async () => {
  await withDatabase(async (db) => {
    for (const sql of [
      "do $$ begin create table public.from_do(x int); end $$",
      "do $$ begin set transaction read write; create table public.from_do(x int); end $$",
      "do $$ begin commit; create table public.from_do(x int); end $$",
    ]) {
      await assert.rejects(db.executeQuery(sql), Error, sql);
    }
    assert.equal(await tableExists(db, "public.from_do"), false);
  });
});

test("temporary tables and views cannot be created", async () => {
  await withDatabase(async (db) => {
    for (const sql of [
      "create temp table temp_write(x int)",
      "create temp view temp_view as select 1 as a",
    ]) {
      await assert.rejects(db.executeQuery(sql), /read-only transaction/, sql);
    }
    assert.equal(await tableExists(db, "pg_temp.temp_write"), false);
    assert.equal(await tableExists(db, "pg_temp.temp_view"), false);
  });
});

test("two read statements in one call are refused with a clear message", async () => {
  await withDatabase(async (db) => {
    await assert.rejects(
      db.executeQuery("select 1 as a; select 2 as b"),
      /Send one SQL statement per call/
    );
  });
});

test("single statements return the same rows as before", async () => {
  const cases = [
    ["select 1 as a", [{ a: 1 }]],
    ["select 1 as a;", [{ a: 1 }]],
    ["select 1 as a;;", [{ a: 1 }]],
    ["-- a comment\nselect 1 as a", [{ a: 1 }]],
    ["with x as (select 1 as a) select * from x", [{ a: 1 }]],
    ["select $$a;b$$ as s, '$1' as t, 'x;y' as u", [{ s: "a;b", t: "$1", u: "x;y" }]],
    [`select '{"a":1}'::jsonb ? 'a' as has_a`, [{ has_a: true }]],
  ];
  await withDatabase(async (db) => {
    for (const [sql, rows] of cases) {
      assert.deepEqual(await db.executeQuery(sql), rows, sql);
    }
  });
});

test("over MCP stdio, steampipe_query refuses a stacked write and sends a valid error", async () => {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [serverEntry, connectionString],
    env: { ...process.env, STEAMPIPE_MCP_LOG_LEVEL: "silent" },
    stderr: "ignore",
  });
  const client = new Client({ name: "read-only-test", version: "0.0.0" });
  await client.connect(transport);
  try {
    const write = await client.callTool({
      name: "steampipe_query",
      arguments: { sql: "commit; create table public.over_stdio(x int)" },
    });
    assert.equal(write.isError, true);
    assert.match(write.content[0].text, /Send one SQL statement per call/);

    const read = await client.callTool({
      name: "steampipe_query",
      arguments: { sql: "select to_regclass('public.over_stdio') is not null as found" },
    });
    assert.equal(read.isError, false);
    assert.deepEqual(JSON.parse(read.content[0].text), [{ found: false }]);
  } finally {
    await client.close();
  }
});
