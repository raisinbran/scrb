/** With `html`, programs that take formatted text get that instead of the plain text. */
export async function writeClipboardText(text: string, html?: string): Promise<void> {
  try {
    if (html === undefined && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return;
    }
  } catch {
    // The app denies renderer clipboard permissions; try the user-gesture copy command instead.
  }

  const focused = document.activeElement;
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.setAttribute('aria-hidden', 'true');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.append(textarea);
  const fill = (event: ClipboardEvent) => {
    if (html === undefined || !event.clipboardData) return;
    event.clipboardData.setData('text/html', html);
    event.clipboardData.setData('text/plain', text);
    event.preventDefault();
  };
  document.addEventListener('copy', fill);
  try {
    textarea.select();
    if (!document.execCommand('copy')) throw new Error('Clipboard copy failed.');
  } finally {
    document.removeEventListener('copy', fill);
    textarea.remove();
    // Without this a dialog loses the keyboard, Escape included, after a copy.
    if (focused instanceof HTMLElement) focused.focus();
  }
}
