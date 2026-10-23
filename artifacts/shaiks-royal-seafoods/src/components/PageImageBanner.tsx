export function PageImageBanner({ src, label, className = '' }: { src: string; label: string; className?: string }) {
  if (!src) return null;
  return (
    <div className={`relative mb-6 h-28 overflow-hidden rounded-2xl border border-primary/20 bg-secondary/20 ${className}`} data-testid={`image-banner-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}>
      <img src={src} alt="" aria-hidden="true" className="h-full w-full object-cover" />
      <div className="absolute inset-0 bg-gradient-to-r from-background/65 to-transparent" />
      <span className="absolute bottom-3 left-4 text-[10px] font-semibold uppercase tracking-[0.2em] text-foreground/80">{label}</span>
    </div>
  );
}
