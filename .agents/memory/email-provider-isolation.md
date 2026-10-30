---
name: Email provider isolation
description: Provider migration boundary and authenticated Resend sending subdomain for Shaik's Royal Sea Foods.
---

The authenticated Resend sending domain is `mail.shaiksroyalseafoods.shop`, and the sender `no-reply@mail.shaiksroyalseafoods.shop` has successfully delivered a Preview customer OTP. SendGrid remains the default provider; Preview and Production can be configured independently to use Resend with `OTP_EMAIL_PROVIDER=resend`.

**Why:** Resend has passed a real Preview delivery test, but the user wants the live Production app to remain on SendGrid until they explicitly change Production configuration and redeploy.

**How to apply:** Missing or invalid `OTP_EMAIL_PROVIDER` must resolve to SendGrid in every environment. Keep `OTP_FROM_EMAIL` for SendGrid and `RESEND_FROM_EMAIL` for Resend. Do not change Production secrets or publish without explicit approval; preserve SendGrid code, connector access, and DNS during staged migration.
