import { usePageContent } from '@/lib/pageContent';
import { PageImageBanner } from '@/components/PageImageBanner';
import { AdminLayout } from '@/components/AdminLayout';
import { useRequireAuth } from '@/hooks/useAuthGuard';
import { UserRole, useGetOrderSummary, useListOrders } from '@workspace/api-client-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Package, TrendingUp, Users, Clock, ArrowRight, ShoppingBag } from 'lucide-react';
import { Link } from 'wouter';
import { format } from 'date-fns';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ManualSalesPanel } from '@/components/admin/ManualSalesPanel';

export default function AdminDashboard() {
  const t = usePageContent();
  useRequireAuth([UserRole.admin]);
  
  const { data: summary, isLoading: loadingSummary, isError: summaryError, refetch: retrySummary } = useGetOrderSummary();
  const { data: recentOrders, isLoading: loadingOrders, isError: ordersError, refetch: retryOrders } = useListOrders({ date: format(new Date(), 'yyyy-MM-dd') });

  const stats = [
    { title: "Today's Orders", value: summary?.todayOrders, icon: Package, color: "text-blue-500", bg: "bg-blue-500/10" },
    { title: "Today's Revenue · combined", value: summary?.todayRevenue === undefined ? undefined : `₹${summary.todayRevenue}`, icon: TrendingUp, color: "text-green-500", bg: "bg-green-500/10" },
    { title: "Pending Orders", value: summary?.pendingOrders, icon: Clock, color: "text-orange-500", bg: "bg-orange-500/10" },
    { title: "Registered Accounts", value: summary?.totalCustomers, icon: Users, color: "text-primary", bg: "bg-primary/10" },
    { title: "Customers with Orders", value: summary?.customersWithOrders, icon: Users, color: "text-primary", bg: "bg-primary/10" },
  ];

  return (
    <AdminLayout>
      <div className="p-4 sm:p-6 lg:p-8">
        <PageImageBanner src={t('adminDashboardImage')} label="Operations overview" />
        <h1 className="mb-2 font-serif text-2xl font-bold sm:text-3xl">{t('adminDashboardTitle')}</h1>
        <p className="mb-6 text-sm text-muted-foreground sm:mb-8 sm:text-base">{t('adminDashboardSubtitle')}</p>

        {summaryError && (
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/25 bg-destructive/5 p-4 text-sm">
            <span>Summary data could not be loaded.</span>
            <Button variant="outline" size="sm" onClick={() => retrySummary()} data-testid="dashboard-summary-retry">Retry summary</Button>
          </div>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-4 mb-8">
          {stats.map((stat, i) => (
            <Card key={i} className="bg-card border-border/50">
              <CardContent className="p-5 flex items-center gap-3">
                <div className={`p-3 rounded-xl ${stat.bg} border border-border/50`}>
                  <stat.icon className={`h-5 w-5 ${stat.color}`} />
                </div>
                <div>
                  <p className="text-xs font-medium text-muted-foreground">{stat.title}</p>
                  <h3 className="font-sans text-2xl font-bold">{loadingSummary ? '…' : stat.value ?? '—'}</h3>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>

        <Card className="mb-8 bg-card border-border/50">
          <CardHeader className="pb-3">
            <CardTitle className="font-serif text-lg">Today’s order financials</CardTitle>
            <p className="text-xs text-muted-foreground">Revenue and sales count delivered orders only (manual sales included above). COD cash expected covers active orders.</p>
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
            {[
              ['Original product subtotal', summary?.todayOriginalProductSubtotal],
              ['Coupon discounts', summary?.todayCouponDiscounts],
              ['Discounted product sales', summary?.todayDiscountedProductSales],
              ['Delivery fees charged', summary?.todayDeliveryFees],
              ['Final order value', summary?.todayFinalOrderValue],
              ['COD cash expected', summary?.todayCodCashExpected],
              ['COD cash collected', summary?.todayCodCashCollected],
              ['COD cash outstanding', summary?.todayCodCashOutstanding],
            ].map(([label, value]) => (
              <div key={label} className="min-w-0">
                <p className="text-xs text-muted-foreground">{label}</p>
                <p className="mt-1 font-semibold">{loadingSummary ? '…' : `₹${value ?? 0}`}</p>
              </div>
            ))}
          </CardContent>
        </Card>

        <div className="grid grid-cols-1 xl:grid-cols-3 gap-8">
          <Card className="xl:col-span-2 bg-card border-border/50">
            <CardHeader className="flex flex-row items-center justify-between border-b border-border/50 pb-4">
              <CardTitle className="font-serif text-xl">Today's Orders</CardTitle>
              <Link href="/admin/orders" className="text-sm text-primary hover:underline flex items-center">
                View All <ArrowRight className="h-4 w-4 ml-1" />
              </Link>
            </CardHeader>
            <CardContent className="p-0">
              {loadingOrders ? (
                <div className="space-y-3 p-6" aria-label="Loading today's orders">{[1,2,3].map((row) => <div key={row} className="h-9 animate-pulse rounded bg-secondary/60" />)}</div>
              ) : ordersError ? (
                <div className="p-8 text-center">
                  <p className="font-medium">Today’s orders could not be loaded.</p>
                  <Button variant="outline" size="sm" className="mt-3" onClick={() => retryOrders()} data-testid="dashboard-orders-retry">Retry</Button>
                </div>
              ) : recentOrders?.length === 0 ? (
                <div className="p-8 text-center text-muted-foreground">No orders today yet.</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full">
                    <thead>
                      <tr className="border-b border-border/50 bg-secondary/20 text-left text-xs uppercase tracking-wider text-muted-foreground">
                        <th className="p-4 font-medium">Order ID</th>
                        <th className="p-4 font-medium">Customer</th>
                        <th className="p-4 font-medium">Slot</th>
                        <th className="p-4 font-medium">Amount</th>
                        <th className="p-4 font-medium">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/50">
                      {recentOrders?.slice(0, 5).map((order) => (
                        <tr key={order.id} className="hover:bg-secondary/10 transition-colors">
                          <td className="p-4">
                            <Link href={`/admin/orders/${order.id}`} className="font-medium text-primary hover:underline">
                              #{order.id}
                            </Link>
                          </td>
                          <td className="p-4">
                            <p className="font-medium">{order.customerName}</p>
                            <p className="text-xs text-muted-foreground">{order.customerPhone}</p>
                          </td>
                          <td className="p-4 text-sm">{order.timeslotLabel}</td>
                          <td className="p-4 font-medium text-primary">₹{order.total}</td>
                          <td className="p-4">
                            <Badge variant="outline" className="uppercase text-[10px] tracking-wider">
                              {order.status === 'assigned' ? 'Executive accepted' : order.status === 'out_for_delivery' ? 'Trip started · Out for delivery' : order.status.replace(/_/g, ' ')}
                            </Badge>
                            {(order.status === 'cancelled' || order.status === 'rejected') && order.cancellationReason && (
                              <p title={order.cancellationReason} className="mt-1 max-w-[200px] truncate text-xs text-destructive/90">
                                Reason: {order.cancellationReason}
                              </p>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          <Card className="bg-card border-border/50">
            <CardHeader className="border-b border-border/50 pb-4">
              <CardTitle className="font-serif text-xl">Quick Actions</CardTitle>
            </CardHeader>
            <CardContent className="p-4 space-y-3">
              <Link href="/admin/products" className="quick-action-link flex items-center p-3 rounded-lg border border-border/50 hover:border-primary/50 hover:bg-primary/5 transition-all group">
                <div className="quick-action-icon p-2 rounded mr-3 transition-colors"><ShoppingBag className="h-5 w-5" /></div>
                <div>
                  <p className="font-medium">Manage Inventory</p>
                  <p className="text-xs text-muted-foreground">Update prices and stock</p>
                </div>
              </Link>
              <Link href="/admin/timeslots" className="quick-action-link flex items-center p-3 rounded-lg border border-border/50 hover:border-primary/50 hover:bg-primary/5 transition-all group">
                <div className="quick-action-icon p-2 rounded mr-3 transition-colors"><Clock className="h-5 w-5" /></div>
                <div>
                  <p className="font-medium">Adjust Time Slots</p>
                  <p className="text-xs text-muted-foreground">Control order capacity</p>
                </div>
              </Link>
              <Link href="/admin/executives" className="quick-action-link flex items-center p-3 rounded-lg border border-border/50 hover:border-primary/50 hover:bg-primary/5 transition-all group">
                <div className="quick-action-icon p-2 rounded mr-3 transition-colors"><Users className="h-5 w-5" /></div>
                <div>
                  <p className="font-medium">Field Team</p>
                  <p className="text-xs text-muted-foreground">Manage delivery executives</p>
                </div>
              </Link>
            </CardContent>
          </Card>
        </div>
        <div className="mt-8">
          <ManualSalesPanel todayTotal={summary?.todayManualSalesRevenue ?? 0} />
        </div>
      </div>
    </AdminLayout>
  );
}
