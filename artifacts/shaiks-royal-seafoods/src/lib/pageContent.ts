import { useGetContent } from '@workspace/api-client-react';

export type FieldKind = 'text' | 'area' | 'image';
interface Def { default: string; label: string; group: string; kind?: FieldKind }

const d = (group: string, label: string, def: string, kind: FieldKind = 'text'): Def => ({ group, label, default: def, kind });

export const PAGE_FIELDS = {
  homeHeroImage: d('Home Hero', 'Hero image (overrides default)', '', 'image'),
  homeBadge: d('Home Hero', 'Hero badge', "Vijayawada's First Premium Delivery"),
  homeTitleLine1: d('Home Hero', 'Hero title, line 1', 'Premium Seafood'),
  homeTitleLine2: d('Home Hero', 'Hero title, highlighted line', 'Delivered Fresh'),
  homeTagline: d('Home Hero', 'Hero tagline', 'Fresh from the Sea to Your Door'),
  homeIntro: d('Home Hero', 'Hero intro', 'Handpicked. Hygienically cleaned. Expertly packed. Enjoy the finest seafood, delivered to your doorstep.', 'area'),
  homeProductsImage: d('Home Products', 'Products section image', '', 'image'),
  homeProductsTitle: d('Home Products', 'Products section title', 'Our Products'),
  homeProductsSubtitle: d('Home Products', 'Products section subtitle', 'Export-quality frozen seafood, ready to cook.'),
  homeEventTitle: d('Hosting an Event', 'Event section heading', 'Hosting an Event?'),
  homeEventSubtitle: d('Hosting an Event', 'Event section introduction', 'Premium seafood catering for:'),
  homeEventDescription: d('Hosting an Event', 'Event section closing note', 'Call us directly for custom pricing, manual bookings and catering requirements.', 'area'),
  productsTitle: d('Products', 'Hero title', 'Premium Selection'),
  productsSubtitle: d('Products', 'Hero description', 'Hygienically cleaned, export-quality seafood delivered flash-frozen to preserve nutrients and taste.', 'area'),
  productsSectionTitle: d('Products', 'Catalog section heading', 'Shop the collection'),
  productsSectionSubtitle: d('Products', 'Catalog section description', 'Choose your catch and pack size.'),
  cartImage: d('Cart', 'Page banner image', '', 'image'),
  cartTitle: d('Cart', 'Page title', 'Your Royal Cart'),
  cartSubtitle: d('Cart', 'Page description', 'Your selected catch, packed and ready for checkout.'),
  cartEmptyTitle: d('Cart', 'Empty heading', 'Your cart is empty'),
  cartEmptyText: d('Cart', 'Empty text', 'Explore our premium collection and add your favorite catches to the cart.', 'area'),
  cartCheckoutLabel: d('Cart', 'Checkout button label', 'Proceed to Checkout'),
  checkoutImage: d('Checkout', 'Page banner image', '', 'image'),
  checkoutTitle: d('Checkout', 'Page title', 'Secure Checkout'),
  checkoutSubtitle: d('Checkout', 'Page description', 'Confirm your delivery details and choose a convenient time.'),
  accountImage: d('Account', 'Page banner image', '', 'image'),
  accountTitle: d('Account', 'Page title', 'My Account'),
  accountSubtitle: d('Account', 'Page subtitle', 'Keep your delivery details ready for a smooth checkout.'),
  ordersImage: d('Orders', 'Page banner image', '', 'image'),
  ordersTitle: d('Orders', 'Page title', 'My Orders'),
  ordersSubtitle: d('Orders', 'Page description', 'Follow every delivery from confirmation to your doorstep.'),
  ordersEmptyTitle: d('Orders', 'Empty heading', 'No orders yet'),
  ordersEmptyText: d('Orders', 'Empty text', "You haven't placed any royal orders yet.", 'area'),
  trackingImage: d('Order tracking', 'Page banner image', '', 'image'),
  trackingTitle: d('Order tracking', 'Status section heading', 'Delivery Status'),
  trackingSubtitle: d('Order tracking', 'Status section description', 'See the latest progress on your delivery.'),
  trackingBackLabel: d('Order tracking', 'Back link label', 'Back to Orders'),
  loginImage: d('Customer login', 'Sign-in background image', '', 'image'),
  loginTitle: d('Customer login', 'Sign-in title', 'Welcome Back'),
  loginSubtitle: d('Customer login', 'Sign-in subtitle', 'Enter your email address to access the royal portal'),
  adminLoginImage: d('Admin · Sign-in', 'Admin sign-in background image', '', 'image'),
  adminLoginTitle: d('Admin · Sign-in', 'Login title', 'Command Center'),
  adminLoginSubtitle: d('Admin · Sign-in', 'Login description', 'Restricted access. Authorized personnel only.'),
  adminDashboardImage: d('Admin · Dashboard', 'Dashboard banner image', '', 'image'),
  adminDashboardTitle: d('Admin · Dashboard', 'Dashboard title', 'Dashboard'),
  adminDashboardSubtitle: d('Admin · Dashboard', 'Dashboard subtitle', 'Overview of your royal empire.'),
  adminOrdersImage: d('Admin · Orders', 'Orders banner image', '', 'image'),
  adminOrdersTitle: d('Admin · Orders', 'Orders title', 'Order Management'),
  adminOrdersSubtitle: d('Admin · Orders', 'Orders subtitle', 'Track and manage all deliveries.'),
  adminOrderDetailImage: d('Admin · Order Detail', 'Order detail banner image', '', 'image'),
  adminOrderDetailSubtitle: d('Admin · Order Detail', 'Order detail introduction', 'Review customer details, delivery assignment and payment at a glance.'),
  adminProductsImage: d('Admin · Products', 'Inventory banner image', '', 'image'),
  adminProductsTitle: d('Admin · Products', 'Inventory title', 'Product Inventory'),
  adminProductsSubtitle: d('Admin · Products', 'Inventory description', 'Manage your premium seafood catalog.'),
  adminExecutivesImage: d('Admin · Executives', 'Field team banner image', '', 'image'),
  adminExecutivesTitle: d('Admin · Executives', 'Field team title', 'Field Team'),
  adminExecutivesSubtitle: d('Admin · Executives', 'Field team subtitle', 'Manage delivery executives and their performance.'),
  adminTimeslotsImage: d('Admin · Time Slots', 'Time slots banner image', '', 'image'),
  adminTimeslotsTitle: d('Admin · Time Slots', 'Time slots title', 'Delivery Time Slots'),
  adminTimeslotsSubtitle: d('Admin · Time Slots', 'Time slots subtitle', 'Control order capacity, timing and availability for delivery windows.'),
  adminReportsImage: d('Admin · Reports', 'Reports banner image', '', 'image'),
  adminReportsTitle: d('Admin · Reports', 'Reports title', 'Daily Intelligence'),
  adminReportsSubtitle: d('Admin · Reports', 'Reports subtitle', 'Financials and performance metrics.'),
  executiveLoginImage: d('Executive · Sign-in', 'Sign-in background image', '', 'image'),
  executiveLoginTitle: d('Executive · Sign-in', 'Login title', 'Field Executive Portal'),
  executiveLoginSubtitle: d('Executive · Sign-in', 'Login description', 'Enter your registered email address'),
  executiveDashboardImage: d('Executive · Dashboard', 'Dashboard banner image', '', 'image'),
  executivePortalTitle: d('Executive · Dashboard', 'Dashboard header', 'Field Portal'),
  executiveDashboardSubtitle: d('Executive · Dashboard', 'Dashboard introduction', 'Your route, delivery requests and daily collection at a glance.', 'area'),
  executiveEmptyText: d('Executive · Dashboard', 'No active deliveries text', 'No active deliveries.'),
  executiveOrderImage: d('Executive · Delivery Detail', 'Delivery detail banner image', '', 'image'),
} satisfies Record<string, Def>;

export type PageKey = keyof typeof PAGE_FIELDS;
export type PageContent = Record<PageKey, string>;
export const PAGE_KEYS = Object.keys(PAGE_FIELDS) as PageKey[];
export const DEFAULT_PAGE_CONTENT = Object.fromEntries(PAGE_KEYS.map(k => [k, PAGE_FIELDS[k].default])) as PageContent;

export function mergePageContent(data?: Partial<Record<string, unknown>> | null): PageContent {
  const out = { ...DEFAULT_PAGE_CONTENT };
  if (data) for (const k of PAGE_KEYS) { const v = data[k]; if (typeof v === 'string' && (v.trim() || PAGE_FIELDS[k].kind === 'image')) out[k] = v; }
  return out;
}

/** Returns a getter for editable page copy; falls back to defaults while loading or on error. */
export function usePageContent() {
  const { data } = useGetContent<Record<string, unknown>>('page_content');
  const merged = mergePageContent(data);
  return (key: PageKey) => merged[key];
}

/** Exposes loading state alongside page copy so image slots avoid flashing old defaults before CMS data arrives. */
export function usePageContentState() {
  const { data, isLoading } = useGetContent<Record<string, unknown>>('page_content');
  const merged = mergePageContent(data);
  return {
    t: (key: PageKey) => merged[key],
    isLoading,
  };
}
