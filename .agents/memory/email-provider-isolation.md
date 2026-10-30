---
name: Email provider isolation
description: Provider migration boundary and authenticated Resend sending subdomain for Shaik's Royal Sea Foods.
---

Production email must remain on the working SendGrid integration while Resend is tested only in Replit Preview. The authenticated Resend sending domain is `mail.shaiksroyalseafoods.shop`; the planned Preview sender is `no-reply@mail.shaiksroyalseafoods.shop`.

**Why:** The user wants to test Resend without risking successful production OTP delivery or existing SendGrid DNS and credentials.

**How to apply:** Preserve SendGrid as the published-deployment provider. Select Resend only in the development/Preview environment after the user configures its sender variables. Do not alter production email settings or DNS without explicit approval.
