# Agent reporting and CRM API: implementation proposal

Status: first read-only slice implemented. Existing endpoints and permissions remain authoritative.

Nyra's dashboard is one consumer of CRM data. Agents and integrations need the same underlying business data and report definitions through MCP and an HTTP API, without deriving reports from the dashboard's HTML.

## Current state

- `/api/mcp` authenticates revocable, user-bound MCP keys. Its generic object tools discover fields and read paginated records with object and field access checks.
- The generic catalog covers registered built-in objects and, after admin review, custom object types and records.
- Dashboard and report queries in `lib/data` produce useful aggregates, but are not a general external reporting interface and do not themselves apply MCP object and field policies.
- `/api/v1/query` exposes the shared object reader and grouped counts with MCP keys. It is read-only and does not yet cover every CRM data model or reporting operation.

## Proposed structure

1. Put discoverable, permission-aware CRM reads in an application service shared by MCP and the HTTP API. Resolve the active actor and current permissions on every request. Apply record, object and field access before filtering, aggregation or serialization. Exclude credentials and provider secrets.
2. Include built-in objects, custom fields, custom object types and their relationships. Expose schema discovery and bounded, stable pagination so clients can enumerate available data without guessing its structure.
3. Define a reporting query contract on top of the same authorized data: explicit object, fields, filters, grouping and supported aggregates. Validate inputs against the visible schema; avoid accepting arbitrary SQL. Return structured results and enough metadata to explain filters, aggregation and pagination.
4. Expose the same operations through MCP tools and a versioned HTTP API. Keep transport authentication and error formatting at the boundary, and business rules and authorization in shared services.
5. Make dashboard reports consume the shared definitions where practical, so a report has consistent meaning across the UI, MCP and API. Preserve current dashboard behavior during migration.

## Decisions before building external access

- Existing MCP keys now also authenticate the read-only HTTP API; the same object and field restrictions apply.
- Whether the initial API includes writes, and which operations and scopes are supported.
- Initial report results are ephemeral structured data for external agents and integrations.
- How broad access to records should be for each role and how API permissions relate to existing MCP-specific object and field settings.

## Verification

Exercise both transports with an isolated database: active and revoked credentials, current role changes, hidden objects and fields, ownership restrictions, custom types and relationships, filter and aggregate authorization, pagination, empty results and invalid inputs. Compare equivalent UI, API and MCP results under the same permissions. Add public API documentation when behavior is implemented; publish the docs separately when the corresponding code reaches main.
