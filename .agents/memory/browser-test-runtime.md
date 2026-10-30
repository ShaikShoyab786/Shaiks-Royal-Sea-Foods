---
name: Browser test runtime
description: Runtime constraint for repository-owned Playwright browser tests
---

Repository-owned Playwright tests should use the system Chromium executable rather than assuming Playwright's bundled browser cache exists. Start the web artifact workflow first; the checkout suite targets its local port.

**Why:** The workspace provides Chromium at `/repl/tools/bin/chromium`, while installing `@playwright/test` does not download a browser binary.

**How to apply:** Keep the executable path configurable through `CHROMIUM_PATH`, with the workspace path as the local default in Playwright configuration. Start `artifacts/shaiks-royal-seafoods: web` before running the checkout suite.

Headless Chromium in this workspace does not expose `BarcodeDetector`; QR image checks need a JavaScript QR decoder rather than relying on that browser API.

**Why:** QR verification in headless mode returned no BarcodeDetector support, so a visual or generated-input check alone was not enough to confirm the encoded destination.

**How to apply:** Decode the final QR image pixels in a browser canvas and compare the decoded value with the intended URL.

Responsive pages may keep both desktop and mobile controls in the DOM, so exact text matches can be ambiguous even when only one variant is visible.

**Why:** Mobile navigation badges and cart item quantities shared the same text, causing strict Playwright locators to match multiple elements.

**How to apply:** Scope exact-text assertions to the relevant visible component or use a semantic locator anchored to the item being verified.