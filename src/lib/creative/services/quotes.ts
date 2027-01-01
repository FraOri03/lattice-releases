/**
 * Typographer's quotes (29.4): the marks a typed `"` or `'` stands for, by the
 * language of the text it is typed in, and by what is before it.
 */

type Pair = readonly [string, string]

/** The outer and the inner pair of each language, as its own publishers set them. */
const QUOTES: Readonly<Record<string, readonly [Pair, Pair]>> = {
  en: [['“', '”'], ['‘', '’']],
  it: [['«', '»'], ['“', '”']],
  fr: [['«\u00a0', '\u00a0»'], ['“', '”']],
  de: [['„', '“'], ['‚', '‘']],
  es: [['«', '»'], ['“', '”']],
  pt: [['«', '»'], ['“', '”']],
  nl: [['“', '”'], ['‘', '’']],
  tr: [['“', '”'], ['‘', '’']],
}

const pairs = (language: string) => QUOTES[language.toLowerCase().split('-')[0]] ?? QUOTES.en

/** Whether a mark after this character opens: at the start of a text, after a space, a dash, an opening bracket or another opening mark. */
const opens = (before: string) => before === '' || /[\s\u00a0([{–—\-/«‹“‘„‚\ufffc]$/.test(before)

/** `text` as typed after `before`, its straight quotes made the language's. */
export function smartQuotes(text: string, before: string, language: string): string {
  if (!/["']/.test(text)) return text
  const [outer, inner] = pairs(language)
  let out = ''
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch !== '"' && ch !== "'") {
      out += ch
      continue
    }
    const open = opens(out || before.slice(-1))
    // an apostrophe is a closing single mark in every language: after a letter, or before the digits of a year
    if (ch === "'" && (!open || /\d/.test(text[i + 1] ?? ''))) out += '’'
    else out += (ch === '"' ? outer : inner)[open ? 0 : 1]
  }
  return out
}
