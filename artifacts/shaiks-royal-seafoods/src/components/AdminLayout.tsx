import React from 'react';
import { Link, useLocation } from 'wouter';
import {
  BarChart3,
  Bell,
  Clock,
  LayoutDashboard,
  LogOut,
  PackageSearch,
  Settings,
  ShoppingBag,
  TicketPercent,
  Users,
} from 'lucide-react';
import { OrderStatus, getListOrdersQueryKey, useListOrders } from '@workspace/api-client-react';
import { LogoutConfirmation } from './LogoutConfirmation';
import { InstallAppButton } from './PwaInstallExperience';

const adminLinks = [
  { href: '/admin', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/admin/orders', label: 'Orders', icon: PackageSearch },
  { href: '/admin/products', label: 'Products', icon: ShoppingBag },
  { href: '/admin/coupons', label: 'Coupons', icon: TicketPercent },
  { href: '/admin/executives', label: 'Executives', icon: Users },
  { href: '/admin/timeslots', label: 'Time Slots', icon: Clock },
  { href: '/admin/reports', label: 'Reports', icon: BarChart3 },
  { href: '/admin/settings', label: 'Settings', icon: Settings },
  { href: '/notifications', label: 'Notifications', icon: Bell },
] as const;

type AdminNavLink = (typeof adminLinks)[number];

function AdminNavItem({
  link,
  location,
  pendingOrderCount,
  mobile = false,
}: {
  link: AdminNavLink;
  location: string;
  pendingOrderCount: number;
  mobile?: boolean;
}) {
  const isActive = link.href === '/admin'
    ? location === link.href
    : location === link.href || location.startsWith(`${link.href}/`);
  const Icon = link.icon;

  return (
    <Link href={link.href} data-testid={`link-admin-nav-${link.label.toLowerCase().replace(/\s+/g, '-')}`}>
      <span
        aria-current={isActive ? 'page' : undefined}
        className={mobile
          ? `relative flex min-h-[58px] flex-col items-center justify-center gap-1 rounded-lg border px-1 py-2 text-center transition-colors ${
            isActive
              ? 'border-primary/30 bg-primary/10 text-primary'
              : 'border-transparent text-muted-foreground hover:bg-secondary/50 hover:text-foreground'
          }`
          : `relative flex cursor-pointer items-center gap-3 rounded-lg px-4 py-3 transition-colors ${
            isActive
              ? 'border border-primary/20 bg-primary/10 font-medium text-primary'
              : 'text-muted-foreground hover:bg-secondary/50 hover:text-foreground'
          }`}
      >
        <span className="relative">
          <Icon className={mobile ? 'h-4 w-4' : 'h-5 w-5'} />
          {link.href === '/admin/orders' && pendingOrderCount > 0 && (
            <span
              aria-label={`${pendingOrderCount} orders awaiting review`}
              data-testid="badge-mobile-pending-orders"
              className="absolute -right-2.5 -top-2 flex h-[18px] min-w-[18px] items-center justify-center rounded-full border border-card bg-red-600 px-1 text-[10px] font-bold leading-none text-white shadow-sm"
            >
              {pendingOrderCount > 99 ? '99+' : pendingOrderCount}
            </span>
          )}
        </span>
        <span className={mobile ? 'max-w-full truncate text-[10px] font-medium leading-tight' : 'truncate'}>
          {link.label}
        </span>
        {!mobile && link.href === '/admin/orders' && pendingOrderCount > 0 && (
          <span
            aria-hidden="true"
            className="ml-auto rounded-full bg-red-600 px-2 py-0.5 text-[10px] font-bold leading-none text-white"
          >
            {pendingOrderCount > 99 ? '99+' : pendingOrderCount}
          </span>
        )}
      </span>
    </Link>
  );
}

export function AdminSidebar({
  location,
  pendingOrderCount,
}: {
  location: string;
  pendingOrderCount: number;
}) {
  return (
    <aside className="sticky top-0 z-40 hidden h-screen w-64 shrink-0 flex-col border-r border-border/50 bg-card lg:flex">
      <div className="flex h-20 items-center border-b border-border/50 px-6">
        <span className="font-serif text-xl font-bold">
          Royal <span className="text-primary italic">Admin</span>
        </span>
      </div>
      <nav aria-label="Admin navigation" className="flex-1 space-y-1 overflow-y-auto px-4 py-6">
        {adminLinks.map(link => (
          <AdminNavItem
            key={link.href}
            link={link}
            location={location}
            pendingOrderCount={pendingOrderCount}
          />
        ))}
      </nav>
      <div className="space-y-2 border-t border-border/50 p-4">
        <InstallAppButton className="w-full justify-start" />
        <LogoutConfirmation
          trigger={
            <button
              data-testid="button-admin-sign-out"
              className="flex w-full items-center gap-3 rounded-lg px-4 py-3 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
            >
              <LogOut className="h-5 w-5" />
              Sign Out
            </button>
          }
        />
      </div>
    </aside>
  );
}

export function AdminLayout({ children }: { children: React.ReactNode }) {
  const [location] = useLocation();
  const pendingOrdersQuery = { status: OrderStatus.pending };
  const { data: pendingOrders } = useListOrders(pendingOrdersQuery, {
    query: {
      queryKey: getListOrdersQueryKey(pendingOrdersQuery),
      refetchInterval: 10_000,
      refetchOnWindowFocus: true,
    },
  });
  const pendingOrderCount = pendingOrders?.length ?? 0;

  return (
    <div className="min-h-screen bg-background lg:flex">
      <AdminSidebar location={location} pendingOrderCount={pendingOrderCount} />
      <main className="flex min-h-screen min-w-0 flex-col lg:flex-1">
        <div className="border-b border-border/50 bg-card lg:hidden">
          <div className="flex items-center justify-between gap-3 px-4 py-3">
            <Link href="/admin" className="font-serif font-bold">
              Royal <span className="text-primary italic">Admin</span>
            </Link>
            <div className="flex items-center gap-2">
              <InstallAppButton compact />
              <LogoutConfirmation
                trigger={
                  <button
                    aria-label="Sign out"
                    data-testid="button-admin-mobile-sign-out"
                    className="rounded-md p-2 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                  >
                    <LogOut className="h-5 w-5" />
                  </button>
                }
              />
            </div>
          </div>
          <nav
            aria-label="Mobile admin navigation"
            data-testid="mobile-admin-navigation"
            className="grid grid-cols-4 gap-1 px-2 pb-2"
          >
            {adminLinks.map(link => (
              <AdminNavItem
                key={link.href}
                link={link}
                location={location}
                pendingOrderCount={pendingOrderCount}
                mobile
              />
            ))}
          </nav>
        </div>
        {children}
      </main>
    </div>
  );
}
