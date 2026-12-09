// Pure synchronous ES6 text formatting utilities for Zepp OS Siddur
// Handles niqqud toggle, Divine Name display modes, seasonal tokens, and optional visual RTL fallback.

export function stripNiqqud(str) {
  if (!str) return ''
  return str.replace(/[\u0591-\u05C7]/g, '')
}

export function formatDivineName(str, mode) {
  if (!str) return ''
  if (!mode || mode === 'full') return str

  const tetraRe = /י[\u0591-\u05C7]*ה[\u0591-\u05C7]*ו[\u0591-\u05C7]*ה[\u0591-\u05C7]*/g

  if (mode === 'yy') {
    return str.replace(tetraRe, 'יְיָ')
  }

  if (mode === 'hey') {
    return str.replace(tetraRe, 'ה׳')
  }

  return str
}

function splitGraphemes(str) {
  const clusters = []
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i)
    if (code >= 0x0591 && code <= 0x05c7 && clusters.length > 0) {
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
  return ch
}

function reverseHebrewRunsInLine(line) {
  // Visual RTL order for LTR-only renderers: reverse grapheme clusters across the whole line,
  // mirror parentheses, and keep multi-digit numbers in LTR order.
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

export function formatBlockText(rawText, settings, context) {
  if (!rawText) return ''
  let out = rawText

  const dayPhrase = (context && context.yaaleVeyavoPhrase) || 'רֹאשׁ הַחֹדֶשׁ הַזֶּה'
  const migdolWord = context && context.useMigdol ? 'מִגְדּוֹל' : 'מַגְדִּיל'

  out = out.replace(/\{DAY_PHRASE\}/g, dayPhrase)
  out = out.replace(/\{MIGDOL\}/g, migdolWord)

  const nameMode = settings && settings.nameMode ? settings.nameMode : 'full'
  out = formatDivineName(out, nameMode)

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

function getDavidLibreCharEm(ch) {
  const code = ch.charCodeAt(0)
  if (code >= 0x0591 && code <= 0x05c7) return 0
  if (ch === ' ') return 0.205
  if (
    ch === 'ג' ||
    ch === 'ו' ||
    ch === 'ז' ||
    ch === 'י' ||
    ch === 'ן' ||
    ch === 'נ'
  ) {
    return 0.358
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
    return 0.498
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
    return 0.637
  }
  if (ch === '׳') return 0.251
  if (ch === '•') return 0.319
  if (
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

export function estimateDavidLibreRows(text, textSize, maxWidth) {
  if (!text) return 1
  const size = textSize || 34
  const width = maxWidth || 384
  if (size <= 0 || width <= 0) return 1

  const effectiveWidth = width * 0.96
  const spaceW = 0.205 * size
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
      let wordEm = 0
      for (let c = 0; c < word.length; c++) {
        wordEm += getDavidLibreCharEm(word.charAt(c))
      }
      const wordW = wordEm * size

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
