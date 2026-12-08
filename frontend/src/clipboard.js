/** v9.5.1: copy text to the clipboard. The Clipboard API only exists on https:// and localhost; a member who
 *  opens the app at http://<PC IP>:5173 has none, so fall back to a hidden textarea + execCommand('copy').
 *  Returns true when the text was copied. */
export async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return true; }
  } catch { /* blocked: try the fallback below */ }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  Object.assign(area.style, {position: 'fixed', top: '0', left: '-9999px', opacity: '0'});
  document.body.append(area);
  const keep = document.activeElement;
  area.select();
  area.setSelectionRange(0, text.length);
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  area.remove();
  keep?.focus?.({preventScroll: true});
  return ok;
}
