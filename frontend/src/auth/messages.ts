import { AuthFlowError, type AuthFailure } from "./AuthProvider";

type Step = "google" | "email" | "code";

const FALLBACK: Record<Step, string> = {
  google: "Couldn't sign in with Google. Try again.",
  email: "Couldn't send the link. Try again.",
  code: "That code didn't work. Try again or resend.",
};

/**
 * What to tell someone when a sign-in step fails; "" means say nothing (they canceled).
 * In development builds a Google window that closed without coming back names the redirect
 * URL to allow in Supabase: a missing allow-list entry looks exactly like a cancel.
 */
export function authErrorMessage(error: unknown, step: Step, dev: boolean = __DEV__): string {
  const reason: AuthFailure = error instanceof AuthFlowError ? error.reason : "failed";
  switch (reason) {
    case "cancelled": {
      const url = error instanceof AuthFlowError ? error.redirectUrl : undefined;
      return dev && step === "google" && url
        ? `Didn't come back from Google? Add ${url} to Supabase → Authentication → URL Configuration → Redirect URLs.`
        : "";
    }
    case "provider_disabled":
      return "Google sign-in isn't available right now. Use email instead.";
    case "rate_limited":
      return step === "code" ? "Too many tries. Wait a minute, then try again." : "Too many emails just now. Wait a minute, then try again.";
    case "invalid_code":
      return step === "google" ? FALLBACK.google : "That code has expired or isn't right. Try again or resend.";
    case "email_not_sent":
      return "Lately couldn't send the sign-in email just now. Try again in a few minutes, or continue with Google.";
    case "network":
      return "Couldn't reach the sign-in service. Check your connection.";
    default:
      return FALLBACK[step];
  }
}
