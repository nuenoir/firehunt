// On an iPhone, a sign-in link always opens in Safari, which doesn't share its sign-in
// with the app on the home screen. So the app also accepts the link pasted in.

export type LinkType = "magiclink" | "signup";

/** Pull the one-time token out of a sign-in link from the email, or null. */
export function parseSignInLink(
  text: string,
  supabaseUrl: string,
): { token_hash: string; type: LinkType } | null {
  try {
    const url = new URL(text.trim());
    if (url.origin !== new URL(supabaseUrl).origin) return null;
    const token = url.searchParams.get("token_hash") ?? url.searchParams.get("token");
    const type = url.searchParams.get("type");
    if (!token || (type !== "magiclink" && type !== "signup")) return null;
    return { token_hash: token, type };
  } catch {
    return null;
  }
}
