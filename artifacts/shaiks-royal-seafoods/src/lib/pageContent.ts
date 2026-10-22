import { useGetContent } from '@workspace/api-client-react';

export type FieldKind = 'text' | 'area' | 'image';
interface Def { default: string; label: string; group: string; kind?: FieldKind }

const d = (group: string, label: string, def: string, kind: FieldKind = 'text'): Def => ({ group, label, default: def, kind });

export const PAGE_FIELDS = {
  homeHeroImage: d('Home', 'Hero image (overrides default)', '', 'image'),
  homeBadge: d('Home', 'Hero badge', "Vijayawada's First Premium Delivery"),
  homeTitleLine1: d('Home', 'Hero title, line 1', 'Premium Seafood'),
  homeTitleLine2: d('Home', 'Hero title, highlighted line', 'Delivered Fresh'),
  homeTagline: d('Home', 'Hero tagline', 'Fresh from the Sea to Your Door'),
  homeIntro: d('Home', 'Hero intro', 'Handpicked. Hygienically cleaned. Expertly packed. Enjoy the finest seafood, delivered to your doorstep.', 'area'),
  homeProductsTitle: d('Home', 'Products section title', 'Our Products'),
  homeProductsSubtitle: d('Home', 'Products section subtitle', 'Export-quality frozen seafood, ready to cook.'),
  productsTitle: d('Products', 'Hero title', 'Premium Selection'),
  cartTitle: d('Cart', 'Page title', 'Your Royal Cart'),
  cartEmptyTitle: d('Cart', 'Empty heading', 'Your cart is empty'),
  cartEmptyText: d('Cart', 'Empty text', 'Explore our premium collection and add your favorite catches to the cart.', 'area'),
  cartCheckoutLabel: d('Cart', 'Checkout button label', 'Proceed to Checkout'),
  checkoutTitle: d('Checkout', 'Page title', 'Secure Checkout'),
  accountTitle: d('Account', 'Page title', 'My Account'),
  accountSubtitle: d('Account', 'Page subtitle', 'Keep your delivery details ready for a smooth checkout.'),
  ordersTitle: d('Orders', 'Page title', 'My Orders'),
  ordersEmptyTitle: d('Orders', 'Empty heading', 'No orders yet'),
  ordersEmptyText: d('Orders', 'Empty text', "You haven't placed any royal orders yet.", 'area'),
  trackingBackLabel: d('Order tracking', 'Back link label', 'Back to Orders'),
  loginTitle: d('Customer login', 'Sign-in title', 'Welcome Back'),
  loginSubtitle: d('Customer login', 'Sign-in subtitle', 'Enter your email address to access the royal portal'),
  adminLoginTitle: d('Admin pages', 'Login title', 'Command Center'),
  adminDashboardTitle: d('Admin pages', 'Dashboard title', 'Dashboard'),
  adminDashboardSubtitle: d('Admin pages', 'Dashboard subtitle', 'Overview of your royal empire.'),
  adminOrdersTitle: d('Admin pages', 'Orders title', 'Order Management'),
  adminOrdersSubtitle: d('Admin pages', 'Orders subtitle', 'Track and manage all deliveries.'),
  adminExecutivesTitle: d('Admin pages', 'Field team title', 'Field Team'),
  adminExecutivesSubtitle: d('Admin pages', 'Field team subtitle', 'Manage delivery executives and their performance.'),
  adminTimeslotsTitle: d('Admin pages', 'Time slots title', 'Delivery Time Slots'),
  adminTimeslotsSubtitle: d('Admin pages', 'Time slots subtitle', 'Control order capacity, timing and availability for delivery windows.'),
  adminReportsTitle: d('Admin pages', 'Reports title', 'Daily Intelligence'),
  adminReportsSubtitle: d('Admin pages', 'Reports subtitle', 'Financials and performance metrics.'),
  executiveLoginTitle: d('Executive pages', 'Login title', 'Field Executive Portal'),
  executivePortalTitle: d('Executive pages', 'Dashboard header', 'Field Portal'),
  executiveEmptyText: d('Executive pages', 'No active deliveries text', 'No active deliveries.'),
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
