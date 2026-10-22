---
name: Google Maps authorization failures
description: Why checkout must handle Google Maps key and billing errors separately from script/network loading failures
---

Google Maps JavaScript API authorization failures can occur even when the API script finishes loading. The script's `load` event alone does not prove that a map is authorized to render.

**Why:** A billing/key authorization error displayed by Google did not reject the script-loading promise, so the checkout's Maps-unavailable fallback stayed hidden.

**How to apply:** When checkout depends on Google Maps, handle the `gm_authFailure` callback as well as script load errors, and keep a safe location-confirmation path available when authorization fails.
