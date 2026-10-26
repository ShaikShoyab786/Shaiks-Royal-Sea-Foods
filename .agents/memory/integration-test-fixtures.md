---
name: Integration-test fixture isolation
description: Avoid collisions in database-backed integration tests when earlier runs leave fixture records behind.
---

Database integration tests should generate unique, valid phone values for each fixture rather than reusing fixed phone numbers. A failed or interrupted test can leave records behind, making otherwise independent reruns fail on uniqueness constraints.

**Why:** Repeated order-workflow runs collided with fixed phone values already present in the development database, masking later assertions.

**How to apply:** Generate test-only phone numbers from each fixture's random identifier, convert them to digits, and keep them valid for the application's input validation.
