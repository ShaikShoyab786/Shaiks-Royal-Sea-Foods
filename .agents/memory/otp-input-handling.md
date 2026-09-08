---
name: OTP input handling
description: Why OTP entry uses a native uncontrolled input instead of the shared form controller
---

OTP entry should remain a native uncontrolled input whose value is read from `FormData` at submission.

**Why:** In a real mobile browser, the prior controlled form binding received focus and was the topmost clickable element but discarded all keyboard-entered digits. Replacing it with native input state restored typing, paste, and one-time-code behavior.

**How to apply:** When changing customer or executive OTP screens, preserve native input ownership and validate the submitted `FormData` value. Verify mobile click-and-type behavior before introducing another form controller.