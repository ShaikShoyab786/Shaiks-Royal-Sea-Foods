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
- The order stays pending until the admin confirms it; delivery assignment is an offer the executive must accept, and the admin marks it packed/assigned afterward.
- **Why:** The user wants customers to see when an order is waiting for admin confirmation and wants delivery executives to accept or reject before assignment.
- **How to apply:** Keep delivery offers separate from customer-facing order status. A rejection must not cancel the order; continue through packed, out for delivery, and delivered.

## Key Decisions
- `deliveryDate` is `zod.coerce.date()` in generated schema — must convert to `YYYY-MM-DD` string before DB insert in orders route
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
- Colors: `#081826` bg, `#10243A` card, `#D4AF37` gold accent
- Fonts: Playfair Display (headings) + Montserrat (body)
- Dark mode only, sonner toaster (richColors, top-right)

**Why:** Preserving these facts so future agents don't have to re-read every file to understand the project structure and key quirks.
