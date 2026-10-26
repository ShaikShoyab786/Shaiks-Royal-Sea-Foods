import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { useLocation } from 'wouter';
import { Download, MoreHorizontal, Share2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

const INSTALL_DISMISSED_KEY = 'royal-sea-foods-install-banner-dismissed';

type InstallOutcome = { outcome: 'accepted' | 'dismissed' };
type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<InstallOutcome>;
};

type InstallContextValue = {
  installed: boolean;
  startInstall: () => Promise<void>;
};

const InstallContext = createContext<InstallContextValue | null>(null);

function isStandaloneApp() {
  if (typeof window === 'undefined') return false;
  const displayModeStandalone = window.matchMedia?.('(display-mode: standalone)').matches ?? false;
  const iosStandalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return displayModeStandalone || iosStandalone;
}

function isAppleMobileDevice() {
  if (typeof navigator === 'undefined') return false;
  return /iPhone|iPad|iPod/i.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

function readBannerDismissed() {
  try {
    return window.sessionStorage.getItem(INSTALL_DISMISSED_KEY) === 'true';
  } catch {
    return false;
  }
}

export function InstallAppButton({
  compact = false,
  className = '',
  onClick,
}: {
  compact?: boolean;
  className?: string;
  onClick?: () => void;
}) {
  const installContext = useContext(InstallContext);
  if (!installContext) throw new Error('InstallAppButton must be used inside PwaInstallExperience');
  if (installContext.installed) return null;

  return (
    <Button
      type="button"
      variant="outline"
      size={compact ? 'icon' : 'sm'}
      className={`shrink-0 border-primary/30 text-primary hover:bg-primary/10 ${className}`}
      aria-label="Install Royal Sea Foods app"
      title="Install app"
      data-testid="button-install-app"
      onClick={() => {
        onClick?.();
        void installContext.startInstall();
      }}
    >
      <Download className="h-4 w-4" />
      {!compact && <span className="ml-2">Install App</span>}
    </Button>
  );
}

export function PwaInstallExperience({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  const [deferredPrompt, setDeferredPrompt] = useState<InstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(isStandaloneApp);
  const [isAppleMobile, setIsAppleMobile] = useState(isAppleMobileDevice);
  const [guideOpen, setGuideOpen] = useState(false);
  const [delayElapsed, setDelayElapsed] = useState(false);
  const [bannerDismissed, setBannerDismissed] = useState(readBannerDismissed);
  const [blockingDialogOpen, setBlockingDialogOpen] = useState(false);

  const dismissBanner = useCallback(() => {
    setBannerDismissed(true);
    try {
      window.sessionStorage.setItem(INSTALL_DISMISSED_KEY, 'true');
    } catch {
      // The banner stays dismissed for this mounted session if storage is unavailable.
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => setDelayElapsed(true), 10_000);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    const onBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      setDeferredPrompt(event as InstallPromptEvent);
    };
    const onAppInstalled = () => {
      setInstalled(true);
      setDeferredPrompt(null);
      dismissBanner();
    };
    const displayMode = window.matchMedia('(display-mode: standalone)');
    const onDisplayModeChange = () => setInstalled(isStandaloneApp());

    window.addEventListener('beforeinstallprompt', onBeforeInstallPrompt);
    window.addEventListener('appinstalled', onAppInstalled);
    displayMode.addEventListener?.('change', onDisplayModeChange);

    if ('serviceWorker' in navigator) {
      void navigator.serviceWorker
        .register(`${import.meta.env.BASE_URL}service-worker.js`)
        .catch((error) => {
          console.warn('[PWA] Service worker registration failed; the site remains usable.', error);
        });
    }

    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstallPrompt);
      window.removeEventListener('appinstalled', onAppInstalled);
      displayMode.removeEventListener?.('change', onDisplayModeChange);
    };
  }, [dismissBanner]);

  useEffect(() => {
    setIsAppleMobile(isAppleMobileDevice());
  }, []);

  useEffect(() => {
    const updateBlockingDialog = () => {
      setBlockingDialogOpen(Boolean(document.querySelector('[role="dialog"], [role="alertdialog"]')));
    };
    const observer = new MutationObserver(updateBlockingDialog);
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['data-state'],
    });
    updateBlockingDialog();
    return () => observer.disconnect();
  }, []);

  const startInstall = useCallback(async () => {
    dismissBanner();
    if (installed) return;

    if (deferredPrompt) {
      try {
        await deferredPrompt.prompt();
        const choice = await deferredPrompt.userChoice;
        setDeferredPrompt(null);
        if (choice.outcome === 'accepted') setInstalled(true);
        return;
      } catch (error) {
        console.warn('[PWA] Native installation prompt was unavailable.', error);
        setDeferredPrompt(null);
      }
    }
    setGuideOpen(true);
  }, [deferredPrompt, dismissBanner, installed]);

  const contextValue = useMemo(
    () => ({ installed, startInstall }),
    [installed, startInstall],
  );
  const isStorefrontPage = location === '/' || location === '/products' || location.startsWith('/products/');
  const showBanner = isStorefrontPage
    && delayElapsed
    && !installed
    && !bannerDismissed
    && !blockingDialogOpen;

  return (
    <InstallContext.Provider value={contextValue}>
      {children}
      {showBanner && (
        <aside
          role="region"
          aria-label="Install Royal Sea Foods"
          data-testid="pwa-install-banner"
          className="fixed inset-x-3 bottom-3 z-40 mx-auto max-w-2xl rounded-2xl border border-primary/20 bg-card p-4 shadow-2xl sm:inset-x-6 sm:bottom-5 sm:p-5"
          style={{ marginBottom: 'env(safe-area-inset-bottom)' }}
        >
          <div className="flex items-start gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <Download className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="font-serif text-base font-bold text-foreground">Shop with our app</p>
              <p className="mt-1 text-sm text-muted-foreground">
                Enjoy a convenient way to order fresh seafood.
              </p>
              <Button
                type="button"
                size="sm"
                className="mt-3"
                data-testid="button-install-app-banner"
                onClick={() => void startInstall()}
              >
                <Download className="mr-2 h-4 w-4" />
                Install App
              </Button>
            </div>
            <button
              type="button"
              aria-label="Dismiss install app banner"
              data-testid="button-dismiss-install-banner"
              className="rounded-md p-2 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              onClick={dismissBanner}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </aside>
      )}
      <Dialog open={guideOpen} onOpenChange={setGuideOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {isAppleMobile ? 'Add Royal Sea Foods to your Home Screen' : 'Install Royal Sea Foods'}
            </DialogTitle>
            <DialogDescription>
              {isAppleMobile
                ? 'Use Safari’s built-in option to add this store to your Home Screen.'
                : 'This browser does not currently offer an automatic install prompt. You can still add the site from its browser menu when that option is available.'}
            </DialogDescription>
          </DialogHeader>
          {isAppleMobile ? (
            <ol className="space-y-3 text-sm text-foreground">
              <li className="flex items-start gap-3">
                <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                  <Share2 className="h-4 w-4" aria-hidden="true" />
                </span>
                <span>In Safari, tap the Share button at the bottom of the screen.</span>
              </li>
              <li className="flex items-start gap-3">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">2</span>
                <span>Scroll the share sheet and choose “Add to Home Screen.”</span>
              </li>
              <li className="flex items-start gap-3">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">3</span>
                <span>Tap “Add” to finish. If this page is open in another iPhone browser, open it in Safari first.</span>
              </li>
            </ol>
          ) : (
            <div className="space-y-3 text-sm text-foreground">
              <p className="flex items-start gap-3">
                <MoreHorizontal className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
                Open your browser’s menu and look for “Install app” or “Add to Home Screen.”
              </p>
              <p className="flex items-start gap-3 text-muted-foreground">
                <Download className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
                The exact option depends on your browser. This site will continue to work in the browser if installation is unavailable.
              </p>
            </div>
          )}
          <DialogFooter>
            <Button type="button" onClick={() => setGuideOpen(false)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </InstallContext.Provider>
  );
}
