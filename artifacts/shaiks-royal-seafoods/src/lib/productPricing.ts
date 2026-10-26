import type { PackOption } from '@workspace/api-client-react';

export function roundCurrency(value: number): number {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return 0;
  return Math.round((amount + Number.EPSILON) * 100) / 100;
}

export function formatRupees(value: number): string {
  const rounded = roundCurrency(value);
  return `₹${new Intl.NumberFormat('en-IN', {
    maximumFractionDigits: 2,
  }).format(rounded)}`;
}

export function getPackPricing(pack: PackOption) {
  const regularPrice = roundCurrency(pack.regularPrice ?? pack.price);
  const offerPrice = roundCurrency(pack.offerPrice ?? pack.price);
  const discountEnabled =
    pack.discountEnabled === true &&
    regularPrice > 0 &&
    offerPrice > 0 &&
    offerPrice < regularPrice;
  const savings = discountEnabled ? roundCurrency(regularPrice - offerPrice) : 0;

  return {
    regularPrice,
    offerPrice,
    sellingPrice: discountEnabled ? offerPrice : regularPrice,
    discountEnabled,
    savings,
    discountPercent: discountEnabled ? Math.round((savings / regularPrice) * 100) : 0,
  };
}
