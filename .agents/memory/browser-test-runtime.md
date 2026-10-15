---
name: Browser test runtime
description: Runtime constraint for repository-owned Playwright browser tests
---

Repository-owned Playwright tests should use the system Chromium executable rather than assuming Playwright's bundled browser cache exists.

**Why:** The workspace provides Chromium at `/repl/tools/bin/chromium`, while installing `@playwright/test` does not download a browser binary.

**How to apply:** Keep the executable path configurable through `CHROMIUM_PATH`, with the workspace path as the local default in Playwright configuration.