import { create } from 'zustand';
import type { Product, PackOption } from '@workspace/api-client-react';

export interface CartItem {
  product: Product;
  pack: PackOption;
  /** number of packs */
  quantity: number;
  /** total weight for the line in kg */
  weightKg: number;
}

export const packWeightKg = (p: PackOption) => p.weightGrams / 1000;
export const lineKey = (productId: number, packId: string) => `${productId}:${packId}`;
export const itemKey = (i: CartItem) => lineKey(i.product.id, i.pack.id);
export const getPacks = (p: Product): PackOption[] =>
  p.packOptions && p.packOptions.length
    ? p.packOptions
    : [{ id: 'default', label: '1 kg', weightGrams: 1000, price: p.pricePerKg }];

const build = (product: Product, pack: PackOption, quantity: number): CartItem => ({
  product, pack, quantity, weightKg: Math.round(packWeightKg(pack) * quantity * 1000) / 1000,
});

function load(): CartItem[] {
  try {
    const raw = JSON.parse(localStorage.getItem('cart_items') || '[]');
    return raw.flatMap((item: any) => {
      if (!item?.product) return [];
      if (item.pack && item.quantity) return [item as CartItem];
      const weightKg = Number(item.weightKg);
      if (!Number.isFinite(weightKg) || weightKg <= 0) return [];
      const pack: PackOption = {
        id: 'default',
        label: `${weightKg} kg`,
        weightGrams: Math.round(weightKg * 1000),
        price: Number(item.product.pricePerKg) * weightKg,
      };
      return [build(item.product, pack, 1)];
    });
  } catch { return []; }
}
const persist = (items: CartItem[]) => localStorage.setItem('cart_items', JSON.stringify(items));

function loadPreferredDate(): string | null {
  try {
    const val = localStorage.getItem('preferred_delivery_date');
    return val && /^\d{4}-\d{2}-\d{2}$/.test(val) ? val : null;
  } catch {
    return null;
  }
}

interface CartState {
  items: CartItem[];
  preferredDeliveryDate: string | null;
  setPreferredDeliveryDate: (date: string | null) => void;
  addItem: (product: Product, pack: PackOption, quantity?: number) => void;
  removeItem: (productId: number, packId: string) => void;
  updateQuantity: (productId: number, packId: string, quantity: number) => void;
  syncCatalog: (products: Product[]) => void;
  clearCart: () => void;
  getTotal: () => number;
}

export const useCartStore = create<CartState>((set, get) => ({
  items: load(),
  preferredDeliveryDate: loadPreferredDate(),
  setPreferredDeliveryDate: (date) => {
    try {
      if (date) localStorage.setItem('preferred_delivery_date', date);
      else localStorage.removeItem('preferred_delivery_date');
    } catch {
      // Ignore storage errors
    }
    set({ preferredDeliveryDate: date });
  },
  addItem: (product, pack, quantity = 1) =>
    set((s) => {
      const k = lineKey(product.id, pack.id);
      const ex = s.items.find((i) => itemKey(i) === k);
      const items = ex
        ? s.items.map((i) => (itemKey(i) === k ? build(product, pack, i.quantity + quantity) : i))
        : [...s.items, build(product, pack, quantity)];
      persist(items);
      return { items };
    }),
  removeItem: (productId, packId) =>
    set((s) => {
      const items = s.items.filter((i) => itemKey(i) !== lineKey(productId, packId));
      persist(items);
      return { items };
    }),
  updateQuantity: (productId, packId, quantity) =>
    set((s) => {
      const k = lineKey(productId, packId);
      const items = s.items.map((i) => (itemKey(i) === k ? build(i.product, i.pack, quantity) : i));
      persist(items);
      return { items };
    }),
  syncCatalog: (products) =>
    set((state) => {
      const catalog = new Map(products.map((product) => [product.id, product]));
      const items = state.items.map((item) => {
        const product = catalog.get(item.product.id);
        const pack = product && getPacks(product).find((candidate) => candidate.id === item.pack.id);
        return product && pack ? build(product, pack, item.quantity) : item;
      });
      persist(items);
      return { items };
    }),
  clearCart: () => {
    localStorage.removeItem('cart_items');
    localStorage.removeItem('preferred_delivery_date');
    set({ items: [], preferredDeliveryDate: null });
  },
  getTotal: () => get().items.reduce((totalCents, item) => totalCents + Math.round(item.pack.price * 100) * item.quantity, 0) / 100,
}));
