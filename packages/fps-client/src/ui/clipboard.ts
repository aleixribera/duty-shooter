/**
 * Copies `text` to the clipboard. Tries the async Clipboard API first, then
 * falls back to selecting `source` (or a temporary off-screen textarea) and
 * calling `document.execCommand('copy')` so non-HTTPS / LAN URLs work too.
 * Returns true only when a copy actually succeeded; when both fail, `source`
 * (if provided) is left selected so the user can copy it manually.
 */
export async function copyText(text: string, source?: HTMLInputElement | HTMLTextAreaElement | null): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback (non-HTTPS/LAN contexts or denied permission).
    }
  }
  if (typeof document === 'undefined') return false;
  if (source) {
    let ok = false;
    try {
      source.focus();
      source.select();
      source.setSelectionRange?.(0, source.value.length);
      ok = typeof document.execCommand === 'function' && document.execCommand('copy');
    } catch {
      ok = false;
    }
    if (!ok) {
      try {
        source.focus();
        source.select();
        source.setSelectionRange?.(0, source.value.length);
      } catch {
        // Ignore selection errors in minimal DOM environments.
      }
    }
    return ok;
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.left = '-9999px';
  ta.style.top = '0';
  ta.style.opacity = '0';
  document.body.append(ta);
  let ok = false;
  try {
    ta.focus();
    ta.select();
    ta.setSelectionRange?.(0, ta.value.length);
    ok = typeof document.execCommand === 'function' && document.execCommand('copy');
  } catch {
    ok = false;
  } finally {
    ta.remove();
  }
  return ok;
}
