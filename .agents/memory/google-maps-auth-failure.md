---
name: Google Maps authorization and Routes setup
description: Handle browser Maps authorization errors and keep server-side road routing credentials separate
---

Google Maps JavaScript API authorization failures can occur even when the API script finishes loading. The script's `load` event alone does not prove that a map is authorized to render.

**Why:** A billing/key authorization error displayed by Google did not reject the script-loading promise, so the checkout's Maps-unavailable fallback stayed hidden.

**How to apply:** When checkout depends on Google Maps, handle the `gm_authFailure` callback as well as script load errors, and keep a safe location-confirmation path available when authorization fails.

For road-distance pricing, use a separate server-side key restricted to Routes API; do not reuse or expose the browser Maps key. This app's Preview road-distance flow was confirmed working after Routes API and billing were enabled for the user's Google Cloud project.

**Why:** A successful browser Maps load does not validate server-side Routes API access, and the user confirmed the separate-key Preview setup works.

**How to apply:** Keep browser Maps/Places credentials in client configuration and Routes credentials in server secrets. Verify the actual route service before relying on it in checkout.
