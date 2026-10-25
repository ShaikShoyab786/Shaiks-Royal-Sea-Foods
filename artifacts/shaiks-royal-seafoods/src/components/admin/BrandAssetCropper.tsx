import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';
import { Button } from '@/components/ui/button';

type CropKind = 'logo' | 'favicon';
type CropFiles = { logo?: File; favicon: File };

type BrandAssetCropperProps = {
  file: File;
  kind: CropKind;
  busy?: boolean;
  onCancel: () => void;
  onSave: (files: CropFiles) => void;
};

const VIEW_SIZE = 320;
const FAVICON_SIZE = 192;

function canvasFile(canvas: HTMLCanvasElement, name: string): Promise<File> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => {
      if (!blob) {
        reject(new Error('Could not create a transparent PNG from this image.'));
        return;
      }
      resolve(new File([blob], name, { type: 'image/png' }));
    }, 'image/png');
  });
}

export function BrandAssetCropper({ file, kind, busy = false, onCancel, onSave }: BrandAssetCropperProps) {
  const imageCanvasRef = useRef<HTMLCanvasElement>(null);
  const faviconCanvasRef = useRef<HTMLCanvasElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const pointerRef = useRef<{ x: number; y: number } | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const onCancelRef = useRef(onCancel);
  const busyRef = useRef(busy);
  onCancelRef.current = onCancel;
  busyRef.current = busy;
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [loadError, setLoadError] = useState('');
  const [rendered, setRendered] = useState(false);
  const [preparing, setPreparing] = useState(false);

  useEffect(() => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      setImage(img);
      setOffset({ x: 0, y: 0 });
      setZoom(1);
      setLoadError('');
      setRendered(false);
    };
    img.onerror = () => setLoadError('This image could not be opened. Choose another image.');
    img.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);

  useEffect(() => {
    returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialogRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busyRef.current) onCancelRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      returnFocusRef.current?.focus();
    };
  }, []);

  const geometry = useCallback(() => {
    if (!image) return null;
    const base = Math.max(VIEW_SIZE / image.naturalWidth, VIEW_SIZE / image.naturalHeight);
    const scale = base * zoom;
    const width = image.naturalWidth * scale;
    const height = image.naturalHeight * scale;
    const limitX = Math.max(0, (width - VIEW_SIZE) / 2);
    const limitY = Math.max(0, (height - VIEW_SIZE) / 2);
    const x = Math.max(-limitX, Math.min(limitX, offset.x));
    const y = Math.max(-limitY, Math.min(limitY, offset.y));
    return { width, height, x: (VIEW_SIZE - width) / 2 + x, y: (VIEW_SIZE - height) / 2 + y };
  }, [image, offset, zoom]);

  useEffect(() => {
    const canvas = imageCanvasRef.current;
    const iconCanvas = faviconCanvasRef.current;
    const coords = geometry();
    if (!canvas || !iconCanvas || !image || !coords) return;
    const paint = (target: HTMLCanvasElement) => {
      const ctx = target.getContext('2d');
      if (!ctx) return;
      const ratio = target.width / VIEW_SIZE;
      ctx.clearRect(0, 0, target.width, target.height);
      ctx.save();
      ctx.beginPath();
      ctx.arc(target.width / 2, target.height / 2, target.width / 2, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(image, coords.x * ratio, coords.y * ratio, coords.width * ratio, coords.height * ratio);
      ctx.restore();
    };
    paint(canvas);
    paint(iconCanvas);
    setRendered(true);
  }, [geometry, image]);

  const reset = () => {
    setZoom(1);
    setOffset({ x: 0, y: 0 });
  };

  const saveCrop = async () => {
    const previewCanvas = imageCanvasRef.current;
    const iconCanvas = faviconCanvasRef.current;
    if (!previewCanvas || !iconCanvas || !rendered || busy || preparing) return;
    setPreparing(true);
    try {
      const favicon = await canvasFile(iconCanvas, 'royal-seafoods-favicon.png');
      if (kind === 'logo') {
        const logo = await canvasFile(previewCanvas, 'royal-seafoods-logo.png');
        onSave({ logo, favicon });
      } else {
        onSave({ favicon });
      }
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'Could not prepare this image.');
    } finally {
      setPreparing(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-end justify-center bg-[#071c27]/70 p-0 backdrop-blur-sm sm:items-center sm:p-5" onMouseDown={event => { if (event.target === event.currentTarget && !busy) onCancel(); }}>
      <section
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="brand-crop-title"
        tabIndex={-1}
        onKeyDown={event => {
          if (event.key !== 'Tab') return;
          const focusable = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])'));
          if (!focusable.length) return;
          const first = focusable[0];
          const last = focusable[focusable.length - 1];
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
          }
        }}
        className="max-h-[96dvh] w-full max-w-3xl overflow-y-auto rounded-t-2xl border border-[#d8c28f] bg-[#faf8f1] shadow-2xl outline-none sm:rounded-2xl"
      >
        <header className="flex items-start justify-between gap-4 border-b border-[#e7ddc7] px-5 py-4 sm:px-7">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[.2em] text-[#947329]">Site identity / crop studio</p>
            <h2 id="brand-crop-title" className="mt-1 font-serif text-2xl font-semibold text-[#102d3a]">Position your {kind === 'logo' ? 'logo' : 'favicon'}</h2>
            <p className="mt-1 max-w-xl text-sm leading-relaxed text-[#65737a]">Move and scale the artwork until the crown, seafood, and border sit comfortably inside the circle.</p>
          </div>
          <button type="button" aria-label="Cancel crop" onClick={onCancel} disabled={busy} className="rounded-full border border-[#d8c28f] px-3 py-1.5 text-xs font-medium text-[#102d3a] hover:bg-[#efe8d7] disabled:opacity-50" data-testid="button-close-brand-crop">Close</button>
        </header>

        <div className="grid gap-6 p-5 sm:grid-cols-[minmax(0,1fr)_190px] sm:p-7">
          <div className="min-w-0">
            <div className="mb-2 flex items-center justify-between">
              <label htmlFor="brand-crop-zoom" className="text-xs font-semibold uppercase tracking-wider text-[#405761]">Crop position</label>
              <span className="font-mono text-xs text-[#947329]">{Math.round(zoom * 100)}%</span>
            </div>
            <div
              className="mx-auto aspect-square w-full max-w-[320px] touch-none cursor-grab overflow-hidden rounded-full border-[5px] border-[#c79b3c] bg-[linear-gradient(45deg,#e8e3d7_25%,transparent_25%),linear-gradient(-45deg,#e8e3d7_25%,transparent_25%),linear-gradient(45deg,transparent_75%,#e8e3d7_75%),linear-gradient(-45deg,transparent_75%,#e8e3d7_75%)] bg-[length:18px_18px] bg-[position:0_0,0_9px,9px_-9px,-9px_0] shadow-[0_10px_28px_rgba(13,43,56,.13)] active:cursor-grabbing"
              onPointerDown={event => {
                pointerRef.current = { x: event.clientX, y: event.clientY };
                event.currentTarget.setPointerCapture(event.pointerId);
              }}
              onPointerMove={event => {
                if (!pointerRef.current) return;
                const rect = event.currentTarget.getBoundingClientRect();
                const ratio = VIEW_SIZE / rect.width;
                const dx = (event.clientX - pointerRef.current.x) * ratio;
                const dy = (event.clientY - pointerRef.current.y) * ratio;
                pointerRef.current = { x: event.clientX, y: event.clientY };
                setOffset(current => ({ x: current.x + dx, y: current.y + dy }));
              }}
              onPointerUp={() => { pointerRef.current = null; }}
              onPointerCancel={() => { pointerRef.current = null; }}
              role="group"
              tabIndex={0}
              aria-label="Circular crop area. Drag to reposition the image, or use the arrow keys."
              aria-describedby="brand-crop-instructions"
              onKeyDown={event => {
                const step = event.shiftKey ? 20 : 5;
                if (event.key === 'ArrowLeft') setOffset(current => ({ ...current, x: current.x - step }));
                else if (event.key === 'ArrowRight') setOffset(current => ({ ...current, x: current.x + step }));
                else if (event.key === 'ArrowUp') setOffset(current => ({ ...current, y: current.y - step }));
                else if (event.key === 'ArrowDown') setOffset(current => ({ ...current, y: current.y + step }));
                else return;
                event.preventDefault();
              }}
              data-testid="area-brand-crop"
            >
              <canvas ref={imageCanvasRef} width={VIEW_SIZE} height={VIEW_SIZE} className="block h-full w-full" />
            </div>
            <div className="mx-auto mt-4 flex max-w-[320px] items-center gap-3">
              <ZoomOut className="h-4 w-4 shrink-0 text-[#51656c]" aria-hidden="true" />
              <input id="brand-crop-zoom" type="range" min="1" max="3" step="0.01" value={zoom} onChange={event => setZoom(Number(event.target.value))} className="h-2 w-full accent-[#b48a2d]" aria-label="Zoom crop" data-testid="input-brand-crop-zoom" />
              <ZoomIn className="h-4 w-4 shrink-0 text-[#51656c]" aria-hidden="true" />
            </div>
            <p id="brand-crop-instructions" className="mt-2 text-center text-xs text-[#6b787d]">Drag or focus this area and use the arrow keys to reposition · use the slider to zoom</p>
          </div>

          <aside className="flex flex-row items-center justify-center gap-5 border-t border-[#e7ddc7] pt-4 sm:flex-col sm:justify-start sm:border-l sm:border-t-0 sm:pl-5 sm:pt-0">
            <div className="text-center">
               <p className="mb-2 text-[10px] font-semibold uppercase tracking-[.16em] text-[#51656c]">{kind === 'logo' ? 'Navbar logo preview' : 'Circular favicon crop'}</p>
              <div className="rounded-full border border-[#d9c795] bg-[linear-gradient(45deg,#e8e3d7_25%,transparent_25%),linear-gradient(-45deg,#e8e3d7_25%,transparent_25%),linear-gradient(45deg,transparent_75%,#e8e3d7_75%),linear-gradient(-45deg,transparent_75%,#e8e3d7_75%)] bg-[length:12px_12px] bg-[position:0_0,0_6px,6px_-6px,-6px_0] p-1">
               <canvas ref={faviconCanvasRef} width={FAVICON_SIZE} height={FAVICON_SIZE} className="h-20 w-20 rounded-full sm:h-24 sm:w-24" aria-label="Favicon crop preview" />
              </div>
              <p className="mt-1 text-[10px] text-[#6b787d]">Transparent PNG</p>
            </div>
            <div className="text-center">
              <p className="mb-2 text-[10px] font-semibold uppercase tracking-[.16em] text-[#51656c]">Browser icon</p>
              <div className="rounded-xl border border-[#d9c795] bg-[linear-gradient(45deg,#e8e3d7_25%,transparent_25%),linear-gradient(-45deg,#e8e3d7_25%,transparent_25%),linear-gradient(45deg,transparent_75%,#e8e3d7_75%),linear-gradient(-45deg,transparent_75%,#e8e3d7_75%)] bg-[length:10px_10px] bg-[position:0_0,0_5px,5px_-5px,-5px_0] p-2">
               <canvas width={48} height={48} role="img" aria-label="Small favicon preview" className="h-10 w-10 rounded-full" ref={node => {
                  if (!node || !image) return;
                  const ctx = node.getContext('2d');
                  const coords = geometry();
                  if (!ctx || !coords) return;
                  ctx.clearRect(0, 0, 48, 48);
                  ctx.save();
                  ctx.beginPath();
                  ctx.arc(24, 24, 24, 0, Math.PI * 2);
                  ctx.clip();
                  const ratio = 48 / VIEW_SIZE;
                  ctx.drawImage(image, coords.x * ratio, coords.y * ratio, coords.width * ratio, coords.height * ratio);
                  ctx.restore();
                }} />
              </div>
              <p className="mt-1 text-[10px] text-[#6b787d]">48 × 48 preview</p>
            </div>
          </aside>
        </div>

        {loadError && <p role="alert" className="mx-5 mb-4 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800 sm:mx-7">{loadError}</p>}
        <footer className="flex flex-col-reverse gap-2 border-t border-[#e7ddc7] bg-[#f4f0e6] px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-7">
          <Button type="button" variant="ghost" onClick={reset} disabled={busy} className="gap-2 self-start text-[#405761]" data-testid="button-reset-brand-crop"><RotateCcw className="h-4 w-4" />Reset position</Button>
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={onCancel} disabled={busy} data-testid="button-cancel-brand-crop">Cancel</Button>
            <Button type="button" onClick={() => void saveCrop()} disabled={!rendered || !!loadError || busy || preparing} className="gap-2 bg-[#0d3444] text-white hover:bg-[#17495b]" data-testid="button-save-brand-crop">
              <Check className="h-4 w-4" />{busy ? 'Uploading assets…' : preparing ? 'Preparing PNG…' : 'Use this crop'}
            </Button>
          </div>
        </footer>
      </section>
    </div>
  );
}
