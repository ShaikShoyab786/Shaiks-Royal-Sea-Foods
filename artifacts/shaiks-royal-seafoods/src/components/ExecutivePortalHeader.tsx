import { Bell, LogOut, PackageCheck, UserRound } from "lucide-react";
import { Link } from "wouter";
import { LogoutConfirmation } from "@/components/LogoutConfirmation";

type ExecutiveNavItem = "notifications" | "account" | "orders";

const navItemClass = (active: boolean) =>
  `relative flex min-h-10 items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium transition-colors ${
    active
      ? "border-primary/30 bg-primary/10 text-primary"
      : "border-transparent text-muted-foreground hover:bg-secondary/60 hover:text-foreground"
  }`;

export function ExecutivePortalHeader({
  active,
  unreadCount,
  name,
}: {
  active: ExecutiveNavItem;
  unreadCount: number;
  name?: string;
}) {
  return (
    <header className="sticky top-0 z-40 border-b border-border/50 bg-background/95 shadow-sm backdrop-blur">
      <div className="mx-auto flex max-w-7xl flex-col gap-3 px-4 py-3 sm:px-6 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center justify-between gap-3">
          <Link href="/executive" className="min-w-0">
            <span className="block font-serif text-lg font-bold text-primary">Field Portal</span>
            {name && <span className="block truncate text-xs text-muted-foreground">Hi, {name}</span>}
          </Link>
        </div>

        <nav
          aria-label="Executive portal navigation"
          className="grid grid-cols-2 gap-1 sm:flex sm:flex-wrap sm:justify-end"
        >
          <Link href="/notifications" aria-current={active === "notifications" ? "page" : undefined} className={navItemClass(active === "notifications")}>
            <span className="relative">
              <Bell className="h-4 w-4" />
              {unreadCount > 0 && (
                <span
                  aria-label={`${unreadCount} unread notifications`}
                  data-testid="executive-unread-notification-badge"
                  className="absolute -right-3 -top-2 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-bold leading-none text-white shadow-sm"
                >
                  {unreadCount > 99 ? "99+" : unreadCount}
                </span>
              )}
            </span>
            Notifications
          </Link>
          <Link href="/executive/account" aria-current={active === "account" ? "page" : undefined} className={navItemClass(active === "account")}>
            <UserRound className="h-4 w-4" />
            My Account
          </Link>
          <Link href="/executive" aria-current={active === "orders" ? "page" : undefined} className={navItemClass(active === "orders")}>
            <PackageCheck className="h-4 w-4" />
            My Orders
          </Link>
          <LogoutConfirmation
            trigger={
              <button type="button" className={navItemClass(false)}>
                <LogOut className="h-4 w-4" />
                Logout
              </button>
            }
          />
        </nav>
      </div>
    </header>
  );
}
