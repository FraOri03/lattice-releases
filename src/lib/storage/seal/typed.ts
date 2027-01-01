/**
 * A browser remembers what is typed in a field, to suggest it later, and writes it in
 * its own profile in clear. While an encrypted vault is open, a field asks not to be
 * remembered unless it says what it is for, as the account's address does. Chrome
 * does as asked. Edge keeps a second list of its own and does not (48.6): the
 * Windows program turns that off, and in Edge itself no page can.
 */
export function rememberNothingTyped(): void {
  document.addEventListener(
    'focusin',
    (e) => {
      const field = e.target
      if ((field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) && !field.hasAttribute('autocomplete')) field.setAttribute('autocomplete', 'off')
    },
    true,
  )
}
