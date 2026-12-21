# Threat model

This file says what Steampipe MCP protects, what can reach it, where trust changes and which control holds each boundary. A control is listed only where the code does it today. A gap is listed as a gap, with its issue.

## What this server is

A local process that an AI assistant starts over stdio. It has five tools (`steampipe_query`, `steampipe_table_list`, `steampipe_table_show`, `steampipe_plugin_list`, `steampipe_plugin_show`), one resource (`steampipe://status`) and a prompt. Each tool runs SQL on a Steampipe database through one connection pool. The database is a local Steampipe service or a remote one such as a Turbot Pipes workspace. The server holds no cloud credentials of its own: Steampipe's plugins hold them.

## Assets

| Asset | Why it matters |
|---|---|
| The user's cloud and SaaS data, read through Steampipe | Everything a query returns goes into the model's context, and from there to the model provider. |
| The database connection string and its password | It is the key to the database, and for Turbot Pipes to the workspace. |
| The database itself | A write, or a statement that runs for long, would change or load the user's Steampipe service. |

## Outside inputs

| Input | Who controls it |
|---|---|
| SQL and tool arguments (`sql`, `schema`, `filter`, `name`) | The model. It may have read attacker-controlled text in cloud data (a resource name, a tag, a description) and been steered by it, so treat these as untrusted. |
| Rows and error text from the database | The database and, through plugins, whoever writes to the user's cloud accounts. The server passes them to the model unchanged. |
| The connection string: the first command-line argument, else `STEAMPIPE_MCP_WORKSPACE_DATABASE`, else a local default | The user, in the assistant's config. Trusted. |
| `STEAMPIPE_MCP_LOG_LEVEL` | The user. Trusted. |

## Boundaries and controls

### 1. Model to database

The model can send any SQL it likes. The server does not parse it.

- **Control:** `DatabaseService.executeQuery` (`src/services/database.ts`) runs every call as one statement, on the extended query protocol, inside `BEGIN TRANSACTION READ ONLY`. Postgres refuses a write to a table, a temporary table or a view in that transaction. The extended protocol takes one statement, so a `COMMIT`, `ROLLBACK` or `SET TRANSACTION READ WRITE` stacked before a write is refused as a second statement. A statement sent on its own that tries to turn read-only off does not carry over to the next call. `test/read-only.test.mjs` replays each of these against a real Postgres.
- **Control:** `steampipe_table_list`, `steampipe_table_show` and `steampipe_plugin_show` pass `schema`, `filter` and `name` as bound parameters (`$1`, `$2`). They never join them into the SQL text.
- **Limit:** the database role is the real limit on what can be read and done. The server does not narrow it. A query can read every table the role can read. A read-only transaction stops writes to tables, not every side effect: a role with superuser or file-write rights can still write a file on the database host with one `COPY ... TO` statement. Connect with an ordinary role, never a superuser.
- **Limit:** a read-only transaction does not stop a long or costly read. The server sets `statement_timeout` of 120 seconds with one `SET` on the connection that checks the pool, not on every pooled connection, and a query can change it for its own connection with `SET statement_timeout`. It sets no row or size limit on a result.
- **Limit:** the server does not ask the user before it runs a query. Per-call approval is the assistant's.

### 2. Server to the database

- **Control:** the pool opens its connections with the connection string as given. A `sslmode` of `require`, `verify-ca` or `verify-full` turns on certificate verification in the server's TLS options.
- **Gap:** when the connection string has no `sslmode`, the server encrypts but accepts any certificate (`rejectUnauthorized: false`). That suits a local Steampipe service with a self-signed certificate. It also applies to a remote host, so someone on the path could present their own certificate and read the password and the data. Tracked in #43.
- **Limit:** the password is in the connection string, in the assistant's config file and in the process arguments when it is given as an argument. Anyone who can read either has it. The server does not store it elsewhere.

### 3. Server to the model's context

What the server returns, the model reads, and the model's provider may keep.

- **Control:** `DatabaseService.sanitizeConnectionString` replaces the password with `****` in the connection errors the tools return and in the debug log.
- **Gap:** the `steampipe://status` resource returns the connection string unchanged, password included, so reading it gives the password to the model. Tracked in #42.
- **Gap:** the same helper masks only the password in the URL's userinfo. A password given as a query parameter (`?password=`) is left as it is. Also tracked in #42.
- **Limit:** query results are not filtered. A secret that sits in a table the role can read (a tag, an environment value, a plugin's config column) is returned to the model like any other row.
- **Limit:** the server returns database error text as given. It does not remove values from it.

### 4. The model's view of the data

Text in rows is data. The server cannot tell it from an instruction, and the model can follow one. The limit this places on the damage is boundary 1: the model can write no table through this server, and it can read only what the role can read. It can put data it read into its own next tool call, its answer or any other tool the assistant gives it. The assistant and the user hold that boundary, not this server.

### 5. Logs

- **Control:** logs go to stderr, never to stdout, which carries the protocol. The default level is `info`: it logs that a connection string was given, never its value.
- **Limit:** at the `debug` level the server logs the raw error from a failed connection. Use `debug` only on a machine you trust.

## Not covered here

- The security of Steampipe, its plugins and the cloud credentials they use.
- The assistant that starts this server and the model behind it.
- The npm package's supply chain. Releases go through the repo's Shipyard workflow.

## Keeping this current

Change this file in the same PR as a change to any control above, and in the PR that closes #42 or #43 move that item from a gap to a control.
