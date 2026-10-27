---
name: Google Places search behavior
description: Preserve local Vijayawada relevance and clickable suggestions in address dialogs
---

Customer address search should prioritize Vijayawada localities and named businesses while retaining India-wide results; use a soft geographic bias, not a strict location restriction. Google Maps' legacy Places autocomplete appends `.pac-container` to `document.body`, outside the Radix dialog content. A modal can therefore display the dropdown while blocking its pointer events, allowing taps to reach the map underneath. Keep the suggestions above the dialog with explicit pointer interaction, and prevent only `.pac-container` interactions from being treated as outside-dialog dismissals.

**Why:** Local address search previously lacked a Vijayawada bias and excluded business/landmark results; separately, the visible suggestion list could fail to receive taps in a modal.

**How to apply:** Keep the country restriction to India, bias without strict bounds, and avoid geocode-only types when customers need shops, masjids, apartments, hospitals, and other named locations. When using legacy Places Autocomplete inside a modal, inspect the dropdown's DOM parent and modal pointer-event behavior. Preserve normal map input and scope outside-interaction exceptions to the suggestion container.
