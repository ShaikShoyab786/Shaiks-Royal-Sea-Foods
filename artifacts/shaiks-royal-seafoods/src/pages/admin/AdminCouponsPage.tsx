import { useMemo, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  Check,
  ChevronDown,
  CircleAlert,
  Clock3,
  Edit3,
  Plus,
  Search,
  Tag,
  TicketPercent,
  X,
} from 'lucide-react';
import {
  getListCouponsQueryKey,
  useArchiveCoupon,
  useCreateCoupon,
  useListCoupons,
  useUpdateCoupon,
  type Coupon,
  type CouponInput,
} from '@workspace/api-client-react';
import { AdminLayout } from '@/components/AdminLayout';
import { useRequireAuth } from '@/hooks/useAuthGuard';
import { UserRole } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { toast } from 'sonner';

type CouponForm = {
  code: string;
  discountType: 'fixed' | 'percentage';
  discountValue: string;
  minimumSubtotal: string;
  maximumDiscountAmount: string;
  startsAt: string;
  expiresAt: string;
  maxRedemptions: string;
  maxRedemptionsPerCustomer: string;
  orderDateScope: 'all' | 'today_only' | 'advance_only';
  isActive: boolean;
};

const blankForm: CouponForm = {
  code: '',
  discountType: 'fixed',
  discountValue: '',
  minimumSubtotal: '0',
  maximumDiscountAmount: '',
  startsAt: '',
  expiresAt: '',
  maxRedemptions: '',
  maxRedemptionsPerCustomer: '',
  orderDateScope: 'all',
  isActive: false,
};

const statusLabels: Record<Coupon['status'], string> = {
  active: 'Active',
  inactive: 'Inactive',
  expired: 'Expired',
  not_yet_active: 'Scheduled',
  archived: 'Archived',
};

function toLocalDateTime(value: string | null) {
  if (!value) return '';
  const date = new Date(value);
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
}

function dateToIso(value: string) {
  return value ? new Date(value).toISOString() : null;
}

function apiErrorMessage(error: unknown, fallback: string) {
  if (error && typeof error === 'object') {
    const err = error as { message?: string; error?: string; status?: number; response?: { data?: { error?: string } } };
    const message = err.response?.data?.error || err.error || err.message;
    if (err.status === 409 || /409|history|cannot be archived/i.test(message || '')) {
      return 'This coupon has reserved or completed order history and cannot be archived.';
    }
    if (message && !/^request failed$/i.test(message)) return message;
  }
  return fallback;
}

function formatRupees(value: number) {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2,
  }).format(value);
}

function couponDescription(coupon: Coupon) {
  if (coupon.discountType === 'percentage') {
    return `${coupon.discountValue}% off${coupon.maximumDiscountAmount != null ? `, up to ${formatRupees(coupon.maximumDiscountAmount)}` : ''}`;
  }
  return `${formatRupees(coupon.discountValue)} off`;
}

function CouponStatus({ status }: { status: Coupon['status'] }) {
  const styles: Record<Coupon['status'], string> = {
    active: 'border-emerald-800/15 bg-emerald-800/10 text-emerald-900',
    inactive: 'border-border bg-muted/70 text-muted-foreground',
    expired: 'border-rose-900/15 bg-rose-900/10 text-rose-900',
    not_yet_active: 'border-amber-800/20 bg-amber-800/10 text-amber-900',
    archived: 'border-border bg-background text-muted-foreground',
  };
  return <Badge variant="outline" className={`gap-1.5 font-medium ${styles[status]}`}><span className="h-1.5 w-1.5 rounded-full bg-current" />{statusLabels[status]}</Badge>;
}

export default function AdminCouponsPage() {
  useRequireAuth([UserRole.admin]);
  const queryClient = useQueryClient();
  const couponsQuery = useListCoupons();
  const createCoupon = useCreateCoupon();
  const updateCoupon = useUpdateCoupon();
  const archiveCoupon = useArchiveCoupon();
  const coupons = couponsQuery.data ?? [];

  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Coupon | null>(null);
  const [form, setForm] = useState<CouponForm>(blankForm);
  const [formError, setFormError] = useState('');
  const [archiveTarget, setArchiveTarget] = useState<Coupon | null>(null);
  const [archiveError, setArchiveError] = useState('');

  const visibleCoupons = useMemo(() => coupons
    .filter(coupon => filter === 'all' || coupon.status === filter)
    .filter(coupon => `${coupon.code} ${couponDescription(coupon)}`.toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a, b) => Number(!!a.archivedAt) - Number(!!b.archivedAt) || b.id - a.id), [coupons, filter, search]);
  const activeCount = coupons.filter(coupon => coupon.status === 'active').length;
  const totalRedemptions = coupons.reduce((total, coupon) => total + coupon.redemptionCount, 0);

  const invalidateCoupons = () => queryClient.invalidateQueries({ queryKey: getListCouponsQueryKey() });

  const openCreate = () => {
    setEditing(null);
    setForm(blankForm);
    setFormError('');
    setDialogOpen(true);
  };

  const openEdit = (coupon: Coupon) => {
    setEditing(coupon);
    setForm({
      code: coupon.code,
      discountType: coupon.discountType,
      discountValue: String(coupon.discountValue),
      minimumSubtotal: String(coupon.minimumSubtotal),
      maximumDiscountAmount: coupon.maximumDiscountAmount == null ? '' : String(coupon.maximumDiscountAmount),
      startsAt: toLocalDateTime(coupon.startsAt),
      expiresAt: toLocalDateTime(coupon.expiresAt),
      maxRedemptions: coupon.maxRedemptions == null ? '' : String(coupon.maxRedemptions),
      maxRedemptionsPerCustomer: coupon.maxRedemptionsPerCustomer == null ? '' : String(coupon.maxRedemptionsPerCustomer),
      orderDateScope:
        coupon.orderDateScope === 'advance_only' || coupon.orderDateScope === 'today_only'
          ? coupon.orderDateScope
          : 'all',
      isActive: coupon.isActive,
    });
    setFormError('');
    setDialogOpen(true);
  };

  const setField = <K extends keyof CouponForm>(key: K, value: CouponForm[K]) => {
    setForm(current => ({ ...current, [key]: value }));
  };

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError('');
    const value = Number(form.discountValue);
    const minimum = Number(form.minimumSubtotal);
    const cap = form.maximumDiscountAmount.trim() ? Number(form.maximumDiscountAmount) : null;
    const maxUses = form.maxRedemptions.trim() ? Number(form.maxRedemptions) : null;
    const maxPerCustomer = form.maxRedemptionsPerCustomer.trim() ? Number(form.maxRedemptionsPerCustomer) : null;
    const isValidCode = /^[A-Za-z0-9_-]{3,32}$/.test(form.code.trim());
    if (!isValidCode) return setFormError('Use 3–32 letters, numbers, hyphens or underscores for the code.');
    if (!Number.isFinite(value) || value <= 0 || (form.discountType === 'percentage' && value > 100)) {
      return setFormError(form.discountType === 'percentage' ? 'Percentage must be greater than 0 and no more than 100.' : 'Enter a discount greater than ₹0.');
    }
    if (!Number.isFinite(minimum) || minimum < 0) return setFormError('Minimum subtotal must be ₹0 or more.');
    if (cap != null && (!Number.isFinite(cap) || cap <= 0)) return setFormError('Maximum discount must be greater than ₹0.');
    if (maxUses != null && (!Number.isInteger(maxUses) || maxUses < 1)) return setFormError('Total redemptions must be a whole number of at least 1.');
    if (maxPerCustomer != null && (!Number.isInteger(maxPerCustomer) || maxPerCustomer < 1)) return setFormError('Per-customer limit must be a whole number of at least 1.');
    if (form.startsAt && form.expiresAt && new Date(form.expiresAt) <= new Date(form.startsAt)) {
      return setFormError('End date must be after the start date.');
    }

    const payload: CouponInput = {
      code: form.code.trim().toUpperCase(),
      discountType: form.discountType,
      discountValue: value,
      minimumSubtotal: minimum,
      maximumDiscountAmount: cap,
      startsAt: dateToIso(form.startsAt),
      expiresAt: dateToIso(form.expiresAt),
      maxRedemptions: maxUses,
      maxRedemptionsPerCustomer: maxPerCustomer,
      orderDateScope: form.orderDateScope,
      isActive: form.isActive,
    };
    const handlers = {
      onSuccess: () => {
        invalidateCoupons();
        toast.success(editing ? 'Coupon changes saved' : 'Coupon created');
        setDialogOpen(false);
      },
      onError: (error: unknown) => setFormError(apiErrorMessage(error, 'Could not save this coupon. Please try again.')),
    };
    if (editing) updateCoupon.mutate({ id: editing.id, data: payload }, handlers);
    else createCoupon.mutate({ data: { ...payload, isActive: false } }, handlers);
  };

  const toggleCoupon = (coupon: Coupon) => {
    updateCoupon.mutate(
      { id: coupon.id, data: { isActive: !coupon.isActive } },
      {
        onSuccess: () => {
          invalidateCoupons();
          toast.success(coupon.isActive ? `${coupon.code} paused` : `${coupon.code} activated`);
        },
        onError: error => toast.error(apiErrorMessage(error, 'Could not update coupon status.')),
      },
    );
  };

  const confirmArchive = () => {
    if (!archiveTarget) return;
    setArchiveError('');
    archiveCoupon.mutate(
      { id: archiveTarget.id },
      {
        onSuccess: () => {
          invalidateCoupons();
          toast.success(`${archiveTarget.code} archived`);
          setArchiveTarget(null);
        },
        onError: error => setArchiveError(apiErrorMessage(error, 'Could not archive this coupon.')),
      },
    );
  };

  const pending = createCoupon.isPending || updateCoupon.isPending;

  return (
    <AdminLayout>
      <div className="min-h-full px-4 py-6 sm:px-6 lg:px-9 lg:py-9">
        <header className="mb-7 flex flex-col gap-5 md:flex-row md:items-end md:justify-between">
          <div>
            <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-accent/40 bg-accent/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.16em] text-primary">
              <TicketPercent className="h-3.5 w-3.5" /> Promotions desk
            </div>
            <h1 className="text-3xl font-semibold text-primary sm:text-4xl">Coupon codes</h1>
            <p className="mt-2 max-w-xl text-sm text-muted-foreground">Set the terms, watch redemptions, and keep every offer in good order.</p>
          </div>
          <Button onClick={openCreate} className="h-11 gap-2 self-start px-5 shadow-sm md:self-auto" data-testid="button-create-coupon">
            <Plus className="h-4 w-4" /> New coupon
          </Button>
        </header>

        <section aria-label="Coupon overview" className="mb-7 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-border/70 bg-card px-5 py-4">
            <p className="text-xs font-medium uppercase tracking-[0.13em] text-muted-foreground">Live offers</p>
            <p className="mt-2 font-serif text-3xl font-semibold text-primary" data-testid="text-live-coupon-count">{activeCount}<span className="ml-2 text-sm font-sans font-normal text-muted-foreground">active now</span></p>
          </div>
          <div className="rounded-xl border border-border/70 bg-card px-5 py-4">
            <p className="text-xs font-medium uppercase tracking-[0.13em] text-muted-foreground">Redemptions</p>
            <p className="mt-2 font-serif text-3xl font-semibold text-primary" data-testid="text-redemption-count">{totalRedemptions.toLocaleString('en-IN')}<span className="ml-2 text-sm font-sans font-normal text-muted-foreground">completed</span></p>
          </div>
          <div className="flex items-center gap-3 rounded-xl border border-accent/40 bg-accent/10 px-5 py-4">
            <div className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-card text-accent-foreground"><Tag className="h-5 w-5" /></div>
            <div><p className="text-sm font-semibold text-primary">Good to know</p><p className="text-xs leading-relaxed text-muted-foreground">New coupons start paused. Activate them when the offer is ready.</p></div>
          </div>
        </section>

        <section className="overflow-hidden rounded-2xl border border-border/70 bg-card shadow-sm">
          <div className="flex flex-col gap-3 border-b border-border/70 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
            <div>
              <h2 className="font-serif text-xl font-semibold text-primary">All coupons</h2>
              <p className="mt-0.5 text-xs text-muted-foreground">{coupons.length} {coupons.length === 1 ? 'code' : 'codes'} in your promotions ledger</p>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row">
              <label className="relative block sm:w-56">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input aria-label="Search coupons" data-testid="input-search-coupons" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search by code" className="pl-9" />
              </label>
              <label className="relative">
                <select aria-label="Filter coupons" data-testid="select-coupon-filter" value={filter} onChange={event => setFilter(event.target.value)} className="h-10 w-full appearance-none rounded-md border border-input bg-card px-3 pr-9 text-sm sm:w-40">
                  <option value="all">All statuses</option>
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                  <option value="not_yet_active">Scheduled</option>
                  <option value="expired">Expired</option>
                  <option value="archived">Archived</option>
                </select>
                <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              </label>
            </div>
          </div>

          {couponsQuery.isLoading ? (
            <div className="space-y-3 p-5" aria-label="Loading coupons">
              {[0, 1, 2].map(row => <div key={row} className="h-[76px] animate-pulse rounded-lg bg-muted/70" />)}
            </div>
          ) : couponsQuery.isError ? (
            <div className="flex flex-col items-center px-6 py-16 text-center">
              <CircleAlert className="mb-3 h-8 w-8 text-destructive" />
              <p className="font-medium text-primary">Coupons could not be loaded</p>
              <p className="mt-1 text-sm text-muted-foreground">Check your connection and try again.</p>
              <Button variant="outline" className="mt-4" onClick={() => couponsQuery.refetch()}>Retry</Button>
            </div>
          ) : visibleCoupons.length === 0 ? (
            <div className="flex flex-col items-center px-6 py-16 text-center">
              <div className="mb-4 grid h-14 w-14 place-items-center rounded-full bg-secondary/15 text-secondary"><TicketPercent className="h-6 w-6" /></div>
              <p className="font-serif text-xl font-semibold text-primary">{coupons.length ? 'No matching coupons' : 'Your ledger is waiting'}</p>
              <p className="mt-1 max-w-sm text-sm text-muted-foreground">{coupons.length ? 'Try another code or status filter.' : 'Create your first offer and give customers a reason to come back.'}</p>
              {!coupons.length && <Button onClick={openCreate} className="mt-5 gap-2"><Plus className="h-4 w-4" /> Create coupon</Button>}
            </div>
          ) : (
            <>
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full min-w-[780px] text-left">
                  <thead className="bg-background/70 text-[11px] uppercase tracking-[0.12em] text-muted-foreground">
                    <tr>
                      <th className="px-5 py-3 font-semibold">Coupon</th>
                      <th className="px-4 py-3 font-semibold">Offer</th>
                      <th className="px-4 py-3 font-semibold">Usage</th>
                      <th className="px-4 py-3 font-semibold">Status</th>
                      <th className="px-4 py-3 font-semibold">Availability</th>
                      <th className="px-5 py-3 text-right font-semibold">Manage</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {visibleCoupons.map(coupon => (
                      <tr key={coupon.id} className={`transition-colors hover:bg-secondary/[0.035] ${coupon.archivedAt ? 'opacity-65' : ''}`} data-testid={`row-coupon-${coupon.id}`}>
                        <td className="px-5 py-4">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-sm font-bold tracking-wide text-primary" data-testid={`text-coupon-code-${coupon.id}`}>{coupon.code}</span>
                            {coupon.orderDateScope === 'today_only' && (
                              <span className="rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-800 dark:text-emerald-200">
                                Today Only
                              </span>
                            )}
                            {coupon.orderDateScope === 'advance_only' && (
                              <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-800 dark:text-amber-200">
                                Advance Only
                              </span>
                            )}
                          </div>
                          <div className="mt-1 text-xs text-muted-foreground">Min. order {formatRupees(coupon.minimumSubtotal)}</div>
                        </td>
                        <td className="px-4 py-4 text-sm font-medium text-primary">{couponDescription(coupon)}</td>
                        <td className="px-4 py-4">
                          <p className="text-sm font-semibold text-primary">{coupon.redemptionCount}<span className="ml-1 font-normal text-muted-foreground">used</span></p>
                          <p className="mt-0.5 text-xs text-muted-foreground">{coupon.maxRedemptions == null ? 'No total cap' : `${coupon.usageCount} / ${coupon.maxRedemptions} reserved or used`}</p>
                        </td>
                        <td className="px-4 py-4"><CouponStatus status={coupon.status} /></td>
                        <td className="px-4 py-4 text-xs leading-relaxed text-muted-foreground">
                          {coupon.startsAt || coupon.expiresAt ? <span className="inline-flex items-center gap-1.5"><Clock3 className="h-3.5 w-3.5 shrink-0" />{coupon.startsAt ? new Date(coupon.startsAt).toLocaleDateString('en-IN') : 'Now'} – {coupon.expiresAt ? new Date(coupon.expiresAt).toLocaleDateString('en-IN') : 'No end'}</span> : 'No date limit'}
                        </td>
                        <td className="px-5 py-4">
                          <div className="flex items-center justify-end gap-2">
                            {!coupon.archivedAt && <Switch aria-label={`${coupon.isActive ? 'Deactivate' : 'Activate'} ${coupon.code}`} checked={coupon.isActive} disabled={updateCoupon.isPending} onCheckedChange={() => toggleCoupon(coupon)} data-testid={`switch-coupon-${coupon.id}`} />}
                            <Button variant="ghost" size="icon" aria-label={`Edit ${coupon.code}`} onClick={() => openEdit(coupon)} data-testid={`button-edit-coupon-${coupon.id}`}><Edit3 className="h-4 w-4" /></Button>
                            {!coupon.archivedAt && <Button variant="ghost" size="icon" aria-label={`Archive ${coupon.code}`} className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive" onClick={() => { setArchiveTarget(coupon); setArchiveError(''); }} data-testid={`button-archive-coupon-${coupon.id}`}><Archive className="h-4 w-4" /></Button>}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="divide-y divide-border/60 md:hidden">
                {visibleCoupons.map(coupon => (
                  <article key={coupon.id} className={`space-y-3 p-4 ${coupon.archivedAt ? 'opacity-65' : ''}`} data-testid={`card-coupon-${coupon.id}`}>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="truncate font-mono text-base font-bold tracking-wide text-primary">{coupon.code}</p>
                          {coupon.orderDateScope === 'today_only' && (
                            <span className="rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-800 dark:text-emerald-200">
                              Today Only
                            </span>
                          )}
                          {coupon.orderDateScope === 'advance_only' && (
                            <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-800 dark:text-amber-200">
                              Advance Only
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-sm font-medium text-foreground">{couponDescription(coupon)}</p>
                      </div>
                      <CouponStatus status={coupon.status} />
                    </div>
                    <div className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-lg bg-background/70 px-3 py-2.5 text-xs">
                      <span className="text-muted-foreground">Minimum order</span><span className="text-right font-medium">{formatRupees(coupon.minimumSubtotal)}</span>
                      <span className="text-muted-foreground">Redemptions</span><span className="text-right font-medium">{coupon.redemptionCount}{coupon.maxRedemptions == null ? '' : ` / ${coupon.maxRedemptions}`}</span>
                      <span className="text-muted-foreground">Date window</span><span className="text-right font-medium">{coupon.startsAt || coupon.expiresAt ? `${coupon.startsAt ? new Date(coupon.startsAt).toLocaleDateString('en-IN') : 'Now'} – ${coupon.expiresAt ? new Date(coupon.expiresAt).toLocaleDateString('en-IN') : 'Open'}` : 'Open'}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      {!coupon.archivedAt ? <label className="flex items-center gap-2 text-xs text-muted-foreground"><Switch aria-label={`${coupon.isActive ? 'Deactivate' : 'Activate'} ${coupon.code}`} checked={coupon.isActive} disabled={updateCoupon.isPending} onCheckedChange={() => toggleCoupon(coupon)} />{coupon.isActive ? 'Live' : 'Paused'}</label> : <span />}
                      <div className="flex items-center gap-1">
                        <Button variant="outline" size="sm" className="h-9 gap-1.5" onClick={() => openEdit(coupon)} data-testid={`button-edit-coupon-mobile-${coupon.id}`}><Edit3 className="h-3.5 w-3.5" /> Edit</Button>
                        {!coupon.archivedAt && <Button variant="ghost" size="icon" aria-label={`Archive ${coupon.code}`} className="h-9 w-9 text-muted-foreground hover:text-destructive" onClick={() => { setArchiveTarget(coupon); setArchiveError(''); }} data-testid={`button-archive-coupon-mobile-${coupon.id}`}><Archive className="h-4 w-4" /></Button>}
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            </>
          )}
        </section>
        <p className="mt-4 px-1 text-xs leading-relaxed text-muted-foreground">Reserved orders count toward usage limits. Coupon codes with order history cannot be renamed, and coupons with order history cannot be archived.</p>
      </div>

      <div className={`fixed inset-0 z-[70] ${dialogOpen ? 'pointer-events-auto' : 'pointer-events-none'}`} aria-hidden={!dialogOpen}>
        <button aria-label="Close coupon editor" className={`absolute inset-0 bg-primary/35 backdrop-blur-[2px] transition-opacity ${dialogOpen ? 'opacity-100' : 'opacity-0'}`} onClick={() => setDialogOpen(false)} />
        <aside role="dialog" aria-modal="true" aria-labelledby="coupon-editor-title" inert={!dialogOpen} className={`absolute inset-y-0 right-0 flex w-full max-w-xl flex-col border-l border-border/70 bg-background shadow-2xl transition-transform duration-300 ${dialogOpen ? 'translate-x-0' : 'translate-x-full'}`}>
          <header className="flex items-start justify-between border-b border-border/70 px-5 py-5 sm:px-7">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-secondary">{editing ? 'Edit offer' : 'New offer'}</p>
              <h2 id="coupon-editor-title" className="mt-1 font-serif text-2xl font-semibold text-primary">{editing ? `Update ${editing.code}` : 'Build a coupon'}</h2>
            </div>
            <Button variant="ghost" size="icon" aria-label="Close coupon editor" onClick={() => setDialogOpen(false)}><X className="h-5 w-5" /></Button>
          </header>
          <form onSubmit={onSubmit} className="flex min-h-0 flex-1 flex-col">
            <div className="flex-1 space-y-6 overflow-y-auto px-5 py-6 sm:px-7">
              {formError && <div role="alert" className="flex gap-2 rounded-lg border border-destructive/25 bg-destructive/5 p-3 text-sm text-destructive"><CircleAlert className="mt-0.5 h-4 w-4 shrink-0" /><span>{formError}</span></div>}
              <section className="space-y-4">
                <div className="flex items-center gap-2 border-b border-border/60 pb-2"><span className="grid h-6 w-6 place-items-center rounded-full bg-primary text-[11px] font-semibold text-primary-foreground">1</span><h3 className="text-sm font-semibold text-primary">Offer details</h3></div>
                <div>
                  <label htmlFor="coupon-code" className="mb-1.5 block text-sm font-medium">Coupon code</label>
                  <Input id="coupon-code" data-testid="input-coupon-code" value={form.code} onChange={event => setField('code', event.target.value.toUpperCase().replace(/\s/g, ''))} placeholder="e.g. COASTAL10" maxLength={32} className="font-mono uppercase tracking-wider" required disabled={!!editing?.usageCount} />
                  <p className="mt-1.5 text-xs text-muted-foreground">{editing?.usageCount ? 'Code is locked because this coupon has reserved or completed order use.' : 'Letters, numbers, hyphens and underscores. Customers enter this at checkout.'}</p>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_1.3fr]">
                  <div>
                    <label htmlFor="coupon-type" className="mb-1.5 block text-sm font-medium">Discount type</label>
                    <select id="coupon-type" data-testid="select-coupon-type" value={form.discountType} onChange={event => setField('discountType', event.target.value as CouponForm['discountType'])} className="h-10 w-full rounded-md border border-input bg-card px-3 text-sm">
                      <option value="fixed">Fixed amount</option><option value="percentage">Percentage</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="coupon-value" className="mb-1.5 block text-sm font-medium">{form.discountType === 'fixed' ? 'Discount amount (₹)' : 'Discount percent (%)'}</label>
                    <Input id="coupon-value" data-testid="input-coupon-value" type="number" min="0.01" max={form.discountType === 'percentage' ? 100 : undefined} step="0.01" value={form.discountValue} onChange={event => setField('discountValue', event.target.value)} placeholder={form.discountType === 'fixed' ? '250' : '10'} required />
                  </div>
                </div>
                <div>
                  <label htmlFor="minimum-subtotal" className="mb-1.5 block text-sm font-medium">Minimum order subtotal (₹)</label>
                  <Input id="minimum-subtotal" data-testid="input-coupon-minimum" type="number" min="0" step="0.01" value={form.minimumSubtotal} onChange={event => setField('minimumSubtotal', event.target.value)} required />
                </div>
                <div>
                  <label htmlFor="coupon-order-scope" className="mb-1.5 block text-sm font-medium">Booking type / Eligible dates</label>
                  <select
                    id="coupon-order-scope"
                    data-testid="select-coupon-scope"
                    value={form.orderDateScope}
                    onChange={event => setField('orderDateScope', event.target.value as CouponForm['orderDateScope'])}
                    className="h-10 w-full rounded-md border border-input bg-card px-3 text-sm"
                  >
                    <option value="all">All delivery dates (Today &amp; Advance Booking)</option>
                    <option value="today_only">Instant / Today Only (Same-day delivery)</option>
                    <option value="advance_only">Advance Bookings Only (Tomorrow to +7 days)</option>
                  </select>
                  <p className="mt-1.5 text-xs text-muted-foreground">
                    Customers selecting an ineligible date at checkout see a warning error automatically.
                  </p>
                </div>
                {form.discountType === 'percentage' && <div>
                  <label htmlFor="maximum-discount" className="mb-1.5 block text-sm font-medium">Maximum discount (₹) <span className="font-normal text-muted-foreground">optional</span></label>
                  <Input id="maximum-discount" data-testid="input-coupon-maximum" type="number" min="0.01" step="0.01" value={form.maximumDiscountAmount} onChange={event => setField('maximumDiscountAmount', event.target.value)} placeholder="No cap" />
                </div>}
              </section>

              <section className="space-y-4">
                <div className="flex items-center gap-2 border-b border-border/60 pb-2"><span className="grid h-6 w-6 place-items-center rounded-full bg-primary text-[11px] font-semibold text-primary-foreground">2</span><h3 className="text-sm font-semibold text-primary">Timing & limits</h3></div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div><label htmlFor="coupon-start" className="mb-1.5 block text-sm font-medium">Starts <span className="font-normal text-muted-foreground">optional</span></label><Input id="coupon-start" data-testid="input-coupon-starts" type="datetime-local" value={form.startsAt} onChange={event => setField('startsAt', event.target.value)} /></div>
                  <div><label htmlFor="coupon-end" className="mb-1.5 block text-sm font-medium">Ends <span className="font-normal text-muted-foreground">optional</span></label><Input id="coupon-end" data-testid="input-coupon-expires" type="datetime-local" value={form.expiresAt} onChange={event => setField('expiresAt', event.target.value)} /></div>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div><label htmlFor="coupon-max-redemptions" className="mb-1.5 block text-sm font-medium">Total redemptions</label><Input id="coupon-max-redemptions" data-testid="input-coupon-max-redemptions" type="number" min="1" step="1" value={form.maxRedemptions} onChange={event => setField('maxRedemptions', event.target.value)} placeholder="Unlimited" /></div>
                  <div><label htmlFor="coupon-per-customer" className="mb-1.5 block text-sm font-medium">Per customer</label><Input id="coupon-per-customer" data-testid="input-coupon-per-customer" type="number" min="1" step="1" value={form.maxRedemptionsPerCustomer} onChange={event => setField('maxRedemptionsPerCustomer', event.target.value)} placeholder="Unlimited" /></div>
                </div>
                <div className="flex items-center justify-between rounded-xl border border-border/70 bg-card px-4 py-3">
                  <div><p className="text-sm font-semibold text-primary">Make offer live</p><p className="mt-0.5 text-xs text-muted-foreground">{editing ? 'Customers can redeem this code while it is active.' : 'New coupons default to paused.'}</p></div>
                  <Switch checked={form.isActive} onCheckedChange={checked => setField('isActive', checked)} aria-label="Make coupon active" data-testid="switch-coupon-active" disabled={!editing} />
                </div>
                {!editing && <p className="rounded-lg bg-secondary/10 px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">This coupon will be created inactive. You can activate it from the coupon list once everything is ready.</p>}
              </section>
            </div>
            <footer className="flex gap-3 border-t border-border/70 bg-card px-5 py-4 sm:px-7">
              <Button type="button" variant="outline" className="flex-1" onClick={() => setDialogOpen(false)}>Cancel</Button>
              <Button type="submit" className="flex-1 gap-2" disabled={pending} data-testid="button-save-coupon">{pending ? 'Saving…' : <><Check className="h-4 w-4" />{editing ? 'Save changes' : 'Create coupon'}</>}</Button>
            </footer>
          </form>
        </aside>
      </div>

      <AlertDialog open={!!archiveTarget} onOpenChange={open => { if (!open) { setArchiveTarget(null); setArchiveError(''); } }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="font-serif text-xl">Archive {archiveTarget?.code}?</AlertDialogTitle>
            <AlertDialogDescription>This removes the coupon from everyday use. If reserved or completed orders reference it, the server will prevent archiving and preserve the history.</AlertDialogDescription>
          </AlertDialogHeader>
          {archiveError && <p role="alert" className="rounded-md border border-destructive/25 bg-destructive/5 p-3 text-sm text-destructive">{archiveError}</p>}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={archiveCoupon.isPending}>Keep coupon</AlertDialogCancel>
            <AlertDialogAction disabled={archiveCoupon.isPending} onClick={event => { event.preventDefault(); confirmArchive(); }} className="bg-destructive text-destructive-foreground hover:bg-destructive/90" data-testid="button-confirm-archive">{archiveCoupon.isPending ? 'Archiving…' : 'Archive coupon'}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </AdminLayout>
  );
}
