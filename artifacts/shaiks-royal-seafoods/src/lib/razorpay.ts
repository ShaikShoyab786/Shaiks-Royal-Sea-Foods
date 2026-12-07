export interface RazorpaySuccessResponse {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

interface RazorpayOptions {
  key: string;
  amount: number;
  currency: string;
  name: string;
  description: string;
  order_id: string;
  prefill?: {
    name?: string;
    email?: string;
    contact?: string;
  };
  theme?: {
    color?: string;
  };
  config?: {
    display?: {
      blocks?: Record<string, { name: string; instruments: Array<{ method: string }> }>;
      sequence?: string[];
      preferences?: {
        show_default_blocks?: boolean;
      };
    };
  };
  modal?: {
    ondismiss?: () => void;
    escape?: boolean;
    backdropclose?: boolean;
  };
  handler: (response: RazorpaySuccessResponse) => void;
}

interface RazorpayInstance {
  open: () => void;
  on: (event: string, listener: (payload: any) => void) => void;
}

type RazorpayConstructor = new (options: RazorpayOptions) => RazorpayInstance;

let razorpayScriptPromise: Promise<RazorpayConstructor> | null = null;

export function loadRazorpayCheckout(): Promise<RazorpayConstructor> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("Razorpay Checkout is only available in a browser."));
  }
  const existing = (window as unknown as { Razorpay?: RazorpayConstructor }).Razorpay;
  if (existing) {
    return Promise.resolve(existing);
  }
  if (!razorpayScriptPromise) {
    razorpayScriptPromise = new Promise((resolve, reject) => {
      const existingScript = document.getElementById("razorpay-checkout-js") as HTMLScriptElement | null;
      if (existingScript) {
        existingScript.addEventListener("load", () => {
          const loaded = (window as unknown as { Razorpay?: RazorpayConstructor }).Razorpay;
          if (loaded) resolve(loaded);
          else reject(new Error("Razorpay Checkout did not initialize."));
        }, { once: true });
        existingScript.addEventListener("error", () => {
          razorpayScriptPromise = null;
          reject(new Error("Could not load Razorpay Checkout."));
        }, { once: true });
        return;
      }

      const script = document.createElement("script");
      script.id = "razorpay-checkout-js";
      script.src = "https://checkout.razorpay.com/v1/checkout.js";
      script.async = true;
      script.onload = () => {
        const loaded = (window as unknown as { Razorpay?: RazorpayConstructor }).Razorpay;
        if (loaded) resolve(loaded);
        else reject(new Error("Razorpay Checkout did not initialize."));
      };
      script.onerror = () => {
        razorpayScriptPromise = null;
        reject(new Error("Could not load Razorpay Checkout. Check your internet connection."));
      };
      document.head.appendChild(script);
    });
  }
  return razorpayScriptPromise;
}

export async function openRazorpayUpiCheckout(params: {
  keyId: string;
  razorpayOrderId: string;
  amountPaise: number;
  currency: string;
  businessName: string;
  prefill: {
    name: string;
    email: string;
    contact: string;
  };
  onSuccess: (response: RazorpaySuccessResponse) => void;
  onDismiss: () => void;
  onFailure: (reason: string) => void;
}): Promise<void> {
  const Razorpay = await loadRazorpayCheckout();
  let paymentCompletedOrDismissed = false;

  const instance = new Razorpay({
    key: params.keyId,
    amount: params.amountPaise,
    currency: params.currency,
    name: params.businessName,
    description: "UPI Order Payment",
    order_id: params.razorpayOrderId,
    prefill: params.prefill,
    theme: {
      color: "#082B3A",
    },
    config: {
      display: {
        blocks: {
          upi: {
            name: "Pay via UPI",
            instruments: [{ method: "upi" }],
          },
        },
        sequence: ["block.upi"],
        preferences: {
          show_default_blocks: false,
        },
      },
    },
    modal: {
      backdropclose: false,
      ondismiss: () => {
        if (!paymentCompletedOrDismissed) {
          paymentCompletedOrDismissed = true;
          params.onDismiss();
        }
      },
    },
    handler: (response) => {
      if (!paymentCompletedOrDismissed) {
        paymentCompletedOrDismissed = true;
        params.onSuccess(response);
      }
    },
  });

  // Never lock out future retries inside the open Razorpay modal when payment.failed fires:
  // customers can cancel/fail inside a UPI app and succeed with GPay/PhonePe right afterward.
  instance.on("payment.failed", (event: any) => {
    const reason =
      event?.error?.description ||
      event?.error?.reason ||
      "UPI payment attempt did not succeed. You can retry inside the window.";
    params.onFailure(reason);
  });

  instance.open();
}
