import { ConvexProviderWithAuthKit } from "@convex-dev/workos";
import { AuthKitProvider, useAuth } from "@workos-inc/authkit-react";
import { useConvexAuth, type ConvexReactClient } from "convex/react";
import { createContext, useContext, type ReactNode } from "react";
import type { AuthKitConfig } from "./config";

export type Account = {
  /** The person signed in to WorkOS, or `null` for a guest. */
  user: { name: string; email: string } | null;
  loading: boolean;
  /** Whether Convex accepts the sign-in. Runs are only saved to "My runs" when it does. */
  convexAuth: "none" | "checking" | "accepted" | "rejected";
  signIn: () => void;
  signOut: () => void;
};

const AccountContext = createContext<Account | null>(null);

/** `null` when sign-in is not available at all. */
export function useAccount(): Account | null {
  return useContext(AccountContext);
}

/** Replaces `ConvexProvider` when sign-in is configured. Guests can use everything inside it. */
export function AuthKitConvexProvider({
  client,
  config,
  children,
}: {
  client: ConvexReactClient;
  config: AuthKitConfig;
  children: ReactNode;
}) {
  return (
    <AuthKitProvider
      clientId={config.clientId}
      redirectUri={config.redirectUri}
      // There is no custom WorkOS auth domain, so the refresh token can't live in a first-party cookie.
      // devMode keeps it in localStorage instead, so a sign-in survives a reload.
      devMode
      onRedirectCallback={({ state }) => restoreRoute(state)}
    >
      <ConvexProviderWithAuthKit client={client} useAuth={useAuth}>
        <AccountProvider>{children}</AccountProvider>
      </ConvexProviderWithAuthKit>
    </AuthKitProvider>
  );
}

function AccountProvider({ children }: { children: ReactNode }) {
  const { user, isLoading, signIn, signOut } = useAuth();
  const convex = useConvexAuth();

  const account: Account = {
    user: user && {
      name: [user.firstName, user.lastName].filter(Boolean).join(" ") || user.email,
      email: user.email,
    },
    loading: isLoading,
    convexAuth: !user ? "none" : convex.isAuthenticated ? "accepted" : convex.isLoading ? "checking" : "rejected",
    signIn: () => {
      // The redirect URI has no hash, so the current route travels in the OAuth state.
      signIn({ state: { hash: window.location.hash } }).catch((error: unknown) =>
        console.warn("Could not start the WorkOS sign-in", error),
      );
    },
    signOut: () => {
      try {
        signOut({ returnTo: window.location.origin });
      } catch (error) {
        console.warn("Could not sign out of WorkOS", error);
      }
    },
  };
  return <AccountContext value={account}>{children}</AccountContext>;
}

/** Returns to the hash route the sign-in started from, and drops `?code=` from the URL. */
export function restoreRoute(state: unknown) {
  const hash = (state as { hash?: unknown } | null | undefined)?.hash;
  const route = typeof hash === "string" && hash.startsWith("#/") ? hash : "";
  window.history.replaceState({}, "", window.location.pathname + route);
  // `replaceState` doesn't fire this, and the router listens for it.
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}
