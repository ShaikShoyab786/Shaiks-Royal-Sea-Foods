---
name: App Storage sidecar authentication
description: Replit App Storage signing and media delivery behavior for this workspace.
---

Use Replit's App Storage sidecar at `127.0.0.1:1106` to sign upload and delete URLs; a plain `new Storage()` client using default credentials failed to find ADC in this workspace. Upload file bytes directly from the browser to the signed URL, then serve public app media through a narrowly scoped API route.

**Why:** A direct browser upload and public media read succeeded through the sidecar, while the default Google SDK signer failed because no ADC was available.

**How to apply:** For image or audio uploads in the seafood app, keep the API limited to authenticated metadata/signing and use the sidecar-backed object storage service; never stream the file through the API.
