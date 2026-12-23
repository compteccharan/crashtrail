export type AuthKitConfig = { clientId: string; redirectUri: string };

/** `null` means sign-in is off, and the dashboard is guest-only. */
export function readAuthKitConfig(
  clientId: string | undefined,
  redirectUri: string | undefined,
): AuthKitConfig | null {
  const id = clientId?.trim();
  return id ? { clientId: id, redirectUri: redirectUri?.trim() || window.location.origin } : null;
}
