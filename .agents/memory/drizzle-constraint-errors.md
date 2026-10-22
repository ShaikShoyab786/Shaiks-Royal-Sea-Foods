---
name: Drizzle PostgreSQL constraint errors
description: Mapping PostgreSQL constraint violations surfaced through Drizzle
---

Drizzle's PostgreSQL adapter may wrap database errors in one or more `cause` properties. When converting a known constraint violation into an API response, inspect the cause chain and match both the SQLSTATE and named constraint; do not treat every unique violation alike.

**Why:** The integration test showed a PostgreSQL unique-violation error nested under a query wrapper, so checking only the top-level error returned a 500 instead of the expected conflict response.

**How to apply:** Use this when an API route needs to translate a specific database constraint violation into a user-facing result.
