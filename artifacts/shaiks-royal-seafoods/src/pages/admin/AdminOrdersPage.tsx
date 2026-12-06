import { usePageContent } from '@/lib/pageContent';
import { PageImageBanner } from '@/components/PageImageBanner';
import { useState } from 'react';
import { AdminLayout } from '@/components/AdminLayout';
import { useRequireAuth } from '@/hooks/useAuthGuard';
import { UserRole, useListOrders, OrderStatus } from '@workspace/api-client-react';
import { format } from 'date-fns';
import { Link } from 'wouter';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { Eye, Search, Filter, Plus, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { AdminCreateOrderDialog } from '@/components/admin/AdminCreateOrderDialog';

export default function AdminOrdersPage() {
  const t = usePageContent();
  useRequireAuth([UserRole.admin]);
  const [dateFilter, setDateFilter] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [search, setSearch] = useState('');
  
  const { data: orders, isLoading, isError, refetch } = useListOrders({
    date: dateFilter || undefined,
    status: statusFilter === 'all' ? undefined : statusFilter as any,
    search: search.trim() || undefined,
  });

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'pending': return 'bg-yellow-500/10 text-yellow-500 border-yellow-500/20';
      case 'confirmed': return 'bg-blue-500/10 text-blue-500 border-blue-500/20';
      case 'assigned': return 'bg-indigo-500/10 text-indigo-500 border-indigo-500/20';
      case 'out_for_delivery': return 'bg-orange-500/10 text-orange-500 border-orange-500/20';
      case 'delivered': return 'bg-green-500/10 text-green-500 border-green-500/20';
      case 'cancelled': return 'bg-red-500/10 text-red-500 border-red-500/20';
      case 'rejected': return 'bg-red-500/10 text-red-500 border-red-500/20';
      default: return 'bg-secondary text-secondary-foreground border-border';
    }
  };

  return (
    <AdminLayout>
      <div className="flex min-h-screen flex-1 flex-col p-4 sm:p-6 lg:h-screen lg:min-h-0 lg:overflow-hidden lg:p-8">
        <div className="flex flex-col gap-4 sm:flex-row sm:justify-between sm:items-end mb-6 shrink-0">
          <div>
            <PageImageBanner src={t('adminOrdersImage')} label="Order operations" />
            <h1 className="font-serif text-3xl font-bold">{t('adminOrdersTitle')}</h1>
            <p className="text-muted-foreground mt-1">{t('adminOrdersSubtitle')} · all delivery dates</p>
          </div>
          <AdminCreateOrderDialog />
        </div>

        <Card className="bg-card border-border/50 mb-6 shrink-0">
          <CardContent className="p-4 flex flex-wrap gap-4 items-end">
            <div className="space-y-1.5 flex-1 min-w-[220px]">
              <label htmlFor="order-search" className="text-xs uppercase tracking-wider text-muted-foreground font-medium flex items-center gap-2">
                <Search className="h-3 w-3" /> Search orders
              </label>
              <Input
                id="order-search"
                data-testid="admin-order-search"
                placeholder="Order ID, customer name or phone"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                className="bg-background/50"
              />
            </div>
            <div className="space-y-1.5 flex-1 min-w-[180px]">
              <label className="text-xs uppercase tracking-wider text-muted-foreground font-medium flex items-center gap-2">
                <Filter className="h-3 w-3" /> Filter by Date
              </label>
              <Input 
                data-testid="admin-order-date-filter"
                type="date" 
                value={dateFilter} 
                onChange={(e) => setDateFilter(e.target.value)} 
                className="bg-background/50"
              />
            </div>
            
            <div className="space-y-1.5 flex-1 min-w-[180px]">
              <label className="text-xs uppercase tracking-wider text-muted-foreground font-medium">Status</label>
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger data-testid="admin-order-status-filter" className="bg-background/50">
                  <SelectValue placeholder="All Statuses" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Statuses</SelectItem>
                  {Object.values(OrderStatus).map(status => (
                    <SelectItem key={status} value={status}>
                      {(status === 'assigned' ? 'EXECUTIVE ACCEPTED' : status === 'out_for_delivery' ? 'TRIP STARTED · OUT FOR DELIVERY' : status.replace('_', ' ')).toUpperCase()}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            
            <Button variant="outline" data-testid="admin-order-reset-filters" onClick={() => {
              setDateFilter('');
              setStatusFilter('all');
              setSearch('');
            }}><RotateCcw className="h-4 w-4 mr-2" /> Reset</Button>
          </CardContent>
        </Card>

        <Card className="bg-card border-border/50 flex-1 flex flex-col min-h-0 overflow-hidden">
          <div className="overflow-auto flex-1 custom-scrollbar">
            <table className="w-full text-sm text-left">
              <thead className="sticky top-0 bg-secondary/80 backdrop-blur z-10 text-xs uppercase tracking-wider text-muted-foreground border-b border-border/50">
                <tr>
                  <th className="px-6 py-4 font-medium">Order ID</th>
                  <th className="px-6 py-4 font-medium">Customer</th>
                  <th className="px-6 py-4 font-medium">Slot & Time</th>
                  <th className="px-6 py-4 font-medium">Items</th>
                  <th className="px-6 py-4 font-medium">Total</th>
                  <th className="px-6 py-4 font-medium">Status</th>
                  <th className="px-6 py-4 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/50">
                {isLoading ? (
                  <tr><td colSpan={7} className="px-6 py-8"><div className="mx-auto max-w-xs space-y-3" aria-label="Loading orders">{[1,2,3].map((row) => <div key={row} className="h-4 animate-pulse rounded bg-secondary/70" />)}</div></td></tr>
                ) : isError ? (
                  <tr><td colSpan={7} className="px-6 py-10 text-center">
                    <p className="font-medium">Orders could not be loaded.</p>
                    <Button variant="outline" size="sm" className="mt-3" onClick={() => refetch()} data-testid="admin-orders-retry">Retry</Button>
                  </td></tr>
                ) : !orders?.length ? (
                  <tr><td colSpan={7} className="px-6 py-12 text-center">
                    <div className="mx-auto flex max-w-sm flex-col items-center gap-2">
                      <div className="rounded-full bg-secondary p-3"><Plus className="h-5 w-5 text-muted-foreground" /></div>
                      <p className="font-semibold">No matching orders</p>
                      <p className="text-sm text-muted-foreground">Try a broader search or create a delivery order for a customer.</p>
                    </div>
                  </td></tr>
                ) : (
                  orders?.map((order) => (
                    <tr key={order.id} data-testid={`admin-order-row-${order.id}`} className="hover:bg-secondary/20 transition-colors">
                      <td className="px-6 py-4 font-medium text-primary">#{order.id}</td>
                      <td className="px-6 py-4">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-bold text-foreground">{order.customerName}</p>
                          {order.orderSource === 'admin' && <Badge variant="outline" className="border-primary/30 text-primary">Phone order</Badge>}
                        </div>
                        <p className="text-xs text-muted-foreground">{order.customerPhone}</p>
                      </td>
                      <td className="px-6 py-4">
                        <p className="font-medium">{order.timeslotLabel}</p>
                        <p className="text-xs text-muted-foreground">{format(new Date(order.deliveryDate), 'MMM dd, yyyy')}</p>
                      </td>
                      <td className="px-6 py-4 text-muted-foreground">
                        {order.items.length} items
                      </td>
                      <td className="px-6 py-4 font-bold text-primary">₹{order.total}</td>
                      <td className="px-6 py-4">
                        <Badge variant="outline" className={`${getStatusColor(order.status)} uppercase text-[10px] tracking-wider px-2 py-0.5`}>
                          {order.status === 'assigned' ? 'Executive accepted' : order.status === 'out_for_delivery' ? 'Trip started · Out for delivery' : order.status.replace(/_/g, ' ')}
                        </Badge>
                        {(order.status === 'cancelled' || order.status === 'rejected') && order.cancellationReason && (
                          <p
                            title={order.cancellationReason}
                            className="mt-1 max-w-[220px] truncate text-xs text-destructive/90"
                          >
                            Reason: {order.cancellationReason}
                          </p>
                        )}
                      </td>
                      <td className="px-6 py-4 text-right">
                        <Link href={`/admin/orders/${order.id}`} data-testid={`admin-order-view-${order.id}`} className="inline-flex h-9 items-center rounded-md px-3 text-sm font-medium hover:bg-primary/10 hover:text-primary">
                          <Eye className="h-4 w-4 mr-2" /> View
                        </Link>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </AdminLayout>
  );
}
