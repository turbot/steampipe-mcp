## [0.3.1] - 2026-12-29

### Security

- The `steampipe://status` resource masks every password in the connection string it shows, including a `password` or `sslpassword` parameter. (#46)

## [0.3.0] - 2026-12-16

### Before you upgrade

- The package now states that it needs Node.js 22 or later, the oldest Node.js line still maintained. (#33)
  - Update needs: Use Node.js 22 or later before you update.

### Security

- `steampipe_query` runs one SQL statement per call, and a call with more than one statement gets a clear error instead of an invalid response. (#35)

## [0.2.0] - 2026-12-15

### Before you upgrade

- Requires Node.js 20 or later. Node.js 18 is no longer supported. (#21)
  - Update needs: Use Node.js 20 or later before you update.

### Security

- Updates the MCP SDK from 1.7 to 1.32 and moves six other dependencies to versions that fix known security issues. (#17)

### Improvements

- The npm package now links to its GitHub repository. (#23)

## v0.1.2 [2024-05-19]

_What's new_

* Return safe bigint values as int instead of string
* Include MCP server version in status resource

## v0.1.1 [2025-04-29]

_What's new_

* Improved performance recommendations in steampipe query tool to suggest materialized CTEs
* Simplified JSON output formatting in status responses

## v0.1.0 [2025-04-16]

_What's new_

* Initial version of Steampipe MCP server
* Query cloud infrastructure, SaaS, APIs and more using AI
