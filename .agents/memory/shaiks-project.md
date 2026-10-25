---
name: Shaiks Royal Sea Foods
description: Full-stack frozen seafood delivery app for Vijayawada — 3 portals (customer, admin, executive), Express API + React frontend
---

## Architecture
- `artifacts/api-server` — Express 5 API, port 8080, routes mounted at `/api/*`
- `artifacts/shaiks-royal-seafoods` — React/Vite frontend, Vite proxies `/api` → `localhost:8080`
- `lib/db` — Drizzle ORM + PostgreSQL schemas (users, otps, products, timeslots, orders, orderItems)
- `lib/api-client-react` — Orval-generated React Query hooks, uses `setAuthTokenGetter` from `custom-fetch.ts`
- `lib/api-zod` — Orval-generated Zod schemas

## Authentication decision
Customer and field-executive login uses verified email OTP through SendGrid while preserving custom JWT sessions. Phone is an unverified delivery/contact field; admin login remains separate.

**Why:** Email avoids Indian DLT onboarding and SMS verification costs. SendGrid's verified single-sender option supports customer delivery without requiring a custom domain.

**How to apply:** New customer and executive identity work should treat normalized email as the verified login identifier and never infer account ownership from a submitted phone number.

## Notification preferences
- The user wants alerts to work in the background or when the portal is closed, with each account controlling its own notification, sound, and vibration settings.
- The user also wants notifications enabled by default and admins to manage uploaded sound effects and event-to-sound assignments for admin, customer, and delivery-person roles.
- **Why:** These are the requested notification defaults and centralized sound-management scope.
- **How to apply:** Keep individual notification/sound/vibration controls per account while letting admins manage shared sound assets and assignments; explain that background sound and vibration depend on browser and device support.

## Order workflow
- Orders stay pending until admin confirmation. Executive acceptance changes the order to assigned/packed; the trip remains unstarted until the executive starts that specific order. Starting a trip changes it to out for delivery and notifies both customer and admins. Executive rejection is visible only to admins and leaves the order confirmed for another offer; admin rejection uses a customer-visible reason.
- Generate a unique delivery code at order creation. Registered customers see it on their order tracking page; admins see it on admin-created order details, including phone-only orders. Never expose the delivery code to executives. For pre-existing legacy orders without a code, allow a one-time generation fallback.
- For COD, the executive must verify the customer’s order-specific code before the app allows cash confirmation and delivery completion. Each order is verified independently, including multiple orders for one customer/address. Customer login/registration OTP remains email-based.
- Admin-created delivery orders may omit email and must not create or link an account by phone alone. Revenue-only manual sales remain separate records without delivery or executive workflow.
- **Why:** The user approved separate executive acceptance and trip start, with the delivery code ready at placement so account and phone orders can both finish securely.
- **How to apply:** Keep codes order-specific and role-restricted (customer sees their order’s code, admin sees admin-created order codes, assigned executive can only verify). Keep unregistered phone orders distinct from revenue-only manual sales. Do not add an admin packed/assigned step or cancel an order when an executive declines. Keep executive route directions starting from their device location while delivery fees remain calculated from the hub.

## Key Decisions
- `deliveryDate` is `zod.coerce.date()` in generated schema — must convert to `YYYY-MM-DD` string before DB insert in orders route
- Date-only report query parameters are coerced to JavaScript `Date`; normalize them to `YYYY-MM-DD` before comparing with text delivery dates.
- **Why:** Date-only values compared as JavaScript timestamps do not match the app's text-formatted delivery dates.
- **How to apply:** When adding date-filtered reporting or queries, verify generated query coercion and normalize the value at the database boundary.
- OpenAPI email `format` currently generates a Zod expression unsupported by this workspace's installed Zod version; use an explicit email regex pattern until the generator/runtime are aligned.
- **Why:** Code generation failed on the generated email validator; the pattern form passes the current generator and type checks.
- **How to apply:** Prefer explicit OpenAPI regex patterns for email inputs unless the API codegen and Zod versions have been upgraded together.
- Drizzle `sql` template strings must use camelCase TypeScript property names (e.g. `ordersTable.paymentMethod`, NOT `ordersTable.payment_method`)
- Delivery fee: ₹10 per kilometre from the Sri Keerthi Function Hall pin in Kanuru; no free-distance band.
- **Why:** The user selected this hub and rate for Shaik's Royal Sea Foods.
- **How to apply:** Keep checkout estimates and server-saved order fees consistent with this policy.
- Admin password stored as plain text in DB (passwordHash field, but no actual hashing — dev only)

## Seeded Data
- 2 timeslots: "Morning 7am – 11am" (id=1), "Afternoon 3pm – 6pm" (id=2)
- 3 products: Frozen White Prawns ₹450, Frozen Tiger Prawns ₹650, Apollo Fish Steak ₹380
- 1 admin user: phone=`admin`, password=`admin123`

## Frontend Pages
All under `artifacts/shaiks-royal-seafoods/src/pages/`
- Customer: LandingPage, LoginPage (OTP), ProductsPage, CartPage, CheckoutPage, OrdersPage, OrderTrackingPage
- Admin: AdminLoginPage, AdminDashboard, AdminOrdersPage, AdminOrderDetailPage, AdminProductsPage, AdminExecutivesPage, AdminTimeslotsPage, AdminReportsPage
- Executive: ExecutiveLoginPage, ExecutiveDashboard, ExecutiveOrderDetailPage

## Theme
- Initial global theme is Minimal Elegant Light: Deep Ocean Blue `#082B3A`, Royal Gold `#D4A437`, Fresh Aqua `#168C91`, Pearl White `#F8F7F2`, Sand Beige `#E8D8BD`, white surfaces, and `#334155` body text.
- Admin-managed theme selection is shared across customer, admin, and executive portals; preserve semantic contrast and existing imagery.
- **Why:** The user approved a unified light visual identity and global theme controls for all three portals.
- **How to apply:** Keep shared theme tokens centralized and persist the active theme globally; do not change order, auth, delivery, or permission behavior when restyling.

**Why:** Preserving these facts so future agents don't have to re-read every file to understand the project structure and key quirks.
