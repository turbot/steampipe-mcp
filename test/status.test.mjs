// The status resource shows the connection string, so it must never show a password:
// not the one in the user info, and not one given as a connection-string parameter.
// These tests run the built server (dist/). Reading the status resource opens no
// database connection, so the strings point at a closed local port.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { DatabaseService } from "../dist/services/database.js";
import { resource as statusResource } from "../dist/resources/status.js";

const serverEntry = fileURLToPath(new URL("../dist/index.js", import.meta.url));

async function statusFor(connectionString) {
  const db = DatabaseService.getInstance();
  db.setConfig({ connectionString });
  const { contents } = await statusResource.handler(db);
  return contents[0].text;
}

test("over MCP stdio, the status resource never contains the configured password", async () => {
  const secrets = ["userinfo-secret-1", "param-secret-2", "ssl-secret-3"];
  const connectionString =
    `postgresql://steampipe:${secrets[0]}@127.0.0.1:1/steampipe` +
    `?sslmode=disable&password=${secrets[1]}&sslpassword=${secrets[2]}`;
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [serverEntry, connectionString],
    env: { ...process.env, STEAMPIPE_MCP_LOG_LEVEL: "silent" },
    stderr: "ignore",
  });
  const client = new Client({ name: "status-test", version: "0.0.0" });
  await client.connect(transport);
  try {
    const result = await client.readResource({ uri: "steampipe://status" });
    const text = result.contents[0].text;
    for (const secret of secrets) {
      assert.ok(!text.includes(secret), `status shows the password ${secret}: ${text}`);
    }
    assert.equal(
      JSON.parse(text).connection_string,
      "postgresql://steampipe:****@127.0.0.1:1/steampipe?sslmode=disable&password=****&sslpassword=****"
    );
  } finally {
    await client.close();
  }
});

test("a password given only as a parameter is masked, whatever form its name takes", async () => {
  const cases = [
    "postgresql://steampipe@127.0.0.1:1/steampipe?password=only-param-secret",
    "postgresql://steampipe@127.0.0.1:1/steampipe?pass%77ord=only-param-secret",
    "postgresql://steampipe@127.0.0.1:1/steampipe?sslmode=require&PASSWORD=only-param-secret",
  ];
  for (const connectionString of cases) {
    const text = await statusFor(connectionString);
    assert.ok(!text.includes("only-param-secret"), `${connectionString} -> ${text}`);
    assert.match(JSON.parse(text).connection_string, /=\*\*\*\*$/, connectionString);
  }
});

test("a string that is not a URL still has its passwords masked", async () => {
  const text = await statusFor("host=127.0.0.1 port=1 user=steampipe password='kv secret' dbname=steampipe");
  assert.ok(!text.includes("kv secret"), text);
  assert.equal(
    JSON.parse(text).connection_string,
    "host=127.0.0.1 port=1 user=steampipe password=**** dbname=steampipe"
  );
});

test("a connection string with no password is shown unchanged", async () => {
  for (const connectionString of [
    "postgresql://steampipe@localhost:9193/steampipe",
    "postgresql://steampipe@127.0.0.1:1/steampipe?sslmode=disable&options=-c%20search_path%3Daws",
  ]) {
    const status = JSON.parse(await statusFor(connectionString));
    assert.equal(status.connection_string, connectionString);
    assert.equal(status.status, "disconnected");
  }
});
