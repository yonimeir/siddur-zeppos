// Pure synchronous ES6 text formatting utilities for Zepp OS Siddur
// Handles niqqud toggle, יְיָ Divine Name normalization, seasonal tokens, and optional visual RTL fallback.

import { getFontConfig } from './fonts.js'

const COMBINING_RE = /[\u0591-\u05BD\u05BF\u05C1\u05C2\u05C4\u05C5\u05C7]/g

function isHebrewCombining(code) {
  return (
    (code >= 0x0591 && code <= 0x05bd) ||
    code === 0x05bf ||
    code === 0x05c1 ||
    code === 0x05c2 ||
    code === 0x05c4 ||
    code === 0x05c5 ||
    code === 0x05c7
  )
}

export function stripNiqqud(str) {
  if (!str) return ''
  return str.replace(COMBINING_RE, '')
}

export function formatDivineName(str) {
  if (!str) return ''

  const tetraRe =
    /י(?:וּ|[\u0591-\u05BD\u05BF\u05C1\u05C2\u05C4\u05C5\u05C7])*ה(?:וּ|[\u0591-\u05BD\u05BF\u05C1\u05C2\u05C4\u05C5\u05C7])*ו(?:וּ|[\u0591-\u05BD\u05BF\u05C1\u05C2\u05C4\u05C5\u05C7])*ה(?:וּ|[\u0591-\u05BD\u05BF\u05C1\u05C2\u05C4\u05C5\u05C7])*/g
  const yyRe =
    /(^|[\s.,:;([{"'״׳־]|(?:^|[\s.,:;([{"'״׳־])[בדלהומכש][\u0591-\u05BD\u05BF\u05C1\u05C2\u05C4\u05C5\u05C7]*)(י[\u0591-\u05BD\u05BF\u05C1\u05C2\u05C4\u05C5\u05C7]*י[\u0591-\u05BD\u05BF\u05C1\u05C2\u05C4\u05C5\u05C7]*)(?=$|[\s.,:;!?)\]}"'״׳־])/g
  const heyRe =
    /(^|[\s.,:;([{"'״׳־]|(?:^|[\s.,:;([{"'״׳־])[בדלהומכש][\u0591-\u05BD\u05BF\u05C1\u05C2\u05C4\u05C5\u05C7]*)(ה[\u0591-\u05BD\u05BF\u05C1\u05C2\u05C4\u05C5\u05C7]*[׳'])(?=$|[\s.,:;!?)\]}"'״׳־])/g

  let out = str.replace(tetraRe, 'יְיָ')
  out = out.replace(yyRe, '$1יְיָ')
  out = out.replace(heyRe, '$1יְיָ')
  return out
}

function splitGraphemes(str) {
  const clusters = []
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i)
    if (isHebrewCombining(code) && clusters.length > 0) {
      clusters[clusters.length - 1] += str[i]
    } else {
      clusters.push(str[i])
    }
  }
  return clusters
}

function isAsciiDigit(ch) {
  const code = ch.charCodeAt(0)
  return code >= 0x30 && code <= 0x39
}

function mirrorChar(ch) {
  if (ch === '(') return ')'
  if (ch === ')') return '('
  if (ch === '[') return ']'
  if (ch === ']') return '['
  return ch
}

function reverseHebrewRunsInLine(line) {
  // Visual RTL order for LTR-only renderers: reverse grapheme clusters across the whole line,
  // mirror parentheses/brackets, and keep multi-digit numbers in LTR order.
  const clusters = splitGraphemes(line)
  const reversed = []
  let i = clusters.length - 1
  while (i >= 0) {
    if (isAsciiDigit(clusters[i])) {
      let j = i
      while (j >= 0 && isAsciiDigit(clusters[j])) {
        j--
      }
      for (let k = j + 1; k <= i; k++) {
        reversed.push(clusters[k])
      }
      i = j
    } else {
      reversed.push(mirrorChar(clusters[i]))
      i--
    }
  }
  return reversed.join('')
}

export function reverseHebrewVisual(str, maxCharsPerLine) {
  if (!str) return ''
  const limit = maxCharsPerLine || 22
  const rawParagraphs = str.split('\n')
  const visualLines = []

  for (let p = 0; p < rawParagraphs.length; p++) {
    const words = rawParagraphs[p].trim().split(/\s+/)
    let currentLine = []
    let currentLen = 0

    for (let w = 0; w < words.length; w++) {
      const word = words[w]
      const visibleLen = stripNiqqud(word).length
      if (currentLine.length > 0 && currentLen + 1 + visibleLen > limit) {
        visualLines.push(reverseHebrewRunsInLine(currentLine.join(' ')))
        currentLine = [word]
        currentLen = visibleLen
      } else {
        currentLine.push(word)
        currentLen += (currentLine.length === 1 ? 0 : 1) + visibleLen
      }
    }

    if (currentLine.length > 0) {
      visualLines.push(reverseHebrewRunsInLine(currentLine.join(' ')))
    }
  }

  return visualLines.join('\n')
}

const OMER_SMALL_NUMS = [
  '',
  'אֶחָד',
  'שְׁנֵי',
  'שְׁלֹשָׁה',
  'אַרְבָּעָה',
  'חֲמִשָּׁה',
  'שִׁשָּׁה',
  'שִׁבְעָה',
  'שְׁמוֹנָה',
  'תִּשְׁעָה',
  'עֲשָׂרָה',
  'אַחַד עָשָׂר',
  'שְׁנֵים עָשָׂר',
  'שְׁלֹשָׁה עָשָׂר',
  'אַרְבָּעָה עָשָׂר',
  'חֲמִשָּׁה עָשָׂר',
  'שִׁשָּׁה עָשָׂר',
  'שִׁבְעָה עָשָׂר',
  'שְׁמוֹנָה עָשָׂר',
  'תִּשְׁעָה עָשָׂר'
]

const OMER_UNIT_WORDS = [
  '',
  'אֶחָד',
  'שְׁנַיִם',
  'שְׁלֹשָׁה',
  'אַרְבָּעָה',
  'חֲמִשָּׁה',
  'שִׁשָּׁה',
  'שִׁבְעָה',
  'שְׁמוֹנָה',
  'תִּשְׁעָה'
]

const OMER_REM_DAYS = [
  '',
  ' וְיוֹם אֶחָד',
  ' וּשְׁנֵי יָמִים',
  ' וּשְׁלֹשָׁה יָמִים',
  ' וְאַרְבָּעָה יָמִים',
  ' וַחֲמִשָּׁה יָמִים',
  ' וְשִׁשָּׁה יָמִים'
]

const OMER_WEEK_WORDS = [
  '',
  'שָׁבוּעַ אֶחָד',
  'שְׁנֵי שָׁבוּעוֹת',
  'שְׁלֹשָׁה שָׁבוּעוֹת',
  'אַרְבָּעָה שָׁבוּעוֹת',
  'חֲמִשָּׁה שָׁבוּעוֹת',
  'שִׁשָּׁה שָׁבוּעוֹת',
  'שִׁבְעָה שָׁבוּעוֹת'
]

function formatOmerDayPhrase(n) {
  if (n === 1) return 'יוֹם אֶחָד'
  if (n <= 10) return OMER_SMALL_NUMS[n] + ' יָמִים'
  if (n <= 19) return OMER_SMALL_NUMS[n] + ' יוֹם'
  const tens = Math.floor(n / 10)
  const units = n % 10
  const tensWord =
    tens === 2 ? 'עֶשְׂרִים' : tens === 3 ? 'שְׁלֹשִׁים' : 'אַרְבָּעִים'
  if (units === 0) return tensWord + ' יוֹם'
  const conjTen = tens === 3 ? 'וּשְׁלֹשִׁים' : 'וְ' + tensWord
  return OMER_UNIT_WORDS[units] + ' ' + conjTen + ' יוֹם'
}

export function formatOmerCount(omerDay, nusach) {
  const n = Math.floor(Number(omerDay) || 0)
  if (n <= 0 || n > 49) return ''
  const suffix = nusach === 'ashkenaz' ? 'בָּעֹמֶר' : 'לָעֹמֶר'
  const dayPhrase = formatOmerDayPhrase(n)
  const weeks = Math.floor(n / 7)
  const rem = n % 7
  if (weeks === 0) {
    return 'הַיּוֹם ' + dayPhrase + ' ' + suffix + ':'
  }
  const wPart = OMER_WEEK_WORDS[weeks]
  const dPart = OMER_REM_DAYS[rem]
  if (nusach === 'edot_hamizrach') {
    return 'הַיּוֹם ' + dayPhrase + ' ' + suffix + ' שֶׁהֵם ' + wPart + dPart + ':'
  }
  return 'הַיּוֹם ' + dayPhrase + ' שֶׁהֵם ' + wPart + dPart + ' ' + suffix + ':'
}

export function formatBlockText(rawText, settings, context) {
  if (!rawText) return ''
  let out = rawText

  const dayPhrase = (context && context.yaaleVeyavoPhrase) || 'רֹאשׁ הַחֹדֶשׁ הַזֶּה'
  const migdolWord = context && context.useMigdol ? 'מִגְדּוֹל' : 'מַגְדִּיל'
  const omerPhrase = formatOmerCount(context && context.omerDay, settings && settings.nusach)

  out = out.replace(/\{DAY_PHRASE\}/g, dayPhrase)
  out = out.replace(/\{MIGDOL\}/g, migdolWord)
  out = out.replace(/\{OMER_COUNT\}/g, omerPhrase)

  out = formatDivineName(out)

  if (settings && settings.niqqud === false) {
    out = stripNiqqud(out)
  }

  if (settings && settings.rtlMode === 'visual') {
    const size = (settings && settings.textSize) || 34
    const approxChars = size >= 40 ? 18 : size <= 28 ? 26 : 21
    out = reverseHebrewVisual(out, approxChars)
  }

  return out
}

const DEFAULT_FONT_METRICS = {
  sp: 0.205,
  narrow: 0.358,
  mid: 0.498,
  wide: 0.637
}

function getFontCharEm(ch, metrics) {
  const code = ch.charCodeAt(0)
  if (isHebrewCombining(code)) return 0
  if (ch === ' ') return metrics.sp
  if (
    ch === 'ג' ||
    ch === 'ו' ||
    ch === 'ז' ||
    ch === 'י' ||
    ch === 'ן' ||
    ch === 'נ'
  ) {
    return metrics.narrow
  }
  if (
    ch === 'ב' ||
    ch === 'ד' ||
    ch === 'ך' ||
    ch === 'כ' ||
    ch === 'ל' ||
    ch === 'ע' ||
    ch === 'ף' ||
    ch === 'פ' ||
    ch === 'ץ' ||
    ch === 'צ' ||
    ch === 'ר'
  ) {
    return metrics.mid
  }
  if (
    ch === 'א' ||
    ch === 'ה' ||
    ch === 'ח' ||
    ch === 'ט' ||
    ch === 'ם' ||
    ch === 'מ' ||
    ch === 'ס' ||
    ch === 'ק' ||
    ch === 'ש' ||
    ch === 'ת'
  ) {
    return metrics.wide
  }
  if (ch === '׳') return 0.251
  if (ch === '•') return 0.319
  if (
    ch === '־' ||
    ch === ':' ||
    ch === ',' ||
    ch === '.' ||
    ch === '(' ||
    ch === ')' ||
    ch === '/' ||
    ch === '-' ||
    ch === '—' ||
    ch === '״'
  ) {
    return 0.359
  }
  return 0.55
}

export function estimateFontRows(text, textSize, maxWidth, fontId) {
  if (!text) return 1
  const size = textSize || 34
  const width = maxWidth || 384
  if (size <= 0 || width <= 0) return 1

  const cfg = getFontConfig(fontId)
  const metrics = (cfg && cfg.metrics) || DEFAULT_FONT_METRICS
  const widths = (cfg && cfg.widths) || null
  const effectiveWidth = width * 0.93
  const spaceEm = widths && typeof widths[' '] === 'number' ? widths[' '] : metrics.sp
  const spaceW = Math.ceil(spaceEm * size)
  const paragraphs = String(text).split('\n')
  let totalRows = 0

  for (let p = 0; p < paragraphs.length; p++) {
    const para = paragraphs[p].trim()
    if (!para) {
      totalRows += 1
      continue
    }

    const words = para.split(/\s+/)
    let lineW = 0
    let paraRows = 1

    for (let w = 0; w < words.length; w++) {
      const word = words[w]
      let wordW = 0
      for (let c = 0; c < word.length; c++) {
        const ch = word.charAt(c)
        const code = ch.charCodeAt(0)
        if (isHebrewCombining(code)) continue
        const em =
          widths && typeof widths[ch] === 'number'
            ? widths[ch]
            : getFontCharEm(ch, metrics)
        wordW += Math.ceil(em * size)
      }

      if (w === 0) {
        if (wordW > effectiveWidth) {
          paraRows += Math.ceil(wordW / effectiveWidth) - 1
          lineW = wordW % effectiveWidth || effectiveWidth
        } else {
          lineW = wordW
        }
      } else if (lineW + spaceW + wordW <= effectiveWidth) {
        lineW += spaceW + wordW
      } else {
        paraRows += 1
        if (wordW > effectiveWidth) {
          paraRows += Math.ceil(wordW / effectiveWidth) - 1
          lineW = wordW % effectiveWidth || effectiveWidth
        } else {
          lineW = wordW
        }
      }
    }

    totalRows += paraRows
  }

  return Math.max(1, totalRows)
}

export function estimateDavidLibreRows(text, textSize, maxWidth) {
  return estimateFontRows(text, textSize, maxWidth, 'david')
}

export function decodeUtf8(arrayBuffer, byteLen) {
  if (!arrayBuffer) return ''
  const bytes = new Uint8Array(arrayBuffer)
  const len =
    typeof byteLen === 'number' && byteLen >= 0 && byteLen < bytes.length
      ? byteLen
      : bytes.length
  const chunks = []
  let out = ''
  let i = 0
  if (len >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    i = 3
  }
  while (i < len) {
    const b1 = bytes[i++]
    if (b1 < 0x80) {
      out += String.fromCharCode(b1)
    } else if ((b1 & 0xe0) === 0xc0 && i < len) {
      const b2 = bytes[i++]
      out += String.fromCharCode(((b1 & 0x1f) << 6) | (b2 & 0x3f))
    } else if ((b1 & 0xf0) === 0xe0 && i + 1 < len) {
      const b2 = bytes[i++]
      const b3 = bytes[i++]
      out += String.fromCharCode(
        ((b1 & 0x0f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f)
      )
    } else if ((b1 & 0xf8) === 0xf0 && i + 2 < len) {
      const b2 = bytes[i++]
      const b3 = bytes[i++]
      const b4 = bytes[i++]
      let cp =
        ((b1 & 0x07) << 18) |
        ((b2 & 0x3f) << 12) |
        ((b3 & 0x3f) << 6) |
        (b4 & 0x3f)
      cp -= 0x10000
      out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff))
    } else {
      out += '\uFFFD'
    }
    if (out.length >= 2048) {
      chunks.push(out)
      out = ''
    }
  }
  if (out) chunks.push(out)
  return chunks.join('')
}
