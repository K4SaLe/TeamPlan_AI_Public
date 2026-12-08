// v9.6: the Gemini transfer consent is asked once per account in this browser and then remembered,
// instead of a checkbox and a notice next to every AI button. What is sent is unchanged (pseudonymised).
export const AI_CONSENT_VERSION = 'v5-reviewed';
let user = null;
const key = () => `teamplan.aiConsent.${AI_CONSENT_VERSION}:${user ?? 'guest'}`;

/** Called by the workspace before it renders, so every screen below reads the signed-in account's choice. */
export function setAiConsentUser(id) { user = id ?? null; }
export function aiConsented() {
  try { return localStorage.getItem(key()) === '1'; } catch { return false; }
}
export function rememberAiConsent() {
  try { localStorage.setItem(key(), '1'); } catch { /* private mode: we simply ask again next time */ }
}
export function forgetAiConsent() {
  try { localStorage.removeItem(key()); } catch { /* nothing stored */ }
}
