// Links inside e-mails must use a domain the send-email function accepts (mirror ALLOWED_ACTION_URL_HOSTS there).
const APPROVED = new Set(["pla.soma.lefil.com.br", "zen-demand.lovable.app", "demandcharm-suite.lovable.app"]);
const PREVIEW = /^([a-z0-9-]+\.)*lovable\.(app|dev)$/i;
export const PRODUCTION_ORIGIN = "https://pla.soma.lefil.com.br";

/** Current origin when the e-mail service accepts it; otherwise production (e.g. *.lovableproject.com previews). */
export function emailAppOrigin(): string {
  try {
    const o = typeof window !== "undefined" ? window.location?.origin : "";
    if (o) {
      const u = new URL(o);
      if (u.protocol === "https:" && (APPROVED.has(u.hostname) || PREVIEW.test(u.hostname))) return u.origin;
    }
  } catch { /* fall through */ }
  return PRODUCTION_ORIGIN;
}
