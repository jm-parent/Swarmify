const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function trapTab(e: KeyboardEvent, card: HTMLElement) {
  const focusables = card.querySelectorAll<HTMLElement>(FOCUSABLE);
  if (focusables.length === 0) {
    e.preventDefault();
    card.focus();
    return;
  }
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  const active = document.activeElement;
  // La carte elle-même (tabIndex=-1, focus pendant un envoi) est hors modale : Tab y ramène au bord.
  const outside = active === card || !card.contains(active);
  if (e.shiftKey && (active === first || outside)) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && (active === last || outside)) {
    e.preventDefault();
    first.focus();
  }
}
