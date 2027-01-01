/**
 * The modifier this keyboard has. Every binding reads Control *or* Meta, so
 * this is only about which one to print: "Ctrl K" beside a ⌘ glyph on a
 * Windows machine names a key that is not on the keyboard it is read on.
 */
export const MOD_KEY = /mac|iphone|ipad/i.test(typeof navigator === 'undefined' ? '' : navigator.userAgent) ? '⌘' : 'Ctrl'
