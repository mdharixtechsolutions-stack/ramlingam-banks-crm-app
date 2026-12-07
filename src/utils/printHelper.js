const PRINT_ROOT_ID = 'pledge360-print-root';

/**
 * Registers global beforeprint / afterprint handlers so ANY window.print() call
 * (from PawnTicketModal, RepaymentModal, RepledgeReceiptModal, Reports, Billing, etc.)
 * clones the active printable node directly under <body>, avoiding Chrome's blank-page
 * bug caused by nested fixed/flex/overflow-hidden/visibility-hidden modal trees.
 */
export function initGlobalPrintHandler() {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return () => {};
  }

  const cleanupPrintRoot = () => {
    const existing = document.getElementById(PRINT_ROOT_ID);
    if (existing) existing.remove();
    document.body.removeAttribute('data-pledge360-printing');
  };

  const handleBeforePrint = () => {
    cleanupPrintRoot();

    const target =
      document.querySelector('#pledge360-print-document') ||
      document.querySelector('[data-printable="true"]') ||
      document.querySelector('.printable-area') ||
      document.querySelector('#pledge360-register-print') ||
      document.querySelector('.pledge360-register-print');

    if (!target) return;

    const root = document.createElement('div');
    root.id = PRINT_ROOT_ID;

    const clone = target.cloneNode(true);
    // Preserve canvas contents if any QR/signature canvas exists
    const origCanvases = target.querySelectorAll('canvas');
    const cloneCanvases = clone.querySelectorAll('canvas');
    origCanvases.forEach((orig, idx) => {
      const copy = cloneCanvases[idx];
      if (!copy) return;
      try {
        const ctx = copy.getContext('2d');
        if (ctx) ctx.drawImage(orig, 0, 0);
      } catch {
        // ignore tainted canvas
      }
    });

    // Remove any non-printable UI buttons/bars inside the cloned block
    clone.querySelectorAll('.print\\:hidden, .no-print').forEach((el) => el.remove());

    root.appendChild(clone);
    document.body.appendChild(root);
    document.body.setAttribute('data-pledge360-printing', 'true');
  };

  window.addEventListener('beforeprint', handleBeforePrint);
  window.addEventListener('afterprint', cleanupPrintRoot);

  return () => {
    window.removeEventListener('beforeprint', handleBeforePrint);
    window.removeEventListener('afterprint', cleanupPrintRoot);
    cleanupPrintRoot();
  };
}
