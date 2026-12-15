import { RAZORPAY_ENABLED, RZ_KEY_ID } from "../config/env";

export { RAZORPAY_ENABLED, RZ_KEY_ID };
export const PAYMENT_UNAVAILABLE = "Online payments are unavailable in this version of the app. Contact support for help.";

export function requireRazorpay() {
  if (!RAZORPAY_ENABLED) throw new Error(PAYMENT_UNAVAILABLE);
}
