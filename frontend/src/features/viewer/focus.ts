/**
 * Has a photo keep the focus. A button that had it may be gone with what was
 * drawn before, and then no key would reach the photo any more. To be called
 * whenever something was drawn.
 */
export function keepFocus(dialog: HTMLDialogElement | null) {
  if (dialog?.open && !dialog.contains(document.activeElement)) dialog.focus({ preventScroll: true })
}
