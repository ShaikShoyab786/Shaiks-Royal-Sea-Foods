---
name: Places dropdowns in dialogs
description: Keep Google Places autocomplete suggestions clickable when rendered outside a Radix modal
---

Google Maps' legacy Places autocomplete appends `.pac-container` to `document.body`, outside the Radix dialog content. A modal can therefore display the dropdown while blocking its pointer events, allowing taps to reach the map underneath. Keep the suggestions above the dialog with explicit pointer interaction, and prevent only `.pac-container` interactions from being treated as outside-dialog dismissals.

**Why:** The suggestion list looked visible but taps moved the map pin instead of selecting a place.

**How to apply:** When using legacy Places Autocomplete inside a modal, inspect the actual dropdown's DOM parent and the modal's pointer-event behavior. Preserve normal map input and scope outside-interaction exceptions to the suggestion container.
