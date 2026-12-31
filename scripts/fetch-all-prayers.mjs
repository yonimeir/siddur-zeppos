#!/usr/bin/env node
/**
 * Build all 36 offline Siddur prayer JSON assets across:
 *   - ashkenaz (אשכנז)
 *   - sfard (ספרד)
 *   - edot_hamizrach (עדות המזרח)
 * Reading from .cache/sefaria/ first (falling back to Sefaria v3 API via curl on cache miss).
 * Enforces:
 *   - Clean UTF-8 text without HTML, cantillation, Meteg, NBH, zero-width control chars, or missing DavidLibre glyphs
 *   - Eretz Yisrael halachic customs (omits diaspora Baruch Hashem L'Olam / Yir'u Eineinu in Arvit, etc.)
 *   - Every block <= 580 UTF-16 chars (strictly <= 640) for Zepp OS rendering stability
 */

import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const CACHE_DIR = path.join(ROOT, '.cache', 'sefaria')
const OUT_DIR = path.join(ROOT, 'assets', 'balance-2', 'p')
const FONTS_DIR = path.join(ROOT, 'assets', 'balance-2', 'fonts')
const TTF_PATHS = [
  'DavidLibre-Regular.ttf',
  'FrankRuhlLibre-Regular.ttf',
  'Heebo-Regular.ttf',
  'Assistant-Regular.ttf',
  'Rubik-Regular.ttf'
].map((name) => path.join(FONTS_DIR, name))
const NUSACH_PREFIX = {
  ashkenaz: 'a',
  sfard: 's',
  edot_hamizrach: 'e'
}

const MAX_BLOCK_LEN = 380
const MAX_BLOCK_BYTES = 760

// ---------------------------------------------------------------------------
// 1. Sefaria Cache + Fetcher
// ---------------------------------------------------------------------------

function refToCacheFile(ref) {
  const safe = ref
    .replace(/,\s*/g, '__')
    .replace(/\s+/g, '_')
    .replace(/\//g, '_')
  return path.join(CACHE_DIR, safe + '.json')
}

function flattenSegments(node, out = []) {
  if (typeof node === 'string') {
    out.push(node)
  } else if (Array.isArray(node)) {
    for (const item of node) flattenSegments(item, out)
  }
  return out
}

const refCache = new Map()

function loadRef(ref) {
  if (refCache.has(ref)) return refCache.get(ref)
  const filePath = refToCacheFile(ref)
  let rawJson
  if (fs.existsSync(filePath)) {
    rawJson = fs.readFileSync(filePath, 'utf8')
  } else {
    fs.mkdirSync(CACHE_DIR, { recursive: true })
    const url = `https://www.sefaria.org/api/v3/texts/${encodeURIComponent(ref)}?version=hebrew`
    rawJson = execFileSync('curl', ['-sfL', '--max-time', '25', url], {
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024
    })
    fs.writeFileSync(filePath, rawJson, 'utf8')
  }
  const data = JSON.parse(rawJson)
  let he = null
  if (Array.isArray(data.versions)) {
    const hv = data.versions.find((v) => v.language === 'he')
    if (hv) he = hv.text
  }
  if (he == null) he = data.he || data.text || []
  const segs = flattenSegments(he)
  refCache.set(ref, segs)
  return segs
}

function seg(ref, idx) {
  const arr = loadRef(ref)
  if (idx < 0 || idx >= arr.length) {
    throw new Error(`Segment out of bounds: ${ref}[${idx}] (len=${arr.length})`)
  }
  return arr[idx]
}

function segsRange(ref, start = 0, end = null) {
  const arr = loadRef(ref)
  const stop = end == null ? arr.length : Math.min(end, arr.length)
  return arr.slice(start, stop)
}

// ---------------------------------------------------------------------------
// 2. HTML & Unicode Cleaner + Safe Block Splitter
// ---------------------------------------------------------------------------

function stripNiqqudPlain(str) {
  return String(str || '').replace(/[\u0591-\u05BD\u05BF\u05C1\u05C2\u05C4\u05C5\u05C7]/g, '')
}

const NIQ_OPT = '[\\u05B0-\\u05C7]*'
function hebRe(plainStr, flags = '') {
  const body = plainStr
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/([\u05D0-\u05EA])/g, `$1${NIQ_OPT}`)
    .replace(/\s+/g, '\\s+')
  return new RegExp(body, flags)
}

function niqqudRatio(str) {
  const s = String(str || '')
  const letters = (s.match(/[\u05D0-\u05EA]/g) || []).length
  if (letters === 0) return 0
  const marks = (s.match(/[\u05B0-\u05BC\u05C1\u05C2\u05C7]/g) || []).length
  return marks / letters
}

function decodeEntities(str) {
  return str
    .replace(/&nbsp;/gi, ' ')
    .replace(/&thinsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#([0-9]+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
}

const CITATION_RE =
  /<small>\s*\((?:תהי?לים|בראשית|שמות|ויקרא|במדבר|דברים|ישעיהו?|מלכים|שמואל|דברי הימים|משלי|איוב|שיר השירים|קהלת|מלאכי|צפניה|מיכה|זכריה|חגי|יואל|הושע|עמוס|דניאל|בא"ח|כה"ח|או"ח|רמ"א|שו"ע|מ"ב|משנ"ב|טור|סנסן|מגן אברהם|ערוך השולחן|אבודרהם|מורה באצבע|ב"י|ספר היכלות|דרך צדיקים|ברכות|ויק"ר|מס' סופרים|מנחות|ירושלמי|סנהדרין|סוטה|בבלי|יומא|יוסף אומץ|ס"ת)[^)]*\)\s*<\/small>/gi

const INLINE_KAVANAH_SMALL_RE =
  /ימשמש|יפסיק|יסתכל|יעביר|ינשק|יתן צדקה|ר"ת|ס"ת|כמספר|גימטריא|עד כאן|כה"ח|בא"ח|יכוין|^(?:אל|רחום|וחנון|ארך|אפים|ורב חסד|ואמת|נצר חסד|לאלפים|נושא עון|ופשע|וחטאה|ונקה|אמן|אָמֵן|ליל [א-ו]|ליל שבת)$|סגולה לומר|יש אומרים תפילת רב|מגמר[אה]|שתי פעמים|ג"פ|ג' פעמים|ל' פעמים|ו' פעמים|י' פעמים|ה' פעמים|ז' פעמים|אב"ג|קר"ע|נג"ד|בט"ר|חק"ב|יג"ל|שק"ו|ואומר החזן|ועונים הקהל|וחוזר החזן|וחוזר ואומר|ואומר בלחש|בלחש:?|האשה אומרת|האיש אומר|וממשיכים|יאהדונהי|סא"ל|חת"ך|פא"י|השייכת לאותו הלילה/

function cleanText(raw, opts = {}) {
  if (!raw) return ''
  let s = String(raw)

  // Convert Sefaria Ketiv/Qere spans BEFORE stripping HTML tags: keep vocalized Qere only
  s = s.replace(
    /<span[^>]*class=["'][^"']*mam-kq[^"']*["'][^>]*>(?:<span[^>]*>[^<]*<\/span>\s*){1,3}<\/span>/gi,
    (m) => {
      const qm = m.match(/<span[^>]*class=["'][^"']*mam-kq-q[^"']*["'][^>]*>\[([^\]]+)\]<\/span>/i)
      return qm ? qm[1] : m.replace(/<[^>]+>/g, '')
    }
  )

  // Convert line breaks before stripping tags
  s = s.replace(/<br\s*\/?>/gi, '\n')

  // Remove Masoretic parashah markers {פ}, {ס}, {ש}
  s = s.replace(/\s*\{[פסש]\}\s*/g, ' ')

  // Remove inline biblical/halachic parenthetical citations inside <small>(...)</small>
  s = s.replace(CITATION_RE, ' ')
  // Remove enumeration / acrostic / Kabbalistic single-letter markers & [אמן] tags inside <small>
  s = s.replace(/<small>\s*(?:[א-ת]|י[א-ט]|כ[א-ט]?)\s*<\/small>/g, ' ')
  s = s.replace(/<small>\s*\[(?:אמן|אָמֵן)\]\s*<\/small>/g, '')
  s = s.replace(/<small>\s*(?:משנה [א-ח]|ליל [א-ו]|ליל שבת)\s*<\/small>/g, ' ')

  // Optional removal of all <small> notes when caller asks for pure text
  if (opts.stripAllSmall) {
    s = s.replace(/<small>[\s\S]*?<\/small>/gi, ' ')
  } else if (!opts.keepSmallInline) {
    // Strip innermost unvocalized halacha/kavanah <small> tags inside mixed or nested segments
    const isOuterSmall = /^\s*<small>/i.test(s) && /<\/small>\s*$/i.test(s)
    for (let pass = 0; pass < 4; pass++) {
      let changed = false
      s = s.replace(/<small>((?:(?!<small\b)[\s\S])*?)<\/small>/gi, (full, inner) => {
        // Preserve the outermost whole-<small> body unless nested inside another <small> or mixed with non-small text
        const strippedFull = s.trim()
        if (isOuterSmall && full.trim() === strippedFull) return full
        const innerText = decodeEntities(inner.replace(/<[^>]+>/g, ' ')).trim()
        const innerPlain = stripNiqqudPlain(innerText).trim()
        if (!innerPlain) {
          changed = true
          return ' '
        }
        if (
          niqqudRatio(innerText) < 0.16 &&
          (INLINE_KAVANAH_SMALL_RE.test(innerPlain) || innerPlain.length > 14)
        ) {
          changed = true
          return ' '
        }
        return full
      })
      if (!changed) break
    }
  }

  // Strip specific unvocalized Talmudic/Segulah header lines even inside vocalized <small> blocks
  s = s.replace(/יש אומרים תפילת רב מגמר[אה]\s+ברכות\s+ט"ז\s+ע"ב\s+שכתב\s+החיד"א\s+ז"ל\s+בסידורו\s*/gi, '')
  s = s.replace(/סגולה לומר פסוק המתחיל וגומר באות שמתחיל וגומר שמו\s*/gi, '')

  // Strip remaining HTML tags
  s = s.replace(/<[^>]+>/g, '')
  s = decodeEntities(s)

  // Decompose Hebrew Presentation Forms (U+FB1D..U+FB4F) into standard Hebrew + niqqud
  s = s.replace(/[\uFB1D-\uFB4F]/g, (ch) => ch.normalize('NFKD'))

  // Strip cantillation (U+0591-U+05AF), Meteg (U+05BD), Nun Hafukha (U+05C6), zero-width directionals, NBH (U+2011)
  s = s.replace(/[\u0591-\u05AF\u05BD\u05C6\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF\u2011]/g, '')

  // Normalize Holam Haser -> Holam
  s = s.replace(/\u05BA/g, '\u05B9')

  // Normalize Sof Pasuq (׃) -> :
  s = s.replace(/\u05C3/g, ':')

  // Normalize Maqaf (־), Paseq (׀), thin space, NBSP, en/em dash variants, ASCII pipe & footnote asterisk
  s = s.replace(/[\u05BE\u05C0\u2009\u00A0|]/g, ' ')
  s = s.replace(/\*/g, '')
  s = s.replace(/[‐‑‒–]/g, '-')

  // Replace ASCII hyphen between Hebrew characters with space (two passes for chained hyphens)
  s = s.replace(/([\u05D0-\u05EA\u05B0-\u05C7])-([\u05D0-\u05EA])/g, '$1 $2')
  s = s.replace(/([\u05D0-\u05EA\u05B0-\u05C7])-([\u05D0-\u05EA])/g, '$1 $2')

  // Normalize Hebrew apostrophes & quotes
  s = s.replace(/''/g, '״')
  s = s.replace(/([\u05D0-\u05EA][\u05B0-\u05BC\u05C1-\u05C7]*)'/g, '$1׳')
  s = s.replace(/([\u05D0-\u05EA\u05B0-\u05C7])"([\u05D0-\u05EA])/g, '$1״$2')
  s = s.replace(/'(ק[ַָ]?ד[ֵֶ]?שׁ?)[׳']/g, '״$1״')

  // Strip stray bracketed [אמן] / [אָמֵן] and Ketiv/Qere duplicate pairs like "לא [לו]" -> "לו"
  s = s.replace(/\s*\[(?:אמן|אָמֵן)\]\s*/g, ' ')
  s = s.replace(/([\u05D0-\u05EA\u05B0-\u05C7]+)\s+\[([\u05D0-\u05EA\u05B0-\u05C7]+)\]/g, '$2')

  // Strip silent kavanah (יהוה), Ketiv parens (ולא)/(קץ), editorial notes, biblical/halachic parenthetical refs & gematria
  s = s.replace(/\(\s*י[\u05B0-\u05C7]*ה[\u05B0-\u05C7]*ו[\u05B0-\u05C7]*ה[\u05B0-\u05C7]*\s*\)/g, '')
  s = s.replace(/\(\s*וְ?לֹא\s*\)|\(\s*קֵ?ץ\s*\)/g, '')
  s = s.replace(/\(\s*בחלק מהמהדורות:[^)]*\)/g, ' ')
  s = s.replace(/\(\s*י[״"]א\s+תוֹרָתְךָ\s*\)/g, ' ')
  s = s.replace(/\(\s*(?:ר"ת|ס"ת|כמספר|מגמר[אה]|בא"ח|כה"ח|טור|דניאל|תהי?לים|ישעיהו?|שמות|בראשית|ויקרא|במדבר|דברים|י"ג מדות|יב"ק|השייכת לאותו הלילה)[^)]*\)/gi, ' ')
  s = s.replace(/\s*(?:ר"ת|ס"ת)\s+(?:רפאל|אהיה)\b[^.:]*[:.]?/g, '')

  // Normalize Kabbalistic Shuruk/Qubutz/other Tetragrammaton spellings (e.g. יוּהוּווּהוּ, יֻהֻוֻהֻ, יֹהֵוָהֵ) -> יְהֹוָה
  s = s.replace(
    /(?<![\u05D0-\u05EA\u05B0-\u05C7])((?:[בדכלהומכש][\u05B0-\u05C7]*){0,2})י(?:וּ|[\u05B0-\u05BD\u05C7]*)ה(?:וּ|[\u05B0-\u05BD\u05C7]*)ו(?:וּ|[\u05B0-\u05BD\u05C7]*)ה(?:וּ|[\u05B0-\u05BD\u05C7]*)(?![\u05D0-\u05EA\u05B0-\u05C7])/g,
    (_, pfx) => (pfx || '') + 'יְהֹוָה'
  )

  // Normalize standalone יי / ה׳ / לה׳ inside vocalized prayer text (exclude combining marks from boundaries so חַיֵּי / יַיִן / גּוֹיֵי are never matched)
  if (!opts.keepHeyGeresh && niqqudRatio(s) >= 0.16) {
    s = s.replace(/(?<![\u05D0-\u05EA\u05B0-\u05C7"״׳'])י[\u05B0-\u05C7]*י[\u05B0-\u05C7]*(?![\u05D0-\u05EA\u05B0-\u05C7"״׳'])/g, 'יְהֹוָה')
    s = s.replace(/(?<![\u05D0-\u05EA\u05B0-\u05C7"״׳'])ל([\u05B0-\u05C7]*)ה[׳'](?![\u05D0-\u05EA\u05B0-\u05C7"״׳'])/g, (_, v) => 'ל' + (v || '\u05B7') + 'יְהֹוָה')
    s = s.replace(/(?<!(?:ליל|יום|אות|משנה|סימן|פרק|סעיף)\s)(?<![\u05D0-\u05EA\u05B0-\u05C7"״׳'])ה[׳'](?![\u05D0-\u05EA\u05B0-\u05C7"״׳'])/g, 'יְהֹוָה')
  }

  // Fix known Sefaria spacing, UTF-8 corruption, niqqud, and spelling typos
  s = s
    .replace(/שְׁנֵים\s*\uFFFD+ָשָׂר/g, 'שְׁנֵים עָשָׂר')
    .replace(/יְמ\uFFFD+ינֶ/g, 'יְמִינֶ')
    .replace(/\uFFFD+/g, '')
    .replace(/([\u05B0-\u05BB])\1+/g, '$1')
    .replace(/(ר[\u05B0-\u05C7]*ו[\u05B0-\u05C7]*ש[\u05B0-\u05C7]*ל[\u05B7\u05B8])\u05DD\u05B4/g, '$1\u05D9\u05B4\u05DD')
    .replace(/בִּזְּמַן/g, 'בִּזְמַן')
    .replace(/הָגָּדוֹל/g, 'הַגָּדוֹל')
    .replace(/שָׁאַתָּה/g, 'שֶׁאַתָּה')
    .replace(/תַּעַשׁ(?=\s|$|[:.,])/g, 'תַּעַשׂ')
    .replace(/הַיֹּום/g, 'הַיּוֹם')
    .replace(/שְׁלֹש(?=\s)/g, 'שְׁלֹשׁ')
    .replace(/בַּמִשְׁפָּט/g, 'בַּמִּשְׁפָּט')
    .replace(/כתרבחזרת/g, 'כתר בחזרת')
    .replace(/מודים דרבנןבחזרת/g, 'מודים דרבנן בחזרת')
    .replace(/יִ?זְ?דַּ?קֵּ?ר/g, (m) => m.replace('ר', 'ק'))
    .replace(/מובה(?=\s|$|[.:])/g, 'מובא')
    .replace(/הש׳׳צ|הש׳'צ/g, 'הש״ץ')

  // Clean whitespace and duplicate punctuation per line
  s = s
    .split('\n')
    .map((line) =>
      line
        .replace(/[ \t]+/g, ' ')
        .replace(/\s+([:.,;!?])/g, '$1')
        .replace(/:{2,}/g, ':')
        .replace(/:\s*\./g, '.')
        .trim()
    )
    .filter((line) => line.length > 0)
    .join('\n')

  return s.trim()
}

const HALACHA_PREFIX_RE =
  /^(?:אם |טעה |נזכר |שכח |בחזרת |בתענית |בעשי[״"]ת|בעשרת |בקיץ|בחורף|בראש |בשבת|ביום |ביו"ט|בחנוכה|בפורים|במוצאי|בסוכות|בפסח|בשבועות|לר"ח|לפסח|לסכות|לשבת|בבית |יש אומרים|יש נוהגים|יש ש|יש לצרף|נהגו |קבעו |אמרו |מה שתקנו|הטעם |המתפלל |יחיד |שליח |חזן|קהל |ואומר |ועונים |וחוזר |אחר כך|יעמוד |ישב |יפסע |כש|סגולה |טוב לומר|מנהג |אלו ימים|המזמור |בפרק |במזמור |ברכה זו|כל שלא|אין אומרים|בימים ש|בימי שני|לפני |ואח"כ|על פירות|על היין|על מזונות|אם אכל|אם שתה|היוצא |הנכנס |נכנס |בקש |יצא |תפילה ל|תפלה ל|וממשיך|אורח |יכוין )/

function isWholeSmallHalacha(raw) {
  const t = String(raw || '').trim()
  if (!/^<small>/i.test(t) || !/<\/small>$/i.test(t)) return false
  const cleaned = cleanText(t, { keepSmallInline: true })
  const plain = stripNiqqudPlain(cleaned)
  if (!plain) return true
  if (niqqudRatio(cleaned) >= 0.25) return false
  if (HALACHA_PREFIX_RE.test(plain)) return true
  if (niqqudRatio(cleaned) < 0.20) return true
  return false
}

function splitAtCleanBoundary(text, maxLen = MAX_BLOCK_LEN, maxBytes = MAX_BLOCK_BYTES) {
  const str = String(text || '').trim()
  if (!str) return []
  if (str.length <= maxLen && Buffer.byteLength(str, 'utf8') <= maxBytes) return [str]

  const parts = []
  let rest = str
  while (rest.length > maxLen || Buffer.byteLength(rest, 'utf8') > maxBytes) {
    // Shrink char limit until prefix fits within both maxLen and maxBytes
    let limit = Math.min(maxLen, rest.length)
    while (limit > 40 && Buffer.byteLength(rest.slice(0, limit), 'utf8') > maxBytes) {
      limit = Math.floor(limit * 0.9)
    }
    const slice = rest.slice(0, limit + 1)
    let cut = -1

    // Prefer newline split inside second half
    const nlIdx = slice.lastIndexOf('\n')
    if (nlIdx >= Math.floor(limit * 0.4)) cut = nlIdx

    // Prefer sentence end (: or .)
    if (cut < 0) {
      const colonIdx = Math.max(slice.lastIndexOf(': '), slice.lastIndexOf('.\n'), slice.lastIndexOf('. '))
      if (colonIdx >= Math.floor(limit * 0.45)) cut = colonIdx + 1
    }

    // Fallback: comma
    if (cut < 0) {
      const commaIdx = slice.lastIndexOf(', ')
      if (commaIdx >= Math.floor(limit * 0.5)) cut = commaIdx + 1
    }

    // Fallback: space
    if (cut < 0) {
      const spIdx = slice.lastIndexOf(' ')
      if (spIdx > 0) cut = spIdx
    }

    if (cut <= 0) cut = limit
    while (cut < rest.length && /[\u0591-\u05BD\u05BF\u05C1\u05C2\u05C4\u05C5\u05C7]/.test(rest[cut])) {
      cut--
    }
    // Guarantee byte ceiling even after boundary adjustment
    while (cut > 20 && Buffer.byteLength(rest.slice(0, cut).trim(), 'utf8') > maxBytes) {
      const sp = rest.slice(0, cut - 1).lastIndexOf(' ')
      cut = sp > 20 ? sp : cut - 10
    }

    const head = rest.slice(0, cut).trim()
    if (head) parts.push(head)
    rest = rest.slice(cut).trim()
  }
  if (rest) parts.push(rest)
  return parts
}

function pushText(blocks, rawOrClean, opts = {}) {
  const txt = opts.alreadyClean ? String(rawOrClean || '').trim() : cleanText(rawOrClean, opts)
  if (!txt) return
  const chunks = splitAtCleanBoundary(txt, opts.maxLen || MAX_BLOCK_LEN, opts.maxBytes || MAX_BLOCK_BYTES)
  for (let i = 0; i < chunks.length; i++) {
    const blk = { type: opts.type || 'text', text: chunks[i] }
    if (opts.cond) blk.cond = opts.cond
    if (opts.highlight) blk.highlight = true
    if (opts.label && i === 0) blk.label = opts.label
    if (opts.inlineBreak) blk.inlineBreak = true
    blocks.push(blk)
  }
}

function pushNote(blocks, text, opts = {}) {
  pushText(blocks, text, { ...opts, type: 'note', alreadyClean: opts.alreadyClean ?? true })
}

/**
 * Split Aseret Yemei Teshuva inline insertions or parenthetical alternatives into conditional blocks.
 */
function splitAytInline(raw, nusach = 'ashkenaz') {
  const s = String(raw || '')
  // Pattern 1: Edot <small><small>בעשרת ימי תשובה אומר(ים):</small> INSERT </small>
  const edotM = s.match(
    /<small[^>]*>\s*(?:<small[^>]*>)?\s*בעשרת ימי תשובה אומר(?:ים)?:?\s*(?:<\/small>)?([\s\S]*?)<\/small>/i
  )
  if (edotM) {
    const beforeRaw = s.slice(0, edotM.index)
    const afterRaw = s.slice(edotM.index + edotM[0].length)
    const insert = cleanText(edotM[1])
    const insertPlain = stripNiqqudPlain(insert)
    if (/^השלום/.test(insertPlain)) {
      return {
        kind: 'alt_pair',
        normal: cleanText(beforeRaw + ' ' + afterRaw),
        ayt: cleanText(beforeRaw.replace(/שָׁ?לוֹם[\u05B0-\u05C7]*\s*$/, 'הַשָּׁלוֹם') + ' ' + afterRaw)
      }
    }
    const before = cleanText(beforeRaw)
    const after = cleanText(afterRaw)
    if (/^המלך (?:הקדוש|המשפט)/.test(insertPlain)) {
      const chatimaIdx = before.search(hebRe('ברוך אתה'))
      const body = chatimaIdx >= 0 ? before.slice(0, chatimaIdx).trim() : ''
      const normalChatima = chatimaIdx >= 0 ? before.slice(chatimaIdx).trim() : before
      const prefixAyt = normalChatima.replace(
        new RegExp('^(' + hebRe('ברוך אתה יהוה').source + ',?\\s*)[\\s\\S]*$'),
        '$1'
      )
      return {
        kind: 'edot_chatima',
        body,
        normalChatima,
        aytChatima: prefixAyt + insert,
        after
      }
    }
    return {
      kind: 'edot_insert',
      before,
      insert,
      after
    }
  }

  const c = cleanText(s)
  // Pattern 2: Kaddish לְעֵלָּא [מִן כָּל] (בעשי״ת ...) [מִן כָּל]
  if (/בעשי[״"]ת/.test(c) && (hebRe('לעלא').test(c) || hebRe('לעילא').test(c))) {
    const normal = c.replace(/\s*\(\s*בעשי[״"]ת[^)]*\)/g, '').replace(/\s+/g, ' ').trim()
    const sep = '[\\s\\u05BE-]+'
    const minKol = '(?:' + sep + hebRe('מן').source + sep + hebRe('כל').source + '[\\u05BE-]?)'
    const kaddishRe = new RegExp(
      '((?:' + hebRe('לעלא').source + '|' + hebRe('לעילא').source + '))' + minKol + '?\\s*\\(\\s*בעשי[״"]ת\\s+([^)]+)\\)' + minKol + '?',
      'g'
    )
    const leelaAyt = nusach === 'edot_hamizrach' ? 'לְעֵלָּא לְעֵלָּא מִכָּל' : 'לְעֵלָּא וּלְעֵלָּא מִכָּל'
    const ayt = c
      .replace(kaddishRe, leelaAyt)
      .replace(/\s+/g, ' ')
      .trim()
    return { kind: 'alt_pair', normal, ayt }
  }
  // Pattern 3: Oseh Shalom עֹשֶׂה (בעשי״ת הַשָּׁלוֹם) שָׁלוֹם OR עוֹשֶׂה שָׁלוֹם (בעשי״ת הַשָּׁלוֹם)
  if (/בעשי[״"]ת/.test(c) && hebRe('שלום').test(c)) {
    const normal = c
      .replace(/\s*\(\s*בעשי[״"]ת[^)]*\)\s*/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
    const ayt = c
      .replace(
        new RegExp(
          '(' + hebRe('עשה').source + '|' + hebRe('עושה').source + ')\\s*\\(\\s*בעשי[״"]ת\\s+([^)]+)\\)\\s*' + hebRe('שלום').source,
          'g'
        ),
        '$1 $2'
      )
      .replace(new RegExp(hebRe('שלום').source + '\\s*\\(\\s*בעשי[״"]ת\\s+([^)]+)\\)', 'g'), '$1')
      .replace(/\s+/g, ' ')
      .trim()
    return { kind: 'alt_pair', normal, ayt }
  }
  // Pattern 4: Inline "בעשי״ת מסיים: <alt chatima>" (e.g. Ashkenaz Kedusha L'Dor VaDor)
  const aytEndM = c.match(/בעשי[״"]ת\s+מסיים:?\s*([\s\S]+)$/)
  if (aytEndM) {
    const normal = c.slice(0, aytEndM.index).trim()
    const altChatima = aytEndM[1].trim()
    const chatimaIdx = normal.search(hebRe('ברוך אתה'))
    const ayt = chatimaIdx >= 0 ? `${normal.slice(0, chatimaIdx).trim()} ${altChatima}`.trim() : altChatima
    return { kind: 'alt_pair', normal, ayt }
  }
  return null
}

function pushAytSplit(blocks, rawOrClean, baseOpts = {}) {
  const sp = splitAytInline(rawOrClean, baseOpts.nusach || 'ashkenaz')
  if (!sp || sp.kind !== 'alt_pair') {
    pushText(blocks, rawOrClean, baseOpts)
    return
  }
  const type = baseOpts.type || 'text'
  const normalCond = baseOpts.cond ? `${baseOpts.cond}&!aseret_yemei_teshuva` : '!aseret_yemei_teshuva'
  const aytCond = baseOpts.cond ? `${baseOpts.cond}&aseret_yemei_teshuva` : 'aseret_yemei_teshuva'
  pushText(blocks, sp.normal, { ...baseOpts, type, cond: normalCond, alreadyClean: true })
  pushText(blocks, sp.ayt, {
    ...baseOpts,
    type,
    cond: aytCond,
    highlight: type === 'text',
    label: type === 'text' ? 'עשי״ת' : undefined,
    alreadyClean: true
  })
}

/**
 * Filter & push an array of raw Sefaria segments into blocks.
 * Skips boilerplate halachic essays and ensures opts.label appears only on the first emitted block.
 */
function pushSegments(blocks, rawSegs, opts = {}) {
  const skipPats = opts.skipPatterns || [
    /אם שכח/,
    /טעה ולא אמר/,
    /נזכר קודם/,
    /יצא וא"צ/,
    /מי שאינו מדקדק/,
    /מה שתקנו/,
    /הטעם שנהגו/,
    /קבעו לשנות/,
    /קבעו פסוקים/,
    /אמרו חכמים/,
    /סגולה לומר/,
    /בבית האבל/,
    /כשמכריזים דבר/,
    /נהגו לומר בכל ימי/,
    /שמונה עשרה פסוקים של יהי כבוד/,
    /ברכה זו משה רבינו/,
    /ברכה זו יהושע תקנה/,
    /בונה ירושלים דוד ושלמה/,
    /הטוב והמטיב ביבנה/,
    /אם סמוך על שלחן/,
    /אם אוכל על שלחן/,
    /דיני שכחה/,
    /לא יפסיק בין/,
    /אין אומרים ברכה זו ב/,
    /צריך לאומרו בניגון/,
    /ספר היכלות/,
    /טור או"ח/,
    /אבודרהם/,
    /מורה באצבע/,
    /ערוך השולחן/,
    /המזמור הזה מדבר/,
    /בפרק זה התחיל/,
    /במזמור הזה יש/,
    /בברכה זו נכללים/,
    /המתפלל צריך שיכוין/,
    /צריך לכוין בתהלה/,
    /דרש ר' שמלאי/,
    /מזמור זה אמרו שלמה/,
    /מזמור לתודה יש לאומרו/,
    /שנמצאים ב"תעניות/,
    /אחר שהניח תפלין/,
    /אחר שיניח התפילין/,
    /יעשה צרכיו/,
    /אם הטיל מים/,
    /יסמוך ברכה זו/,
    /אם הפסיק ביניהם/,
    /כיון שהתחיל לומר ברוך שאמר/,
    /אם סיים האדם ברוך שאמר/,
    /כשיגיע לקריאת שמע/,
    /אם נשאר ער עד אחר חצות/,
    /צריך להזהר מאד/,
    /קודם שיקרא קריאת שמע/,
    /היוצא לדרך אפילו/,
    /כתב הלבוש/,
    /טעם נכון למה נתקן הוידוי/,
    /כשנופל על פניו/,
    /הא דתקינו לשנות/,
    /הרוצה להתענות תענית יחיד/,
    /ביום תענית יאמר/
  ]

  let labeled = false
  for (const raw of rawSegs) {
    if (!raw) continue
    const cleaned = cleanText(raw, opts)
    if (!cleaned) continue
    const plain = stripNiqqudPlain(cleaned)
    if (!plain) continue
    if (opts.excludeRe && opts.excludeRe.test(plain)) continue
    if (skipPats.some((re) => re.test(plain))) continue

    const curOpts = { ...opts, alreadyClean: true }
    if (curOpts.label && labeled) delete curOpts.label

    if (opts.type === 'note') {
      if (plain.length <= (opts.maxNoteLen || 500)) {
        pushNote(blocks, cleaned, curOpts)
        labeled = true
      }
      continue
    }

    // Check if segment is purely a short rubric/instruction in <small>
    if (isWholeSmallHalacha(raw)) {
      if (/אינה פותחת בברוך/.test(plain)) continue
      if (plain.length <= (opts.maxNoteLen || 110) && !opts.dropSmallNotes) {
        pushNote(blocks, cleaned, curOpts)
        labeled = true
      }
      continue
    }

    // Route unvocalized rubric/commentary lines (not token placeholders) to note or drop
    if (!cleaned.startsWith('{')) {
      const letters = (cleaned.match(/[\u05D0-\u05EA]/g) || []).length
      const marks = (cleaned.match(/[\u05B0-\u05C7]/g) || []).length
      if (letters >= 6 && marks / letters < 0.45) {
        if (/^(?:נוהגים להרבות|ושלחו תפלתם|יש להפסיק מעט|יש לצרף)/.test(plain) && opts.dropSmallNotes) {
          continue
        }
        if (/^(?:יש לצרף|יש להפסיק מעט|נוהגים להרבות|ושלחו תפלתם)/.test(plain)) {
          pushNote(blocks, cleaned, curOpts)
        } else if (plain.length <= (opts.maxNoteLen || 110) && !opts.dropSmallNotes) {
          pushNote(blocks, cleaned, curOpts)
        } else if (/^(?:עומדים ואומרים|מודים דרבנן|קהל וש|נשים אומרות|בט׳ אב|אומר ג׳ פעמים|ואח״כ יאמר|לאחר ברכת כהנים|יאמר כל פסוק)/.test(plain)) {
          pushNote(blocks, cleaned, curOpts)
        }
        labeled = true
        continue
      }
    }

    pushText(blocks, cleaned, curOpts)
    labeled = true
  }
}

// ---------------------------------------------------------------------------
// 3. Prayer Assemblers
// ---------------------------------------------------------------------------

function makePrayer(id, nusach, title, group, sections, nextPrayer = null, nextLabel = null, amidahExtras = null) {
  const obj = { id, nusach, title, group, sections: sections.filter((s) => s.blocks.length > 0) }
  if (nextPrayer) {
    obj.nextPrayer = nextPrayer
    if (nextLabel) obj.nextLabel = nextLabel
  }
  if (Array.isArray(amidahExtras) && amidahExtras.length > 0) {
    const validExtras = amidahExtras.filter((ex) => ex && Array.isArray(ex.blocks) && ex.blocks.length > 0)
    if (validExtras.length > 0) obj.amidahExtras = validExtras
  }
  return obj
}

function combineCond(a, b) {
  if (a && b) return `${a}&${b}`
  return a || b || undefined
}

function normalizeKaddishPunct(str, nusach) {
  let out = String(str || '').replace(/\s+/g, ' ').trim()
  if (!out) return out
  if (nusach === 'ashkenaz') {
    out = out
      .replace(new RegExp('(' + hebRe('עלמיא').source + ')(?!\\s*[:.])'), '$1:')
      .replace(new RegExp(hebRe('דקדשא').source, 'g'), 'דְּקוּדְשָׁא')
      .replace(new RegExp('(' + hebRe('ואמרו אמן').source + '),?$'), '$1:')
  } else if (nusach === 'sfard') {
    out = out
      .replace(new RegExp('(' + hebRe('ואמרו אמן').source + '),$'), '$1:')
      .replace(new RegExp('(' + hebRe('ואמרו אמן').source + ')$'), '$1:')
      .replace(new RegExp('(' + hebRe('בריך הוא').source + ')(?!\\s*[:.])'), '$1:')
  } else if (nusach === 'edot_hamizrach') {
    out = out
      .replace(new RegExp(hebRe('כרעותה').source + '(?!\\u05BC)', 'g'), 'כִּרְעוּתֵהּ')
      .replace(new RegExp(hebRe('מלכותה').source + '(?!\\u05BC)', 'g'), 'מַלְכוּתֵהּ')
      .replace(new RegExp(hebRe('פרקנה').source + '(?!\\u05BC)', 'g'), 'פֻּרְקָנֵהּ')
      .replace(new RegExp(hebRe('פורקנה').source + '(?!\\u05BC)', 'g'), 'פֻּרְקָנֵהּ')
      .replace(/ּּ/g, 'ּ')
  }
  return out.replace(/:{2,}/g, ':').trim()
}

function pushKaddishSegment(blocks, raw, cond, nusach = 'ashkenaz') {
  const sp = splitAytInline(raw, nusach)
  if (sp && sp.kind === 'alt_pair') {
    const normCond = combineCond(cond, '!aseret_yemei_teshuva')
    const aytCond = combineCond(cond, 'aseret_yemei_teshuva')
    pushText(blocks, normalizeKaddishPunct(sp.normal, nusach), { type: 'text', cond: normCond, alreadyClean: true })
    pushText(blocks, normalizeKaddishPunct(sp.ayt, nusach), {
      type: 'text',
      cond: aytCond,
      highlight: true,
      label: 'עשי״ת',
      alreadyClean: true
    })
    return
  }

  let c = cleanText(raw)
    .replace(/\[([^\]]+)\]\s*/g, '($1) ')
    .replace(/\(\s*בא"י\s+([^)]+)\)/g, '$1')
    .replace(/\s*\(\s*נ"א\s+[^)]+\)/g, '')
    .replace(/^יפסע שלש פסיעות לאחור\s*/, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!c) return
  c = normalizeKaddishPunct(c, nusach)

  const leelaRe = new RegExp(
    hebRe('לעלא').source + '[\\s\\u05BE]+' + hebRe('מן').source + '[\\s\\u05BE]+' + hebRe('כל').source,
    'g'
  )
  // Negative lookbehind prevents matching יַעֲשֶׂה שָׁלוֹם -> יַעֲשֶׂה הַשָּׁלוֹם
  const osehRe = new RegExp(
    '(?<![\\u05D0-\\u05EA\\u05B0-\\u05C7])(' + hebRe('עשה').source + '|' + hebRe('עושה').source + ')[\\s]+' + hebRe('שלום').source,
    'g'
  )

  if (leelaRe.test(c) || osehRe.test(c)) {
    leelaRe.lastIndex = 0
    osehRe.lastIndex = 0
    const leelaAyt = nusach === 'edot_hamizrach' ? 'לְעֵלָּא לְעֵלָּא מִכָּל' : 'לְעֵלָּא וּלְעֵלָּא מִכָּל'
    const aytStr = c
      .replace(leelaRe, leelaAyt)
      .replace(osehRe, '$1 הַשָּׁלוֹם')
      .replace(/\s+/g, ' ')
      .trim()
    if (aytStr !== c) {
      pushText(blocks, c, { type: 'text', cond: combineCond(cond, '!aseret_yemei_teshuva'), alreadyClean: true })
      pushText(blocks, aytStr, {
        type: 'text',
        cond: combineCond(cond, 'aseret_yemei_teshuva'),
        highlight: true,
        label: 'עשי״ת',
        alreadyClean: true
      })
      return
    }
  }

  pushText(blocks, c, { type: 'text', cond, alreadyClean: true })
}

function pushKaddish(blocks, nusach, kind, extraCond = null) {
  const cond = combineCond('minyan', extraCond)
  const labels = {
    half: 'חצי קדיש:',
    shalem: nusach === 'edot_hamizrach' ? 'קדיש תתקבל:' : 'קדיש שלם:',
    yatom: nusach === 'edot_hamizrach' ? 'קדיש יהא שלמא:' : 'קדיש יתום:',
    derabbanan: nusach === 'edot_hamizrach' ? 'קדיש על ישראל (דרבנן):' : 'קדיש דרבנן:'
  }
  pushNote(blocks, labels[kind] || 'קדיש:', { cond })

  let segs = []
  if (nusach === 'ashkenaz') {
    if (kind === 'half') {
      segs = loadRef('Siddur Ashkenaz, Weekday, Shacharit, Pesukei Dezimra, Half Kaddish').slice(1)
    } else if (kind === 'shalem') {
      segs = loadRef('Siddur Ashkenaz, Weekday, Shacharit, Concluding Prayers, Kaddish Shalem')
    } else if (kind === 'yatom') {
      segs = loadRef('Siddur Ashkenaz, Weekday, Shacharit, Concluding Prayers, Mourner\'s Kaddish')
    } else if (kind === 'derabbanan') {
      segs = loadRef('Siddur Ashkenaz, Weekday, Shacharit, Preparatory Prayers, Korbanot, Kaddish DeRabbanan').slice(1)
    }
  } else if (nusach === 'sfard') {
    if (kind === 'half') {
      segs = loadRef('Siddur Sefard, Weekday Shacharit, Yishtabach').slice(5, 9)
    } else if (kind === 'shalem') {
      segs = loadRef('Siddur Sefard, Weekday Mincha, Tachanun').slice(18, 24)
    } else if (kind === 'yatom') {
      segs = loadRef('Siddur Sefard, Weekday Mincha, Tachanun').slice(27, 32)
    } else if (kind === 'derabbanan') {
      segs = loadRef('Siddur Sefard, Rosh Chodesh, Mussaf').slice(55, 57)
    }
  } else {
    const uv = loadRef('Siddur Edot HaMizrach, Weekday Shacharit, Uva LeSion')
    if (kind === 'half') {
      segs = [uv[4]]
    } else if (kind === 'shalem') {
      segs = uv.slice(4, 8)
    } else if (kind === 'yatom') {
      segs = [uv[4], uv[6], uv[7]]
    } else if (kind === 'derabbanan') {
      segs = loadRef('Siddur Edot HaMizrach, Weekday Shacharit, Incense Offering').slice(32, 35)
    }
  }

  for (const raw of segs) {
    pushKaddishSegment(blocks, raw, cond, nusach)
  }
}

function pushYehiShem(blocks, cond = null) {
  const raw = loadRef('Siddur Edot HaMizrach, Weekday Shacharit, Amida')[107] || ''
  const txt = cleanText(raw).replace(/\s*ואחר כך אומר הש[״"']צ חצי קדיש\s*$/, '').trim()
  if (txt) pushText(blocks, txt, { cond, alreadyClean: true })
}

function pushChazanAneinu(extras, nusach) {
  const edotAm = loadRef('Siddur Edot HaMizrach, Weekday Shacharit, Amida')
  const cb = []
  pushNote(cb, 'חזן (בחזרת הש״ץ, בין גואל לרפאנו):', { cond: 'minyan&fast_day' })
  if (nusach === 'edot_hamizrach') {
    pushText(cb, edotAm[15], { cond: 'minyan&fast_day' })
    pushText(cb, edotAm[16], { cond: 'minyan&fast_day' })
  } else {
    const txt = cleanText(edotAm[15]).replace(/^עֲנֵנוּ אָבִינוּ עֲנֵנוּ/, 'עֲנֵנוּ יְהֹוָה עֲנֵנוּ')
    pushText(cb, txt, { cond: 'minyan&fast_day', alreadyClean: true })
    pushText(cb, edotAm[16], { cond: 'minyan&fast_day' })
  }
  extras.push({
    id: 'chazan_aneinu',
    title: 'עננו לחזן (תענית)',
    cond: 'minyan&fast_day',
    blocks: cb
  })
}

function pushAvinuMalkeinu(sections, nusach, isMincha = false) {
  const b = []
  if (nusach === 'edot_hamizrach') {
    const ea = loadRef('Siddur Edot HaMizrach, Weekday Shacharit, Amida')
    pushSegments(b, ea.slice(74, 106), { cond: 'avinu_malkeinu' })
  } else {
    const ref =
      nusach === 'ashkenaz'
        ? 'Siddur Ashkenaz, Weekday, Shacharit, Post Amidah, Avinu Malkenu'
        : 'Siddur Sefard, Weekday Shacharit, Avinu Malkeinu'
    const arr = loadRef(ref)
    for (let i = 1; i < arr.length; i++) {
      const cleaned = cleanText(arr[i])
      const plain = stripNiqqudPlain(cleaned)
      if (!plain || /בשני וחמישי יאמר|בתענית ציבור$|^בעשי[״"]ת:?\s*$|^בעשרת ימי תשובה:?\s*$|^בתענית ציבור:?\s*$/.test(plain)) continue
      if (/^בעשי[״"]ת:/.test(plain)) {
        pushText(b, cleaned.replace(/^בעשי[״"]ת:\s*/, ''), {
          cond: 'avinu_malkeinu&aseret_yemei_teshuva',
          alreadyClean: true
        })
      } else if (/^בתענית ציבור:/.test(plain)) {
        pushText(b, cleaned.replace(/^בתענית ציבור:\s*/, ''), {
          cond: 'avinu_malkeinu&fast_day&!aseret_yemei_teshuva',
          alreadyClean: true
        })
      } else if (/כתבנו בספר/.test(plain)) {
        pushText(b, cleaned, { cond: 'avinu_malkeinu&aseret_yemei_teshuva', alreadyClean: true })
      } else if (/זכרנו לחיים|זכרנו לגאולה|זכרנו לפרנסה|זכרנו לזכיות|זכרנו לזכויות|זכרנו לסליחה/.test(plain)) {
        pushText(b, cleaned, { cond: 'avinu_malkeinu&fast_day&!aseret_yemei_teshuva', alreadyClean: true })
      } else {
        pushText(b, cleaned, { cond: 'avinu_malkeinu', alreadyClean: true })
      }
    }
  }
  if (!isMincha) {
    pushKaddish(b, nusach, 'half', 'avinu_malkeinu')
  }
  sections.push({ id: 'avinu_malkeinu', title: 'אבינו מלכנו', cond: 'avinu_malkeinu', blocks: b })
}

function pushTorahReading(sections, nusach) {
  const b = []
  if (nusach === 'edot_hamizrach') {
    pushYehiShem(b, 'no_tachanun&!hallel_any')
  }
  pushKaddish(b, nusach, 'half', 'no_tachanun&!hallel_any')

  if (nusach === 'ashkenaz') {
    const pre = 'Siddur Ashkenaz, Weekday, Shacharit, Torah Reading'
    pushSegments(b, loadRef(`${pre}, Removing the Torah from Ark, Vayehi Binsoa`).slice(2))
    pushSegments(b, loadRef(`${pre}, Removing the Torah from Ark, Lekha Hashem`))
    pushSegments(b, loadRef(`${pre}, Reading from Sefer, Birkat HaTorah`))
    pushSegments(b, loadRef(`${pre}, Reading from Sefer, Raising the Torah`).slice(1, 3))
    pushKaddish(b, nusach, 'half')
    pushSegments(b, loadRef(`${pre}, Returning Sefer to Aron, Yehalelu`).slice(1))
    pushSegments(b, loadRef(`${pre}, Returning Sefer to Aron, Uvenucho Yomar`))
  } else if (nusach === 'sfard') {
    const tr = loadRef('Siddur Sefard, Weekday Shacharit, Torah Reading')
    pushSegments(b, [tr[4], tr[6], tr[8], tr[10]])
    pushSegments(b, tr.slice(17, 24))
    pushSegments(b, tr.slice(32, 34))
    pushKaddish(b, nusach, 'half')
    const ret = loadRef('Siddur Sefard, Rosh Chodesh, Returning Sefer Torah')
    pushSegments(b, [ret[5], ret[7], ret[10]])
  } else {
    const tr = loadRef('Siddur Edot HaMizrach, Weekday Shacharit, Torah Reading')
    pushSegments(b, tr.slice(5, 18))
    pushKaddish(b, nusach, 'half')
    const ret = loadRef('Siddur Sefard, Rosh Chodesh, Returning Sefer Torah')
    pushSegments(b, [ret[5], ret[7], ret[10]])
  }

  sections.push({ id: 'torah_reading', title: 'קריאת התורה', cond: 'torah_reading', blocks: b })
}

function pushAdonOlam(sections) {
  const b = []
  pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Preparatory Prayers, Adon Olam'))
  sections.push({ id: 'adon_olam', title: 'אדון עולם', blocks: b })
}

function pushBarchuLines(blocks, rawLines, cond = 'minyan') {
  const labels = ['חזן:', 'קהל:', 'חזן:']
  let idx = 0
  for (const raw of rawLines) {
    const c = cleanText(raw)
    if (!c) continue
    const stripped = c.replace(/^(?:ואומר החזן:?|ועונים הקהל:?|וחוזר החזן:?|אומרים:?|וחוזרים:?)\s*/g, '').trim()
    if (!stripped) continue
    pushNote(blocks, `${labels[Math.min(idx, 2)]} ${stripped}`, { cond })
    idx += 1
  }
}

function pushEinKeloheinuKetoret(sections, nusach) {
  const b = []
  if (nusach === 'ashkenaz') {
    const ein = loadRef('Siddur Ashkenaz, Weekday, Shacharit, Concluding Prayers, Korbanot (Israel), Ein Kelohenu')
    const ket = loadRef('Siddur Ashkenaz, Weekday, Shacharit, Preparatory Prayers, Korbanot, Ketoret')
    const pit = loadRef('Siddur Ashkenaz, Weekday, Shacharit, Concluding Prayers, Korbanot (Israel), Pitum HaKetoret')
    pushText(b, ein[0])
    pushText(b, ein[1])
    pushText(
      b,
      cleanText(ein[2] || ket[0])
        .replace(/בארמנותייך/g, 'בְּאַרְמְנוֹתָיִךְ')
        .replace(/שֶׁהִקְטִרוּ/g, 'שֶׁהִקְטִירוּ'),
      { alreadyClean: true }
    )
    pushSegments(b, pit.slice(0, 2))
    pushSegments(b, ket.slice(5, 7))
    pushNote(b, 'אומרים ג׳ פעמים:')
    pushText(b, cleanText(ket[7]).replace(/ג"פ:\s*/g, ''), { alreadyClean: true })
    pushText(b, ket[8])
    pushSegments(b, pit.slice(2, 4))
  } else if (nusach === 'sfard') {
    const mu = loadRef('Siddur Sefard, Rosh Chodesh, Mussaf')
    pushSegments(b, mu.slice(44, 48))
    pushNote(b, 'אומרים ג׳ פעמים:')
    pushText(b, cleanText(mu[48]).replace(/^\(\s*ג"פ:?\s*\)\s*/, ''), { alreadyClean: true })
    pushText(b, cleanText(mu[49]).replace(/^\(\s*ג"פ:?\s*\)\s*/, ''), { alreadyClean: true })
    pushText(b, cleanText(mu[50]).replace(/^\(\s*ג"פ:?\s*\)\s*/, ''), { alreadyClean: true })
    pushSegments(b, mu.slice(51, 54))
  } else {
    const mu = loadRef('Siddur Sefard, Rosh Chodesh, Mussaf')
    pushText(b, mu[44])
    const einOnly = cleanText(mu[45])
      .replace(new RegExp('\\s*' + hebRe('אתה הוא שהקטירו').source + '[\\s\\S]*$'), '')
      .trim()
    pushText(b, einOnly, { alreadyClean: true })
    const incM = loadRef('Siddur Edot HaMizrach, Shabbat Mussaf, Incense Offering')
    pushSegments(b, incM.slice(1, 9), { dropSmallNotes: true })
  }
  pushKaddish(b, nusach, 'derabbanan')
  if (nusach === 'edot_hamizrach') {
    const bar = loadRef('Siddur Ashkenaz, Weekday, Shacharit, Concluding Prayers, Korbanot (Israel), Barchu')
    pushBarchuLines(b, [bar[1], bar[3]], 'minyan')
  }
  sections.push({ id: 'ein_keloheinu_ketoret', title: 'אין כאלהינו ופיטום הקטורת', blocks: b })
}

// ===========================================================================
// ASHKENAZ BUILDER
// ===========================================================================

function buildAshkenaz() {
  const n = 'ashkenaz'
  const prayers = {}

  // --- shacharit_1: ברכות השחר וקרבנות ---
  {
    const s1 = []
    {
      const b = []
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Preparatory Prayers, Modeh Ani'))
      pushNote(b, 'נוטלים ידיים ומברכים:')
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Preparatory Prayers, Netilat Yadayim'))
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Preparatory Prayers, Asher Yatzar'))
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Preparatory Prayers, Elokai Neshama'))
      s1.push({ id: 'modeh_asher', title: 'מודה אני ונטילת ידיים', blocks: b })
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Preparatory Prayers, Torah Blessings'))
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Preparatory Prayers, Torah Study'))
      s1.push({ id: 'birkot_hatorah', title: 'ברכות התורה', blocks: b })
    }
    {
      const b = []
      const mb = loadRef('Siddur Ashkenaz, Weekday, Shacharit, Preparatory Prayers, Morning Blessings')
      for (let i = 0; i < mb.length; i++) {
        if (i === 0) {
          pushText(b, cleanText(mb[0]).replace(/וּבִין/g, 'וּבֵין'), { alreadyClean: true })
        } else if (i === 4) {
          pushNote(b, 'נשים אומרות:')
          pushText(b, 'בָּרוּךְ אַתָּה יְהֹוָה אֱלֹהֵינוּ מֶלֶךְ הָעוֹלָם שֶׁעָשַׂנִי כִּרְצוֹנוֹ:', { alreadyClean: true })
        } else if (i === 10) {
          pushSegments(b, [mb[i]], { cond: '!tisha_bav&!yom_kippur' })
        } else {
          pushSegments(b, [mb[i]])
        }
      }
      const sov = loadRef('Siddur Ashkenaz, Weekday, Shacharit, Preparatory Prayers, Sovereignty of Heaven')
      pushSegments(b, sov)
      s1.push({ id: 'birkot_hashachar', title: 'ברכות השחר', blocks: b })
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Preparatory Prayers, Ma Tovu'))
      pushNote(b, 'בעטיפת טלית קטן:')
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Preparatory Prayers, Tzitzit'))
      pushNote(b, 'בעטיפת טלית גדול:')
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Preparatory Prayers, Tallit'), {
        excludeRe: /^ברכי נפשי/
      })
      const tefillin = loadRef('Siddur Ashkenaz, Weekday, Shacharit, Preparatory Prayers, Tefillin')
      pushNote(b, 'בהנחת תפילין:', { cond: '!shabbat&!yom_tov' })
      pushSegments(b, tefillin.filter((s) => !/לשם יחוד/.test(stripNiqqudPlain(s))), { cond: '!shabbat&!yom_tov' })
      s1.push({ id: 'tallit_tefillin', title: 'מה טובו, טלית ותפילין', blocks: b })
    }
    {
      const b = []
      const tamid = loadRef('Siddur Ashkenaz, Weekday, Shacharit, Preparatory Prayers, Korbanot, Korban HaTamid')
      pushSegments(b, tamid.filter((s) => !/בראשי חדשים/.test(stripNiqqudPlain(s))))
      const rcNum = loadRef('Numbers 28:11-15')
      pushNote(b, 'בראש חודש:', { cond: 'rosh_chodesh' })
      pushSegments(b, rcNum, { cond: 'rosh_chodesh', highlight: true, label: 'מוסף ר״ח' })
      s1.push({ id: 'korbanot', title: 'קרבנות ופרשת התמיד', blocks: b })
    }
    {
      const b = []
      const ketoret = loadRef('Siddur Ashkenaz, Weekday, Shacharit, Preparatory Prayers, Korbanot, Ketoret')
      pushSegments(b, ketoret.slice(0, 7))
      pushNote(b, 'אומרים ג׳ פעמים:')
      pushText(b, cleanText(ketoret[7]).replace(/ג"פ:\s*/g, ''), { alreadyClean: true })
      pushText(b, ketoret[8])
      const sefKorb = loadRef('Siddur Sefard, Weekday Shacharit, Korbanot')
      if (sefKorb[22]) {
        pushNote(b, 'אנא בכח:')
        pushText(b, sefKorb[22])
      }
      s1.push({ id: 'pittum_haketoret', title: 'פיטום הקטורת', blocks: b })
    }
    {
      const b = []
      const laws = loadRef('Siddur Ashkenaz, Weekday, Shacharit, Preparatory Prayers, Korbanot, Laws of Sacrifices')
      pushSegments(b, laws.slice(1))
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Preparatory Prayers, Korbanot, Baraita of Rabbi Yishmael'))
      pushKaddish(b, n, 'derabbanan')
      s1.push({ id: 'eizehu_mekoman', title: 'איזהו מקומן ורבי ישמעאל', blocks: b })
    }
    prayers.shacharit_1 = makePrayer('shacharit_1', n, 'שחרית א׳ • ברכות השחר', 'shacharit', s1, 'shacharit_2', 'פסוקי דזמרה')
  }

  // --- shacharit_2: פסוקי דזמרה ---
  {
    const s2 = []
    {
      const b = []
      const introPs = loadRef('Siddur Ashkenaz, Weekday, Shacharit, Pesukei Dezimra, Introductory Psalm')
      pushSegments(b, introPs.slice(1))
      pushKaddish(b, n, 'yatom')
      s2.push({ id: 'mizmor_shir_chanukat', title: 'מזמור שיר חנוכת הבית', blocks: b })
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Pesukei Dezimra, Barukh She\'amar'))
      s2.push({ id: 'baruch_sheamar', title: 'ברוך שאמר', blocks: b })
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Pesukei Dezimra, Hodu'))
      s2.push({ id: 'hodu', title: 'הודו', blocks: b })
    }
    {
      const b = []
      pushNote(b, 'מזמור לתודה (מדלגים בערב פסח, בחוה״מ פסח ובערב יו״כ):', { cond: '!no_mizmor_letoda' })
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Pesukei Dezimra, Mizmor Letoda'), {
        cond: '!no_mizmor_letoda'
      })
      s2.push({ id: 'mizmor_letoda', title: 'מזמור לתודה', cond: '!no_mizmor_letoda', blocks: b })
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Pesukei Dezimra, Yehi Chevod'))
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Pesukei Dezimra, Ashrei'))
      for (const p of ['Psalm 146', 'Psalm 147', 'Psalm 148', 'Psalm 149', 'Psalm 150']) {
        pushSegments(b, loadRef(`Siddur Ashkenaz, Weekday, Shacharit, Pesukei Dezimra, ${p}`))
      }
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Pesukei Dezimra, Closing Verses'))
      s2.push({ id: 'ashrei_psalms', title: 'יהי כבוד, אשרי והללויה', blocks: b })
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Pesukei Dezimra, Vayevarech David'))
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Pesukei Dezimra, Ata Hu'))
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Pesukei Dezimra, Az Yashir'))
      s2.push({ id: 'shirat_hayam', title: 'ויברך דוד ושירת הים', blocks: b })
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Pesukei Dezimra, Yishtabach'))
      const ps130 = loadRef('Siddur Ashkenaz, Weekday, Shacharit, Pesukei Dezimra, Psalm 130')
      pushSegments(b, ps130.slice(1), {
        cond: 'aseret_yemei_teshuva',
        highlight: true,
        label: 'שיר המעלות (עשי״ת)'
      })
      pushKaddish(b, n, 'half')
      s2.push({ id: 'yishtabach', title: 'ישתבח', blocks: b })
    }
    prayers.shacharit_2 = makePrayer('shacharit_2', n, 'שחרית ב׳ • פסוקי דזמרה', 'shacharit', s2, 'shacharit_3', 'ק״ש וברכותיה')
  }

  // --- shacharit_3: ק״ש וברכותיה ---
  {
    const s3 = []
    {
      const b = []
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Blessings of the Shema, Barchu'), {
        cond: 'minyan',
        excludeRe: /^אין להפסיק כלל/
      })
      pushNote(b, 'הקהל אומרים בלחש: יִתְבָּרַךְ וְיִשְׁתַּבַּח וְיִתְפָּאַר וְיִתְרוֹמַם וְיִתְנַשֵּׂא שְׁמוֹ שֶׁל מֶלֶךְ מַלְכֵי הַמְּלָכִים הַקָּדוֹשׁ בָּרוּךְ הוּא:', { cond: 'minyan' })
      const yo1 = loadRef('Siddur Ashkenaz, Weekday, Shacharit, Blessings of the Shema, First Blessing before Shema')
      for (const raw of yo1) {
        const cleaned = cleanText(raw).replace(/קָדוֹשׁ,\s*קָדוֹשׁ,\s*קָדוֹשׁ/g, 'קָדוֹשׁ קָדוֹשׁ קָדוֹשׁ')
        pushSegments(b, [cleaned], { alreadyClean: true })
      }
      s3.push({ id: 'yotzer_or', title: 'ברכו ויוצר אור', blocks: b })
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Blessings of the Shema, Second Blessing before Shema'))
      s3.push({ id: 'ahavah_rabbah', title: 'אהבה רבה', blocks: b })
    }
    {
      const b = []
      const ashSh = loadRef('Siddur Ashkenaz, Weekday, Shacharit, Blessings of the Shema, Shema')
      pushText(b, ashSh[1], { cond: '!minyan' })
      pushSegments(b, ashSh.slice(2, 10))
      pushNote(b, 'חזן: יְהֹוָה אֱלֹהֵיכֶם אֱמֶת.', { cond: 'minyan' })
      s3.push({ id: 'shema', title: 'קריאת שמע', blocks: b })
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Blessings of the Shema, Blessing after Shema'))
      s3.push({ id: 'emet_veyatziv', title: 'אמת ויציב וגאל ישראל', blocks: b })
    }
    prayers.shacharit_3 = makePrayer('shacharit_3', n, 'שחרית ג׳ • ק״ש וברכותיה', 'shacharit', s3, 'shacharit_4', 'עמידה')
  }

  // Helper for Ashkenaz Amidah (mode: 'shacharit' | 'mincha' | 'maariv')
  function buildAshkenazAmidahSections(mode) {
    const pre = 'Siddur Ashkenaz, Weekday, Shacharit, Amidah'
    const secs = []
    const extras = []

    // 1. Avot, Gevurot & Kedushah (Kedushah extracted into amidahExtras)
    {
      const b = []
      if (mode === 'mincha') {
        pushText(b, 'כִּי שֵׁם יְהֹוָה אֶקְרָא הָבוּ גֹדֶל לֵאלֹהֵינוּ:', { alreadyClean: true })
      }
      const pat = loadRef(`${pre}, Patriarchs`)
      // pat[0] is Kitzur Shulchan Aruch halacha essay; pat[1] is Adonai Sefatai; pat[2] is Avot; pat[3] is Zochreinu; pat[5] is Melech Ozer..Magen Avraham
      pushText(b, pat[1])
      pushText(b, pat[2])
      pushText(b, cleanText(pat[3]).replace(/^בעשי[״"]ת:\s*/, ''), {
        cond: 'aseret_yemei_teshuva',
        highlight: true,
        label: 'עשי״ת',
        alreadyClean: true
      })
      pushText(b, pat[5])

      const gev = loadRef(`${pre}, Divine Might`)
      pushText(b, gev[0])
      pushNote(b, '(יש נוהגים בא״י: מוֹרִיד הַטָּל)', { cond: 'morid_hatal' })
      pushText(b, gev[4], { cond: 'mashiv_haruach', highlight: true, label: 'חורף' })
      pushText(b, gev[6])
      pushText(b, cleanText(gev[7]).replace(/^בעשי[״"]ת:\s*/, ''), {
        cond: 'aseret_yemei_teshuva',
        highlight: true,
        label: 'עשי״ת',
        alreadyClean: true
      })
      pushText(b, gev[9])

      if (mode !== 'maariv') {
        const ked = loadRef(`${pre}, Kedushah`)
        const kb = []
        for (const raw of ked) {
          const pl = stripNiqqudPlain(cleanText(raw))
          if (/^(?:קהל וחזן|שליח ציבור|חזן):?$/.test(pl)) {
            pushNote(kb, cleanText(raw), { cond: 'minyan' })
          } else {
            pushAytSplit(kb, raw, { type: 'text', cond: 'minyan', maxLen: 380, nusach: n })
          }
        }
        extras.push({ id: 'kedusha', title: 'קדושה (חזרת הש״ץ)', cond: 'minyan', blocks: kb })
        pushChazanAneinu(extras, n)
      }
      const hol = loadRef(`${pre}, Holiness of God`)
      pushText(b, hol[0])
      pushText(b, hol[1], { cond: '!aseret_yemei_teshuva' })
      pushText(b, cleanText(hol[2]).replace(/^בעשי[״"]ת מסיים:\s*/, ''), {
        cond: 'aseret_yemei_teshuva',
        highlight: true,
        label: 'עשי״ת',
        alreadyClean: true
      })
      secs.push({ id: 'avot_gevurot', title: 'אבות, גבורות וקדושה', blocks: b })
    }

    // 2. Middle blessings (Da'at .. Shomea Tefillah)
    {
      const b = []
      if (mode === 'maariv') {
        const mk = loadRef('Siddur Ashkenaz, Weekday, Maariv, Amidah, Knowledge')
        pushText(b, mk[0])
        pushText(b, cleanText(mk[1]).replace(/\s*וְ\.\.\.\s*$/, '').trim(), {
          cond: 'motzaei_shabbat',
          highlight: true,
          label: 'מוצ״ש',
          alreadyClean: true
        })
        pushText(b, mk[2])
      } else {
        pushSegments(b, loadRef(`${pre}, Knowledge`))
      }
      pushSegments(b, loadRef(`${pre}, Repentance`))
      pushSegments(b, loadRef(`${pre}, Forgiveness`))
      pushSegments(b, loadRef(`${pre}, Redemption`).slice(0, 1))

      const heal = loadRef(`${pre}, Healing`)
      pushText(b, heal[0])
      const sickClean = cleanText(heal[2])
      pushText(b, sickClean, { cond: 'sick_prayer', highlight: true, label: 'תפילה על החולה', alreadyClean: true })
      const sb = []
      pushText(sb, sickClean, { alreadyClean: true })
      extras.push({ id: 'sick_prayer', title: 'תפילה על החולה (רפאנו)', cond: '!sick_prayer', blocks: sb })
      pushText(b, heal[3])

      const prosp = loadRef(`${pre}, Prosperity`)
      const prospPrefix = cleanText(prosp[0]).replace(new RegExp('\\s*' + hebRe('ותן').source + '$'), '').trim()
      pushText(b, prospPrefix, { inlineBreak: true, alreadyClean: true })
      pushText(b, 'וְתֵן ' + cleanText(prosp[2]), { cond: 'ten_beracha', inlineBreak: true, alreadyClean: true })
      pushText(b, 'וְתֵן ' + cleanText(prosp[4]), { cond: 'tal_umatar', highlight: true, inlineBreak: true, alreadyClean: true })
      pushText(b, prosp[5])

      pushSegments(b, loadRef(`${pre}, Gathering the Exiles`))
      const jus = loadRef(`${pre}, Justice`)
      pushText(b, jus[0])
      pushText(b, jus[1], { cond: '!aseret_yemei_teshuva' })
      pushText(b, 'בָּרוּךְ אַתָּה יְהֹוָה הַמֶּלֶךְ הַמִּשְׁפָּט:', {
        cond: 'aseret_yemei_teshuva',
        highlight: true,
        label: 'עשי״ת',
        alreadyClean: true
      })
      pushSegments(b, loadRef(`${pre}, Against Enemies`))
      pushSegments(b, loadRef(`${pre}, The Righteous`))
      if (mode === 'mincha') {
        const jer = cleanText(loadRef(`${pre}, Rebuilding Jerusalem`)[0])
        const chatimaRe = new RegExp('(' + hebRe('ברוך אתה יהוה בונה ירושלים').source + ':?)')
        const mJer = jer.match(chatimaRe)
        if (mJer) {
          pushText(b, jer.slice(0, mJer.index).trim(), { alreadyClean: true })
          pushText(
            b,
            'נַחֵם יְהֹוָה אֱלֹהֵינוּ אֶת אֲבֵלֵי צִיּוֹן וְאֶת אֲבֵלֵי יְרוּשָׁלַיִם, וְאֶת הָעִיר הָאֲבֵלָה וְהַחֲרֵבָה וְהַבְּזוּיָה וְהַשּׁוֹמֵמָה, הָאֲבֵלָה מִבְּלִי בָנֶיהָ, וְהַחֲרֵבָה מִמְּעוֹנוֹתֶיהָ, וְהַבְּזוּיָה מִכְּבוֹדָהּ, וְהַשּׁוֹמֵמָה מֵאֵין יוֹשֵׁב. וְהִיא יוֹשֶׁבֶת וְרֹאשָׁהּ חָפוּי כְּאִשָּׁה עֲקָרָה שֶׁלֹּא יָלָדָה. וַיְבַלְּעוּהָ לִגְיוֹנוֹת וַיִּירָשׁוּהָ עוֹבְדֵי פְסִילִים וַיָּטִילוּ אֶת עַמְּךָ יִשְׂרָאֵל לֶחָרֶב וַיַּהַרְגוּ בְזָדוֹן חֲסִידֵי עֶלְיוֹן. עַל כֵּן צִיּוֹן בְּמַר תִּבְכֶּה וִירוּשָׁלַיִם תִּתֵּן קוֹלָהּ. לִבִּי לִבִּי עַל חַלְלֵיהֶם, מֵעַי מֵעַי עַל חַלְלֵיהֶם. כִּי אַתָּה יְהֹוָה בָּאֵשׁ הִצַּתָּהּ וּבָאֵשׁ אַתָּה עָתִיד לִבְנוֹתָהּ, כָּאָמוּר: וַאֲנִי אֶהְיֶה לָּהּ נְאֻם יְהֹוָה חוֹמַת אֵשׁ סָבִיב וּלְכָבוֹד אֶהְיֶה בְתוֹכָהּ: בָּרוּךְ אַתָּה יְהֹוָה, מְנַחֵם צִיּוֹן וּבוֹנֵה יְרוּשָׁלָיִם:',
            { cond: 'tisha_bav', highlight: true, label: 'נחם (תשעה באב)', alreadyClean: true }
          )
          pushText(b, mJer[1], { cond: '!tisha_bav', alreadyClean: true })
        } else {
          pushText(b, jer, { alreadyClean: true })
        }
      } else {
        pushSegments(b, loadRef(`${pre}, Rebuilding Jerusalem`))
      }
      pushSegments(b, loadRef(`${pre}, Kingdom of David`))

      const respClean = cleanText(loadRef(`${pre}, Response to Prayer`)[0])
      if (mode === 'mincha') {
        const idxKi = respClean.search(hebRe('כי אתה שומע'))
        if (idxKi > 0) {
          pushText(b, respClean.slice(0, idxKi).trim(), { alreadyClean: true })
          pushText(
            b,
            'עֲנֵנוּ יְהֹוָה עֲנֵנוּ בְּיוֹם צוֹם תַּעֲנִיתֵנוּ, כִּי בְצָרָה גְדוֹלָה אֲנַחְנוּ. אַל תֵּפֶן אֶל רִשְׁעֵנוּ וְאַל תַּסְתֵּר פָּנֶיךָ מִמֶּנּוּ, וְאַל תִּתְעַלַּם מִתְּחִנָּתֵנוּ. הֱיֵה נָא קָרוֹב לְשַׁוְעָתֵנוּ, יְהִי נָא חַסְדְּךָ לְנַחֲמֵנוּ, טֶרֶם נִקְרָא אֵלֶיךָ עֲנֵנוּ, כַּדָּבָר שֶׁנֶּאֱמַר: וְהָיָה טֶרֶם יִקְרָאוּ וַאֲנִי אֶעֱנֶה, עוֹד הֵם מְדַבְּרִים וַאֲנִי אֶשְׁמָע. כִּי אַתָּה יְהֹוָה הָעוֹנֶה בְּעֵת צָרָה, פּוֹדֶה וּמַצִּיל בְּכָל עֵת צָרָה וְצוּקָה:',
            { cond: 'fast_day', highlight: true, label: 'עננו ליחיד (תענית)', alreadyClean: true }
          )
          pushText(b, respClean.slice(idxKi).trim(), { alreadyClean: true })
        } else {
          pushText(b, respClean, { alreadyClean: true })
        }
      } else {
        pushText(b, respClean, { alreadyClean: true })
      }
      secs.push({ id: 'middle_berachot', title: 'ברכות אמצעיות', blocks: b })
    }

    // 3. Avodah (Retzeh + Ya'aleh VeYavo), Hodayah (Modim + Al HaNissim), Shalom & Elohai Netzor
    {
      const b = []
      const ts = loadRef(`${pre}, Temple Service`)
      pushText(b, ts[0])
      pushText(
        b,
        'אֱלֹהֵינוּ וֵאלֹהֵי אֲבוֹתֵינוּ יַעֲלֶה וְיָבֹא וְיַגִּיעַ וְיֵרָאֶה וְיֵרָצֶה וְיִשָּׁמַע וְיִפָּקֵד וְיִזָּכֵר זִכְרוֹנֵנוּ וּפִקְדוֹנֵנוּ, וְזִכְרוֹן אֲבוֹתֵינוּ, וְזִכְרוֹן מָשִׁיחַ בֶּן דָּוִד עַבְדֶּךָ, וְזִכְרוֹן יְרוּשָׁלַיִם עִיר קָדְשֶׁךָ, וְזִכְרוֹן כָּל עַמְּךָ בֵּית יִשְׂרָאֵל לְפָנֶיךָ, לִפְלֵיטָה לְטוֹבָה לְחֵן וּלְחֶסֶד וּלְרַחֲמִים, לְחַיִּים וּלְשָׁלוֹם בְּיוֹם {DAY_PHRASE}. זָכְרֵנוּ יְהֹוָה אֱלֹהֵינוּ בּוֹ לְטוֹבָה, וּפָקְדֵנוּ בּוֹ לִבְרָכָה, וְהוֹשִׁיעֵנוּ בּוֹ לְחַיִּים. וּבִדְבַר יְשׁוּעָה וְרַחֲמִים חוּס וְחָנֵּנוּ, וְרַחֵם עָלֵינוּ וְהוֹשִׁיעֵנוּ, כִּי אֵלֶיךָ עֵינֵינוּ, כִּי אֵל מֶלֶךְ חַנּוּן וְרַחוּם אָתָּה:',
        { cond: 'yaale_veyavo', highlight: true, label: 'יעלה ויבוא', alreadyClean: true }
      )
      pushText(b, ts[4])

      const th = loadRef(`${pre}, Thanksgiving`)
      pushText(b, th[1])
      if (mode !== 'maariv') {
        const mb = []
        pushText(mb, th[3], { type: 'text', cond: 'minyan', stripAllSmall: false })
        extras.push({ id: 'modim_derabbanan', title: 'מודים דרבנן', cond: 'minyan', blocks: mb })
      }
      pushText(b, th[5], { cond: 'chanukah|purim', highlight: true, label: 'על הניסים' })
      pushText(b, th[6].replace(/^<small>[^<]*<\/small>\s*/, ''), {
        cond: 'chanukah',
        highlight: true,
        label: 'לחנוכה'
      })
      pushText(
        b,
        cleanText(th[7].replace(/^<small>[^<]*<\/small>\s*/, ''))
          .replace(/\s*\([^)]*וְעָשִׂיתָ[^)]*\)/g, '')
          .trim(),
        {
          cond: 'purim',
          highlight: true,
          label: 'לפורים',
          alreadyClean: true
        }
      )
      pushText(b, th[8])
      pushText(b, cleanText(th[9]).replace(/^בעשי[״"]ת:\s*/, ''), {
        cond: 'aseret_yemei_teshuva',
        highlight: true,
        label: 'עשי״ת',
        alreadyClean: true
      })
      pushText(b, th[11])

      if (mode === 'shacharit') {
        const bk = loadRef(`${pre}, Birkat Kohanim`)
        const bkb = []
        for (const raw of bk) {
          const pl = stripNiqqudPlain(cleanText(raw))
          if (/^שליח ציבור:?$/.test(pl)) pushNote(bkb, cleanText(raw), { cond: 'minyan' })
          else if (/^הטעם שתקנו/.test(pl)) continue
          else pushText(bkb, raw, { cond: 'minyan' })
        }
        extras.push({ id: 'birkat_kohanim', title: 'ברכת כהנים (חזרת הש״ץ)', cond: 'minyan', blocks: bkb })
      } else if (mode === 'mincha') {
        const bkM = loadRef('Siddur Ashkenaz, Weekday, Minchah, Amida, Birkat Kohanim')
        const bkb = []
        for (const raw of bkM.slice(1)) {
          const pl = stripNiqqudPlain(cleanText(raw))
          if (/^שליח ציבור:?$/.test(pl)) pushNote(bkb, cleanText(raw), { cond: 'minyan&fast_day' })
          else pushText(bkb, raw, { cond: 'minyan&fast_day' })
        }
        extras.push({ id: 'birkat_kohanim', title: 'ברכת כהנים (תענית)', cond: 'minyan&fast_day', blocks: bkb })
      }

      if (mode === 'mincha') {
        const pcM = loadRef('Siddur Ashkenaz, Weekday, Minchah, Amida, Peace')
        pushText(b, pcM[0], { cond: '!fast_day' })
        pushText(b, cleanText(pcM[1]).replace(/^לתענית ציבור:\s*/, ''), {
          cond: 'fast_day',
          highlight: true,
          label: 'שים שלום (תענית)',
          alreadyClean: true
        })
        pushText(b, cleanText(pcM[2]).replace(/^בעשי[״"]ת:\s*/, ''), {
          cond: 'aseret_yemei_teshuva',
          highlight: true,
          label: 'עשי״ת',
          alreadyClean: true
        })
        pushText(b, pcM[4])
      } else {
        const peaceRef = mode === 'maariv' ? 'Siddur Ashkenaz, Weekday, Maariv, Amidah, Peace' : `${pre}, Peace`
        const pc = loadRef(peaceRef)
        pushText(b, pc[0])
        pushText(
          b,
          cleanText(pc[1])
            .replace(/^בעשי[״"]ת:\s*/, '')
            .replace(new RegExp('\\s*\\([^)]*' + hebRe('עשה השלום').source + '[^)]*\\)\\s*$'), '')
            .trim(),
          {
            cond: 'aseret_yemei_teshuva',
            highlight: true,
            label: 'עשי״ת',
            alreadyClean: true
          }
        )
        pushText(b, pc[3])
      }

      const conc = loadRef(`${pre}, Concluding Passage`)
      pushText(b, conc[0])
      pushText(b, conc[1])
      pushAytSplit(b, conc[2], { nusach: n })
      pushText(b, conc[3])
      secs.push({ id: 'avodah_hodayah', title: 'רצה, מודים ושלום', blocks: b })
    }
    return { sections: secs, extras }
  }

  // --- shacharit_4: שחרית ד׳ • עמידה ---
  {
    const am = buildAshkenazAmidahSections('shacharit')
    prayers.shacharit_4 = makePrayer(
      'shacharit_4',
      n,
      'שחרית ד׳ • עמידה',
      'shacharit',
      am.sections,
      'shacharit_5',
      'תחנון וסיום',
      am.extras
    )
  }

  // --- shacharit_5: שחרית ה׳ • תחנון וסיום ---
  {
    const s5 = []
    {
      const b = []
      const fixAshkTach = (raw) =>
        cleanText(raw)
          .replace(/אֵלֹהֵינוּ/g, 'אֱלֹהֵינוּ')
          .replace(/תְּלוּיֹת/g, 'תְלוּיוֹת')
          .replace(/הוֹשִׁעֵנוּ/g, 'הוֹשִׁיעֵנוּ')
          .replace(/סְלִחוֹת/g, 'סְלִיחוֹת')
          .replace(/מִמֶּנוּ/g, 'מִמֶּנּוּ')
          .replace(/שֹׁמֵעַ/g, 'שׁוֹמֵעַ')
          .replace(/וַאֲל(?=\s)/g, 'וְאַל')
          .replace(/וְאֹמְרִים/g, 'וְאוֹמְרִים')
      const pushTachArr = (arr, opts) => {
        for (const raw of arr) {
          pushSegments(b, [fixAshkTach(raw)], { ...opts, alreadyClean: true })
        }
      }
      pushTachArr(
        loadRef('Siddur Ashkenaz, Weekday, Shacharit, Post Amidah, Tachanun, For Monday and Thursday').slice(1),
        { cond: 'tachanun_long', highlight: true, label: 'והוא רחום (שני וחמישי)' }
      )
      pushTachArr(loadRef('Siddur Ashkenaz, Weekday, Shacharit, Post Amidah, Tachanun, Nefilat Apayim'), {
        cond: 'tachanun'
      })
      pushTachArr(loadRef('Siddur Ashkenaz, Weekday, Shacharit, Post Amidah, Tachanun, God of Israel'), {
        cond: 'tachanun_long',
        highlight: true,
        label: 'ה׳ אלהי ישראל (ב׳ וה׳)'
      })
      pushTachArr(loadRef('Siddur Ashkenaz, Weekday, Shacharit, Post Amidah, Tachanun, Shomer Yisrael'), {
        cond: 'tachanun'
      })
      pushKaddish(b, n, 'half', 'tachanun&!avinu_malkeinu')
      s5.push({ id: 'tachanun', title: 'תחנון', cond: 'tachanun', blocks: b })
    }
    pushAvinuMalkeinu(s5, n, false)
    pushTorahReading(s5, n)
    {
      const b = []
      pushKaddish(b, n, 'half', 'no_tachanun&!torah_reading&!hallel_any')
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Concluding Prayers, Ashrei'))
      pushSegments(
        b,
        loadRef('Siddur Ashkenaz, Weekday, Shacharit, Concluding Prayers, Lamenatze\'ach'),
        { cond: 'lamenatzeach' }
      )
      const uva = loadRef('Siddur Ashkenaz, Weekday, Shacharit, Concluding Prayers, Uva Letzion').slice(1)
      const u1Clean = cleanText(uva[0])
      const vIdx = u1Clean.search(hebRe('ואני זאת בריתי'))
      if (vIdx > 0) {
        pushText(b, u1Clean.slice(0, vIdx).trim(), { alreadyClean: true })
        pushText(b, u1Clean.slice(vIdx).trim(), { cond: '!tisha_bav', alreadyClean: true })
      } else {
        pushText(b, u1Clean, { alreadyClean: true })
      }
      pushSegments(b, uva.slice(1))
      pushKaddish(b, n, 'half', 'has_musaf')
      pushKaddish(b, n, 'shalem', '!has_musaf&!hallel_any')
      s5.push({ id: 'ashrei_uva', title: 'אשרי ובא לציון', blocks: b })
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Concluding Prayers, Alenu'))
      pushKaddish(b, n, 'yatom')
      s5.push({ id: 'aleinu', title: 'עלינו לשבח', blocks: b })
    }
    {
      const song = loadRef('Siddur Ashkenaz, Weekday, Shacharit, Concluding Prayers, Song of the Day')
      const dayConfigs = [
        { dow: 'dow_0', title: 'שיר של יום • ראשון', start: 2, end: 4 },
        { dow: 'dow_1', title: 'שיר של יום • שני', start: 5, end: 7 },
        { dow: 'dow_2', title: 'שיר של יום • שלישי', start: 8, end: 10 },
        { dow: 'dow_3', title: 'שיר של יום • רביעי', start: 11, end: 13 },
        { dow: 'dow_4', title: 'שיר של יום • חמישי', start: 14, end: 16 },
        { dow: 'dow_5', title: 'שיר של יום • שישי', start: 17, end: 19 }
      ]
      for (const dc of dayConfigs) {
        const b = []
        pushSegments(b, song.slice(dc.start, dc.end))
        pushKaddish(b, n, 'yatom')
        s5.push({ id: `shir_${dc.dow}`, title: dc.title, cond: dc.dow, blocks: b })
      }
      {
        const b = []
        const ps92 = loadRef('Psalms 92')
        pushText(b, 'הַיּוֹם יוֹם שַׁבָּת קֹדֶשׁ שֶׁבּוֹ הַלְוִיִּם הָיוּ אוֹמְרִים בַּמִּקְדָּשׁ:', { alreadyClean: true })
        pushText(b, ps92.map((v) => cleanText(v)).join(' '), { alreadyClean: true })
        pushKaddish(b, n, 'yatom')
        s5.push({ id: 'shir_dow_6', title: 'שיר של יום • שבת', cond: 'dow_6', blocks: b })
      }
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Concluding Prayers, Barchi Nafshi').slice(1))
      pushKaddish(b, n, 'yatom', 'rosh_chodesh')
      s5.push({ id: 'barchi_nafshi', title: 'ברכי נפשי (ר״ח)', cond: 'rosh_chodesh', blocks: b })
    }
    {
      const b = []
      const ld = loadRef('Siddur Ashkenaz, Weekday, Shacharit, Concluding Prayers, LeDavid')
      for (const raw of ld) {
        const pl = stripNiqqudPlain(cleanText(raw))
        if (/מנהג טוב|יתגדל|בעלמא|יהא שמ|יהא שלמא|יתברך|לעלא|לעילא|עושה שלום|עשה שלום/.test(pl)) continue
        pushText(b, raw)
      }
      pushKaddish(b, n, 'yatom')
      s5.push({ id: 'ledavid', title: 'לדוד ה׳ אורי', cond: 'ledavid_elul', blocks: b })
    }
    pushEinKeloheinuKetoret(s5, n)
    pushAdonOlam(s5)
    prayers.shacharit_5 = makePrayer('shacharit_5', n, 'שחרית ה׳ • תחנון וסיום', 'shacharit', s5)
  }

  // --- mincha ---
  {
    const sm = []
    {
      const b = []
      const ma = loadRef('Siddur Ashkenaz, Weekday, Minchah, Ashrei')
      pushText(b, ma[0])
      pushKaddish(b, n, 'half')
      sm.push({ id: 'ashrei', title: 'אשרי', blocks: b })
    }
    const am = buildAshkenazAmidahSections('mincha')
    sm.push(...am.sections)
    {
      const b = []
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Minchah, Post Amidah, Tachanun, Nefilat Appayim'))
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Minchah, Post Amidah, Tachanun, Shomer Yisrael'))
      sm.push({ id: 'tachanun', title: 'תחנון', cond: 'tachanun', blocks: b })
    }
    pushAvinuMalkeinu(sm, n, true)
    {
      const b = []
      pushKaddish(b, n, 'shalem')
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Minchah, Concluding Prayers, Alenu'))
      pushKaddish(b, n, 'yatom')
      sm.push({ id: 'aleinu', title: 'עלינו לשבח', blocks: b })
    }
    prayers.mincha = makePrayer('mincha', n, 'תפילת מנחה', 'mincha', sm, null, null, am.extras)
  }

  // --- arvit ---
  {
    const sa = []
    {
      const b = []
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Maariv, Vehu Rachum'))
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Maariv, Barchu'), { cond: 'minyan' })
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Maariv, Blessings of the Shema, First Blessing before Shema'))
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Maariv, Blessings of the Shema, Second Blessing before Shema'))
      sa.push({ id: 'barchot_shema', title: 'ברכו וברכות ק״ש', blocks: b })
    }
    {
      const b = []
      const ashMaSh = loadRef('Siddur Ashkenaz, Weekday, Maariv, Blessings of the Shema, Shema')
      pushText(b, ashMaSh[1], { cond: '!minyan' })
      pushSegments(b, ashMaSh.slice(2, 10))
      pushNote(b, 'חזן: יְהֹוָה אֱלֹהֵיכֶם אֱמֶת.', { cond: 'minyan' })
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Maariv, Blessings of the Shema, First Blessing after Shema'))
      // Eretz Yisrael custom: Hashkiveinu directly without Baruch Hashem L'Olam / Yir'u Eineinu
      const hsh = loadRef('Siddur Ashkenaz, Weekday, Maariv, Blessings of the Shema, Second Blessing after Shema')
      pushText(b, hsh[1])
      pushKaddish(b, n, 'half')
      sa.push({ id: 'shema_hashkiveinu', title: 'שמע והשכיבנו', blocks: b })
    }
    const am = buildAshkenazAmidahSections('maariv')
    sa.push(...am.sections)
    {
      const b = []
      pushKaddish(b, n, 'half')
      const ksA = loadRef('Siddur Ashkenaz, Weekday, Maariv, Keri\'at Shema al Hamita')
      pushText(b, ksA[9]) // ויהי נעם
      pushText(b, ksA[10]) // יושב בסתר (תהלים צא)
      const uvaA = loadRef('Siddur Ashkenaz, Weekday, Shacharit, Concluding Prayers, Uva Letzion')
      pushSegments(b, uvaA.slice(2)) // ואתה קדוש .. יגדיל תורה ויאדיר
      pushKaddish(b, n, 'shalem')
      sa.push({ id: 'vata_kadosh', title: 'ויהי נועם ואתה קדוש (מוצ״ש)', cond: 'motzaei_shabbat', blocks: b })
    }
    {
      const b = []
      pushKaddish(b, n, 'shalem', '!motzaei_shabbat')
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Maariv, Alenu'))
      pushKaddish(b, n, 'yatom')
      sa.push({ id: 'aleinu', title: 'עלינו לשבח', blocks: b })
    }
    {
      const b = []
      const ld = loadRef('Siddur Ashkenaz, Weekday, Maariv, LeDavid')
      for (const raw of ld) {
        const pl = stripNiqqudPlain(cleanText(raw))
        if (/מנהג טוב|יתגדל|בעלמא|יהא שמ|יהא שלמא|יתברך|לעלא|לעילא|עושה שלום|עשה שלום/.test(pl)) continue
        pushText(b, raw)
      }
      pushKaddish(b, n, 'yatom')
      sa.push({ id: 'ledavid', title: 'לדוד ה׳ אורי', cond: 'ledavid_elul', blocks: b })
    }
    {
      const b = []
      const om = loadRef('Siddur Ashkenaz, Weekday, Maariv, Sefirat HaOmer')
      pushSegments(b, om.slice(1, 5))
      pushText(b, '{OMER_COUNT}', { highlight: true, label: 'הספירה להיום', alreadyClean: true })
      pushText(b, om[54])
      for (const raw of om.slice(55)) {
        pushSegments(b, [cleanText(raw).replace(/בִּסְפִירַת הַיּוֹם|בספירת היום/g, 'בִּסְפִירַת הַיּוֹם')], { alreadyClean: true })
      }
      sa.push({ id: 'sefirat_haomer', title: 'ספירת העומר', cond: 'sefirat_haomer', blocks: b })
    }
    prayers.arvit = makePrayer('arvit', n, 'תפילת ערבית', 'arvit', sa, null, null, am.extras)
  }

  // --- hallel ---
  {
    const sh = []
    {
      const b = []
      pushText(b, 'בָּרוּךְ אַתָּה יְהֹוָה אֱלֹהֵינוּ מֶלֶךְ הָעוֹלָם, אֲשֶׁר קִדְּשָׁנוּ בְּמִצְוֹתָיו וְצִוָּנוּ לִגְמֹר אֶת הַהַלֵּל:', {
        cond: 'hallel_full',
        highlight: true,
        label: 'ברכת ההלל (הלל שלם)',
        alreadyClean: true
      })
      const sefHallel = loadRef('Siddur Sefard, Rosh Chodesh, Hallel')
      pushText(b, cleanText(sefHallel[2]), {
        cond: '!hallel_full',
        highlight: true,
        label: 'ברכת ההלל (חצי הלל)',
        alreadyClean: true
      })
      sh.push({ id: 'beracha', title: 'ברכת ההלל', blocks: b })
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Ashkenaz, Festivals, Rosh Chodesh, Hallel, Psalm 113'))
      pushSegments(b, loadRef('Siddur Ashkenaz, Festivals, Rosh Chodesh, Hallel, Psalm 114'))
      sh.push({ id: 'p113_114', title: 'תהילים קי״ג–קי״ד', blocks: b })
    }
    {
      const b = []
      const p115 = loadRef('Siddur Ashkenaz, Festivals, Rosh Chodesh, Hallel, Psalm 115')
      pushText(b, p115[0].replace(/^<small>[^<]*<\/small>\s*(?:<br\s*\/?>)?\s*/i, ''), {
        cond: 'hallel_full',
        highlight: true,
        label: 'נאמר בהלל שלם בלבד'
      })
      pushText(b, p115[1])
      const p116 = loadRef('Siddur Ashkenaz, Festivals, Rosh Chodesh, Hallel, Psalm 116')
      pushText(b, p116[0].replace(/^<small>[^<]*<\/small>\s*(?:<br\s*\/?>)?\s*/i, ''), {
        cond: 'hallel_full',
        highlight: true,
        label: 'נאמר בהלל שלם בלבד'
      })
      pushText(b, p116[1])
      sh.push({ id: 'p115_116', title: 'תהילים קט״ו–קט״ז', blocks: b })
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Ashkenaz, Festivals, Rosh Chodesh, Hallel, Psalm 117'))
      pushSegments(b, loadRef('Siddur Ashkenaz, Festivals, Rosh Chodesh, Hallel, Psalm 118'))
      pushSegments(b, loadRef('Siddur Ashkenaz, Festivals, Rosh Chodesh, Hallel, Berakhah after the Hallel'))
      pushKaddish(b, n, 'shalem')
      sh.push({ id: 'p117_118', title: 'תהילים קי״ז–קי״ח ויהללוך', blocks: b })
    }
    prayers.hallel = makePrayer('hallel', n, 'סדר הלל', 'festive', sh)
  }

  // --- musaf_rc ---
  {
    const mr = []
    const musafExtras = []
    const wPre = 'Siddur Ashkenaz, Weekday, Shacharit, Amidah'
    const sefMusaf = loadRef('Siddur Sefard, Musaf')
    const sefRc = loadRef('Siddur Sefard, Rosh Chodesh, Mussaf')
    {
      const b = []
      pushKaddish(b, n, 'half', 'standalone_musaf')
      const pat = loadRef(`${wPre}, Patriarchs`)
      pushText(b, pat[1])
      pushText(b, pat[2])
      pushText(b, pat[5])

      const gev = loadRef(`${wPre}, Divine Might`)
      pushText(b, gev[0])
      pushNote(b, '(יש נוהגים בא״י: מוֹרִיד הַטָּל)', { cond: 'morid_hatal' })
      pushText(b, gev[4], { cond: 'mashiv_haruach', highlight: true, label: 'חורף' })
      pushText(b, gev[6])
      pushText(b, gev[9])

      const kb = []
      pushNote(kb, 'קהל וחזן:', { cond: 'minyan' })
      pushText(
        kb,
        'נַעֲרִיצְךָ וְנַקְדִּישְׁךָ כְּסוֹד שִׂיחַ שַׂרְפֵי קֹדֶשׁ, הַמַּקְדִּישִׁים שִׁמְךָ בַּקֹּדֶשׁ, כַּכָּתוּב עַל יַד נְבִיאֶךָ, וְקָרָא זֶה אֶל זֶה וְאָמַר:',
        { cond: 'minyan', alreadyClean: true }
      )
      for (let i = 12; i <= 16; i++) {
        let seg = cleanText(sefMusaf[i])
          .replace(/מִמְּקוֹמוֹ הוּא יִפֶן בְּרַחֲמָיו לְעַמּוֹ\./g, 'מִמְּקוֹמוֹ הוּא יִפֶן בְּרַחֲמָיו')
          .replace(/וְהוּא יוֹשִׁיבֵנוּ/g, 'וְהוּא יַשְׁמִיעֵנוּ')
          .replace(/שֵׁנִית/g, 'שֵׁנִית')
        // Split inline speaker tags (קו"ח: / חזן:) into clean note labels + text blocks
        const parts = seg.split(/(?=(?:קו"ח|חזן|קהל וחזן|שליח ציבור):)/)
        for (const p of parts) {
          const mTag = p.match(/^((?:קו"ח|חזן|קהל וחזן|שליח ציבור):)\s*([\s\S]*)$/)
          if (mTag) {
            pushNote(kb, mTag[1], { cond: 'minyan' })
            if (mTag[2].trim()) pushText(kb, mTag[2].trim(), { cond: 'minyan', alreadyClean: true })
          } else if (p.trim()) {
            pushText(kb, p.trim(), { cond: 'minyan', alreadyClean: true })
          }
        }
      }
      musafExtras.push({ id: 'kedusha', title: 'קדושה (מוסף)', cond: 'minyan', blocks: kb })

      const hol = loadRef(`${wPre}, Holiness of God`)
      pushText(b, hol[0])
      pushText(b, hol[1])
      mr.push({ id: 'avot_kedusha', title: 'אבות, גבורות וקדושה', blocks: b })
    }
    {
      const b = []
      for (let i = 12; i <= 15; i++) {
        const raw = String(sefRc[i] || '')
        if (i === 15) {
          const mLeap = raw.match(/<small>\s*בשנת העיבור עד חדש ניסן:?\s*<\/small>\s*(<b>[^<]*<\/b>\)?)/i)
          if (mLeap) {
            const before = cleanText(raw.slice(0, mLeap.index))
            const ins = cleanText(mLeap[1]).replace(/\)/g, '')
            const after = cleanText(raw.slice(mLeap.index + mLeap[0].length))
            pushText(b, before, { alreadyClean: true })
            pushText(b, ins, { cond: 'leap_before_nisan', highlight: true, label: 'שנה מעוברת', alreadyClean: true })
            pushText(b, after, { alreadyClean: true })
          } else {
            pushText(b, raw)
          }
        } else {
          pushText(b, cleanText(raw).replace(/כַּמְדֻבָּר/g, 'כִּמְדֻבָּר'), { alreadyClean: true })
        }
      }
      mr.push({ id: 'roshei_chadashim', title: 'ראשי חדשים', blocks: b })
    }
    {
      const b = []
      const ts = loadRef(`${wPre}, Temple Service`)
      pushText(b, ts[0])
      pushText(b, ts[4])

      const th = loadRef(`${wPre}, Thanksgiving`)
      pushText(b, th[1])
      const mb = []
      pushText(mb, th[3], { cond: 'minyan' })
      musafExtras.push({ id: 'modim_derabbanan', title: 'מודים דרבנן', cond: 'minyan', blocks: mb })

      pushText(b, th[5], { cond: 'chanukah', highlight: true, label: 'על הניסים (חנוכה)' })
      pushText(b, th[6].replace(/^<small>[^<]*<\/small>\s*/, ''), { cond: 'chanukah', highlight: true, label: 'לחנוכה' })
      pushText(b, th[8])
      pushText(b, th[11])

      const bkMusaf = loadRef(`${wPre}, Birkat Kohanim`)
      const bkb = []
      for (const raw of bkMusaf) {
        const pl = stripNiqqudPlain(cleanText(raw))
        if (/^שליח ציבור:?$/.test(pl)) pushNote(bkb, cleanText(raw), { cond: 'minyan' })
        else if (/^הטעם שתקנו/.test(pl)) continue
        else pushText(bkb, raw, { cond: 'minyan' })
      }
      musafExtras.push({ id: 'birkat_kohanim', title: 'ברכת כהנים (חזרת הש״ץ)', cond: 'minyan', blocks: bkb })

      const pc = loadRef(`${wPre}, Peace`)
      pushText(b, pc[0])
      pushText(b, pc[3])

      const conc = loadRef(`${wPre}, Concluding Passage`)
      pushText(b, conc[0])
      pushText(b, conc[1])
      const c2 = splitAytInline(conc[2], n)
      pushText(b, c2 && c2.normal ? c2.normal : conc[2], { alreadyClean: Boolean(c2 && c2.normal) })
      pushText(b, conc[3])
      pushKaddish(b, n, 'shalem')
      mr.push({ id: 'avodah_shalom', title: 'רצה, מודים ושלום', blocks: b })
    }
    prayers.musaf_rc = makePrayer('musaf_rc', n, 'מוסף לראש חודש', 'festive', mr, null, null, musafExtras)
  }

  // --- birkat_hamazon (Section 0 MUST be Zimun, Section 1 MUST be HaZan) ---
  {
    const bm = loadRef('Siddur Ashkenaz, Berachot, Birkat HaMazon')
    const sb = []
    {
      const b = []
      pushNote(b, 'שיר שלפני ברכת המזון:')
      pushText(b, bm[1], { cond: 'tachanun' })
      pushText(b, bm[3], { cond: 'no_tachanun' })
      pushNote(b, 'שלושה שאכלו כאחד חייבים בזימון:')
      pushNote(b, 'המזמן: רַבּוֹתַי נְבָרֵךְ.')
      pushNote(b, 'המסובים: יְהִי שֵׁם יְהֹוָה מְבֹרָךְ מֵעַתָּה וְעַד עוֹלָם.')
      pushNote(b, 'המזמן חוזר: יְהִי שֵׁם יְהֹוָה מְבֹרָךְ מֵעַתָּה וְעַד עוֹלָם.')
      pushText(b, bm[12])
      pushText(b, bm[14])
      pushNote(b, 'המזמן חוזר: בָּרוּךְ (בעשרה: אֱלֹהֵינוּ) שֶׁאָכַלְנוּ מִשֶּׁלּוֹ וּבְטוּבוֹ חָיִינוּ.')
      sb.push({ id: 'zimun', title: 'זימון', blocks: b })
    }
    {
      const b = []
      pushText(b, bm[21])
      sb.push({ id: 'hazan', title: 'הזן את הכל', blocks: b })
    }
    {
      const b = []
      pushText(b, bm[23])
      pushText(b, bm[25], { cond: 'chanukah|purim', highlight: true, label: 'על הניסים' })
      pushText(b, bm[27], { cond: 'chanukah', highlight: true, label: 'לחנוכה' })
      pushText(b, bm[29], { cond: 'purim', highlight: true, label: 'לפורים' })
      pushText(b, bm[30])
      sb.push({ id: 'nodeh', title: 'נודה לך (ברכת הארץ)', blocks: b })
    }
    {
      const b = []
      pushText(b, bm[32])
      pushText(b, bm[34], { cond: 'shabbat', highlight: true, label: 'לשבת' })
      pushText(
        b,
        'אֱלֹהֵינוּ וֵאלֹהֵי אֲבוֹתֵינוּ יַעֲלֶה וְיָבֹא וְיַגִּיעַ וְיֵרָאֶה וְיֵרָצֶה וְיִשָּׁמַע וְיִפָּקֵד וְיִזָּכֵר זִכְרוֹנֵנוּ וּפִקְדוֹנֵנוּ, וְזִכְרוֹן אֲבוֹתֵינוּ, וְזִכְרוֹן מָשִׁיחַ בֶּן דָּוִד עַבְדֶּךָ, וְזִכְרוֹן יְרוּשָׁלַיִם עִיר קָדְשֶׁךָ, וְזִכְרוֹן כָּל עַמְּךָ בֵּית יִשְׂרָאֵל לְפָנֶיךָ, לִפְלֵיטָה לְטוֹבָה לְחֵן וּלְחֶסֶד וּלְרַחֲמִים, לְחַיִּים וּלְשָׁלוֹם בְּיוֹם {DAY_PHRASE}. זָכְרֵנוּ יְהֹוָה אֱלֹהֵינוּ בּוֹ לְטוֹבָה, וּפָקְדֵנוּ בּוֹ לִבְרָכָה, וְהוֹשִׁיעֵנוּ בּוֹ לְחַיִּים. וּבִדְבַר יְשׁוּעָה וְרַחֲמִים חוּס וְחָנֵּנוּ, וְרַחֵם עָלֵינוּ וְהוֹשִׁיעֵנוּ, כִּי אֵלֶיךָ עֵינֵינוּ, כִּי אֵל מֶלֶךְ חַנּוּן וְרַחוּם אָתָּה:',
        { cond: 'yaale_veyavo', highlight: true, label: 'יעלה ויבוא', alreadyClean: true }
      )
      pushText(b, bm[46])
      sb.push({ id: 'boneh', title: 'בונה ירושלים', blocks: b })
    }
    {
      const b = []
      pushText(b, bm[48])
      sb.push({ id: 'hatov', title: 'הטוב והמטיב', blocks: b })
    }
    {
      const b = []
      for (let i = 49; i < 56; i++) {
        const cleaned = cleanText(bm[i]).replace(/וְאַחַר כָּךְ|וְאַחַר־כֵּן/g, 'וְאַחַר כֵּן')
        if (cleaned) pushSegments(b, [cleaned], { alreadyClean: true })
      }
      pushText(b, `${cleanText(bm[57])} ${cleanText(bm[59])}`, { alreadyClean: true })
      pushText(b, bm[60])
      pushNote(b, 'אורח מברך את בעל הבית: יְהִי רָצוֹן שֶׁלֹּא יֵבוֹשׁ וְלֹא יִכָּלֵם בַּעַל הַבַּיִת הַזֶּה.')
      pushText(b, bm[62])
      pushText(b, bm[63])
      pushText(b, bm[65], { cond: 'shabbat', highlight: true, label: 'לשבת' })
      pushText(b, bm[67], { cond: 'rosh_chodesh', highlight: true, label: 'לראש חודש' })
      pushText(b, bm[69], { cond: 'yom_tov|rosh_hashanah', highlight: true, label: 'ליום טוב' })
      pushText(b, bm[71], { cond: 'rosh_hashanah', highlight: true, label: 'לראש השנה' })
      pushText(b, bm[73], { cond: 'sukkot', highlight: true, label: 'לסוכות' })
      pushText(
        b,
        'הָרַחֲמָן הוּא יְזַכֵּנוּ לִימוֹת הַמָּשִׁיחַ וּלְחַיֵּי הָעוֹלָם הַבָּא. {MIGDOL} יְשׁוּעוֹת מַלְכּוֹ וְעֹשֶׂה חֶסֶד לִמְשִׁיחוֹ לְדָוִד וּלְזַרְעוֹ עַד עוֹלָם:',
        { alreadyClean: true }
      )
      pushText(
        b,
        'עֹשֶׂה שָׁלוֹם בִּמְרוֹמָיו, הוּא יַעֲשֶׂה שָׁלוֹם עָלֵינוּ וְעַל כָּל יִשְׂרָאֵל וְאִמְרוּ אָמֵן:',
        { cond: '!aseret_yemei_teshuva', alreadyClean: true }
      )
      pushText(
        b,
        'עֹשֶׂה הַשָּׁלוֹם בִּמְרוֹמָיו, הוּא יַעֲשֶׂה שָׁלוֹם עָלֵינוּ וְעַל כָּל יִשְׂרָאֵל וְאִמְרוּ אָמֵן:',
        { cond: 'aseret_yemei_teshuva', highlight: true, label: 'עשי״ת', alreadyClean: true }
      )
      pushText(b, bm[75])
      sb.push({ id: 'harachaman', title: 'הרחמן וסיום', blocks: b })
    }
    prayers.birkat_hamazon = makePrayer('birkat_hamazon', n, 'ברכת המזון', 'berachot', sb)
  }

  // --- berachot (4 exact sections: 0=Me'ein Shalosh, 1=Borei Nefashot, 2=Asher Yatzar, 3=Tefillat HaDerech) ---
  {
    const sbe = []
    {
      const b = []
      const al = loadRef('Siddur Ashkenaz, Berachot, Birkat Hanehenin, Eating, Brachot Achronot, Al Hamichyah')
      pushText(b, cleanText(al[0]).replace(/הַקּוֹדֶשׁ/g, 'הַקֹּדֶשׁ'), { alreadyClean: true })
      pushNote(b, 'למיני מזונות: עַל הַמִּחְיָה וְעַל הַכַּלְכָּלָה')
      pushNote(b, 'ליין: עַל הַגֶּפֶן וְעַל פְּרִי הַגֶּפֶן')
      pushNote(b, 'לפירות שבעת המינים: עַל הָעֵץ וְעַל פְּרִי הָעֵץ')
      const alBody = cleanText(String(al[4]).split(/<small>\s*בשבת:/i)[0])
        .replace(/\(נָא\)/g, 'נָא')
        .replace(/הַקּוֹדֶשׁ/g, 'הַקֹּדֶשׁ')
      pushText(b, alBody, { alreadyClean: true })
      pushText(b, 'וּרְצֵה וְהַחֲלִיצֵנוּ בְּיוֹם הַשַּׁבָּת הַזֶּה.', {
        cond: 'shabbat',
        highlight: true,
        label: 'לשבת',
        alreadyClean: true
      })
      pushText(b, 'וְזָכְרֵנוּ לְטוֹבָה בְּיוֹם רֹאשׁ הַחֹדֶשׁ הַזֶּה.', {
        cond: 'rosh_chodesh',
        highlight: true,
        label: 'לראש חודש',
        alreadyClean: true
      })
      pushText(b, 'וְזָכְרֵנוּ לְטוֹבָה בְּיוֹם הַזִּכָּרוֹן הַזֶּה בְּיוֹם טוֹב מִקְרָא קֹדֶשׁ הַזֶּה.', {
        cond: 'rosh_hashanah',
        highlight: true,
        label: 'לראש השנה',
        alreadyClean: true
      })
      pushText(b, 'וְשַׂמְּחֵנוּ בְּיוֹם חַג הַמַּצּוֹת הַזֶּה בְּיוֹם טוֹב מִקְרָא קֹדֶשׁ הַזֶּה.', {
        cond: 'pesach&!chol_hamoed_pesach',
        highlight: true,
        label: 'לפסח',
        alreadyClean: true
      })
      pushText(b, 'וְשַׂמְּחֵנוּ בְּיוֹם חַג הַמַּצּוֹת הַזֶּה בְּיוֹם מִקְרָא קֹדֶשׁ הַזֶּה.', {
        cond: 'chol_hamoed_pesach',
        highlight: true,
        label: 'לחוה״מ פסח',
        alreadyClean: true
      })
      pushText(b, 'וְשַׂמְּחֵנוּ בְּיוֹם חַג הַשָּׁבוּעוֹת הַזֶּה בְּיוֹם טוֹב מִקְרָא קֹדֶשׁ הַזֶּה.', {
        cond: 'shavuot',
        highlight: true,
        label: 'לשבועות',
        alreadyClean: true
      })
      pushText(b, 'וְשַׂמְּחֵנוּ בְּיוֹם חַג הַסֻּכּוֹת הַזֶּה בְּיוֹם טוֹב מִקְרָא קֹדֶשׁ הַזֶּה.', {
        cond: 'sukkot&!chol_hamoed_sukkot',
        highlight: true,
        label: 'לסוכות',
        alreadyClean: true
      })
      pushText(b, 'וְשַׂמְּחֵנוּ בְּיוֹם חַג הַסֻּכּוֹת הַזֶּה בְּיוֹם מִקְרָא קֹדֶשׁ הַזֶּה.', {
        cond: 'chol_hamoed_sukkot',
        highlight: true,
        label: 'לחוה״מ סוכות',
        alreadyClean: true
      })
      pushText(b, 'וְשַׂמְּחֵנוּ בְּיוֹם שְׁמִינִי חַג הָעֲצֶרֶת הַזֶּה בְּיוֹם טוֹב מִקְרָא קֹדֶשׁ הַזֶּה.', {
        cond: 'shemini_atzeret',
        highlight: true,
        label: 'לשמיני עצרת',
        alreadyClean: true
      })
      pushText(
        b,
        'כִּי אַתָּה יְהֹוָה טוֹב וּמֵטִיב לַכֹּל וְנוֹדֶה לְּךָ עַל הָאָרֶץ וְעַל מִחְיָתָהּ (ליין: וְעַל פְּרִי גַּפְנָהּ / לפירות: וְעַל פֵּרוֹתֶיהָ). בָּרוּךְ אַתָּה יְהֹוָה עַל הָאָרֶץ וְעַל הַמִּחְיָה (וְעַל פְּרִי גַּפְנָהּ / וְעַל פֵּרוֹתֶיהָ):',
        { alreadyClean: true }
      )
      sbe.push({ id: 'meein_shalosh', title: 'מעין שלוש (על המחיה)', blocks: b })
    }
    {
      const b = []
      const bn = loadRef('Siddur Ashkenaz, Berachot, Birkat Hanehenin, Eating, Brachot Achronot, Borei Nefashot')
      pushNote(b, 'על פירות, ירקות, משקין ושאר מאכלים:')
      pushText(
        b,
        cleanText(bn[4]).replace(/חֵי\s+חַי/g, 'חַי').replace(/שֶׁבָּרָאתָ|שֶׁבָּרָאתְ/g, 'שֶׁבָּרָאתָ'),
        { alreadyClean: true }
      )
      sbe.push({ id: 'borei_nefashot', title: 'בורא נפשות', blocks: b })
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Preparatory Prayers, Asher Yatzar'))
      sbe.push({ id: 'asher_yatzar', title: 'אשר יצר', blocks: b })
    }
    {
      const b = []
      const td = loadRef('Siddur Ashkenaz, Berachot, Tefillat HaDerech')
      pushNote(b, 'אם דעתו לחזור בו ביום מוסיף: וְתַחֲזִירֵנוּ לְשָׁלוֹם.')
      pushText(
        b,
        cleanText(td[0])
          .replace(/\(\s*אם דעתו לחזור מיד אומר\s*וְתַח[\u05B0-\u05C7]*זִירֵנוּ לְשָׁלוֹם\s*\)/g, '(וְתַחֲזִירֵנוּ לְשָׁלוֹם)')
          .replace(/כִּי אֵ?ל שׁוֹמֵעַ תְּפִלָּה וְתַחֲנוּן אַתָּה/g, 'וְתִשְׁמַע קוֹל תַּחֲנוּנֵינוּ כִּי אֵל שׁוֹמֵעַ תְּפִלָּה וְתַחֲנוּן אָתָּה'),
        { alreadyClean: true }
      )
      pushSegments(b, td.slice(1))
      sbe.push({ id: 'tefillat_haderech', title: 'תפילת הדרך', blocks: b })
    }
    prayers.berachot = makePrayer('berachot', n, 'ברכות ותפילות', 'berachot', sbe)
  }

  // --- shema_bedtime ---
  {
    const ss = []
    const ks = loadRef('Siddur Ashkenaz, Weekday, Maariv, Keri\'at Shema al Hamita')
    const fixKs = (raw) =>
      cleanText(raw)
        .replace(/יִסּוּרִין/g, 'יִסּוּרִים')
        .replace(/שֶׁתַּשְׁכִּיבֵנוּ/g, 'שֶׁתַּשְׁכִּיבֵנִי')
        .replace(/רֹאשְׁךָ|רַאשִׁי/g, 'רֹאשִׁי')
    {
      const b = []
      pushText(b, fixKs(ks[0]), { alreadyClean: true })
      pushText(b, fixKs(ks[1]), { alreadyClean: true })
      ss.push({ id: 'hamapil', title: 'מחילה והמפיל', blocks: b })
    }
    {
      const b = []
      for (const raw of ks.slice(2, 12)) {
        const c = fixKs(raw).replace(/\s*אֱמֶת:?\s*$/, '').trim()
        if (c) pushSegments(b, [c], { alreadyClean: true })
      }
      ss.push({ id: 'shema', title: 'קריאת שמע', blocks: b })
    }
    {
      const b = []
      for (const raw of ks.slice(12)) {
        const pl = stripNiqqudPlain(cleanText(raw))
        if (/רגזו ואל תחטאו/.test(pl)) pushNote(b, 'יאמר ג׳ פעמים:')
        pushSegments(b, [fixKs(raw)], { alreadyClean: true })
      }
      ss.push({ id: 'shmirah', title: 'השכיבנו ופסוקי שמירה', blocks: b })
    }
    prayers.shema_bedtime = makePrayer('shema_bedtime', n, 'ק״ש על המיטה', 'berachot', ss)
  }

  return prayers
}

// ===========================================================================
// SEFARD BUILDER
// ===========================================================================

function buildSefard() {
  const n = 'sfard'
  const prayers = {}

  // Helper for Sefard Amidah segments (works on Shacharit, Mincha, Maariv Amidah arrays)
  function buildSefardAmidahSections(ref, mode) {
    const arr = loadRef(ref)
    const shachArr = loadRef('Siddur Sefard, Weekday Shacharit, Amidah')
    const sefardSickTxt = cleanText(shachArr[51])
    const secs = []
    const extras = []
    const kb = []
    const mb = []
    const bkb = []

    const sec1 = [] // Avot, Gevurot, Kedusha
    const sec2 = [] // Middle blessings
    const sec3 = [] // Retzeh, Modim, Shalom, Ending
    let phase = 1

    for (let i = 0; i < arr.length; i++) {
      const raw = arr[i]
      const cleaned = cleanText(raw)
      if (!cleaned) continue
      const plain = stripNiqqudPlain(cleaned)

      // Skip bold single-word section labels like אבות, גבורות, בינה, תשובה, עבודה, הודאה, שלום
      if (
        /^(?:אבות|גבורות|קדושת השם|בינה|תשובה|סליחה|גאולה|רפואה|ברכת השנים|קיבוץ גליות|דין|ברכת המינים|צדיקים|בנין ירושלים|מלכות בית דוד|קבלת תפלה|עבודה|הודאה|שלום)$/.test(
          plain
        )
      ) {
        if (plain === 'בינה') phase = 2
        if (plain === 'עבודה') phase = 3
        continue
      }

      // Skip halachic footnotes, rubrics & Chazan-only repetitions
      if (
        /^(?:אם לא אמר|אם טעה|טעה ולא|אם שכח|שכח ולא|שכח לומר|בעשי[״"]ת אומרים|בכל השנה|כשמכריזים|כשאומר מודים|כשיגיע שליח ציבור|בחנוכה ופורים אומרים על הנסים|בראש חודש|בראש חדש|^\*\s*תפלה|מי שרוצה להתפלל|במנחת תשעה באב|בתענית ציבור אומרים|בתענית ציבור אומר|לאחר ברכת כהנים|בחזרת הש"ץ אומרים|קהל וחזן:?|שליח ציבור:?|קדושה$|ברכת כהנים$|^\(?את צמח וגו)/.test(
          plain
        )
      ) {
        continue
      }
      if (/העונה לעמו ישראל בעת צרה/.test(plain)) continue
      if (/^אתה הוא יהוה האלהים הזן ומפרנס/.test(plain)) continue
      if (/^יהי רצון מלפניך יהוה אלהי[^\n]*רפואה|^יהי רצון מלפניך יהוה אלהינו[^\n]*רפואה שלמה/.test(plain)) continue

      // Bare seasonal / holiday marker headings
      if (/^(?:בעשי[״"]ת|בעשרת ימי תשובה|בימות החמה|בימות הגשמים):?$/.test(plain)) continue
      if (/^(?:בקיץ|בחורף|בר"ח|לר"ח|לפסח|לסכות|בחנוכה|בפורים|בברכת המינים):?$/.test(plain)) continue

      if (phase === 1) {
        if (/^זכרנו לחיים/.test(plain) || /^מי כמוך אב הרחמן/.test(plain)) {
          pushText(sec1, cleaned, { cond: 'aseret_yemei_teshuva', highlight: true, label: 'עשי״ת', alreadyClean: true })
        } else if (/^מוריד הטל$/.test(plain)) {
          pushText(sec1, cleaned, { cond: 'morid_hatal', highlight: true, label: 'קיץ', alreadyClean: true })
        } else if (/^משיב הרוח ומוריד הגשם/.test(plain)) {
          pushText(sec1, cleaned, { cond: 'mashiv_haruach', highlight: true, label: 'חורף', alreadyClean: true })
        } else if (/^ברוך אתה יהוה האל הקדוש/.test(plain)) {
          pushText(sec1, cleaned, { cond: '!aseret_yemei_teshuva', alreadyClean: true })
        } else if (/^ברוך אתה יהוה המלך הקדוש/.test(plain)) {
          pushText(sec1, cleaned, { cond: 'aseret_yemei_teshuva', highlight: true, label: 'עשי״ת', alreadyClean: true })
        } else if (/נקדש|נקדישך|קדוש קדוש|לעמתם|ברוך כבוד|ובדברי קדשך|ממקומך|ימלך יהוה/.test(plain)) {
          if (mode !== 'maariv') {
            pushText(kb, cleaned.replace(/נַקְדִישָׁךְ/g, 'נַקְדִּישָׁךְ'), { cond: 'minyan', alreadyClean: true })
          }
        } else if (isWholeSmallHalacha(raw)) {
          continue
        } else {
          pushText(sec1, cleaned, { alreadyClean: true })
        }
      } else if (phase === 2) {
        if (/^\(?אתה חוננתנו/.test(plain)) {
          if (mode === 'maariv') {
            const hon = cleaned.replace(/^\(/, '').replace(/\s*וְ?\)$/, '').replace(/\)$/, '').trim()
            pushText(sec2, hon, { cond: 'motzaei_shabbat', highlight: true, label: 'מוצ״ש', alreadyClean: true })
          }
        } else if (/^עננו\s/.test(plain)) {
          if (mode !== 'maariv') {
            pushText(sec2, cleaned.replace(/^\(/, '').replace(/\)$/, ''), {
              cond: 'fast_day',
              highlight: true,
              label: 'עננו (תענית)',
              alreadyClean: true
            })
          }
        } else if (/^רפאנו יהוה ונרפא/.test(plain)) {
          const kiIdx = cleaned.search(hebRe('כי אל מלך רופא'))
          if (kiIdx > 0) {
            pushText(sec2, cleaned.slice(0, kiIdx).trim(), { alreadyClean: true })
            pushText(sec2, sefardSickTxt, {
              cond: 'sick_prayer',
              highlight: true,
              label: 'תפילה על החולה',
              alreadyClean: true
            })
            pushText(sec2, cleaned.slice(kiIdx).trim(), { alreadyClean: true })
          } else {
            pushText(sec2, cleaned, { alreadyClean: true })
            pushText(sec2, sefardSickTxt, {
              cond: 'sick_prayer',
              highlight: true,
              label: 'תפילה על החולה',
              alreadyClean: true
            })
          }
        } else if (/^ברך עלינו/.test(plain) && mode === 'shacharit' && i + 5 < arr.length) {
          const summerWord = cleanText(arr[i + 2] || 'בְּרָכָה')
          const winterWord = cleanText(arr[i + 4] || 'טַל וּמָטָר לִבְרָכָה')
          const rest = cleanText(arr[i + 5])
          const prefix = cleaned.replace(new RegExp('\\s*' + hebRe('ותן').source + '$'), '').trim()
          pushText(sec2, prefix, { inlineBreak: true, alreadyClean: true })
          pushText(sec2, 'וְתֵן ' + summerWord, { cond: 'ten_beracha', inlineBreak: true, alreadyClean: true })
          pushText(sec2, 'וְתֵן ' + winterWord, {
            cond: 'tal_umatar',
            highlight: true,
            inlineBreak: true,
            alreadyClean: true
          })
          pushText(sec2, rest, { alreadyClean: true })
          i += 5
        } else if (/^ברך עלינו/.test(plain)) {
          let j = i + 1
          let summerW = 'בְּרָכָה'
          let winterW = 'טַל וּמָטָר לִבְרָכָה'
          let restStr = ''
          while (j < arr.length && j < i + 8) {
            const sj = cleanText(arr[j])
            const pj = stripNiqqudPlain(sj)
            if (pj === 'ברכה') summerW = sj
            else if (pj.startsWith('טל ומטר')) winterW = sj
            else if (pj.includes('על פני האדמה')) {
              restStr = sj
              break
            }
            j++
          }
          if (restStr) {
            const prefix = cleaned.replace(new RegExp('\\s*' + hebRe('ותן').source + '$'), '').trim()
            pushText(sec2, prefix, { inlineBreak: true, alreadyClean: true })
            pushText(sec2, 'וְתֵן ' + summerW, { cond: 'ten_beracha', inlineBreak: true, alreadyClean: true })
            pushText(sec2, 'וְתֵן ' + winterW, {
              cond: 'tal_umatar',
              highlight: true,
              inlineBreak: true,
              alreadyClean: true
            })
            pushText(sec2, restStr, { alreadyClean: true })
            i = j
          } else {
            pushText(sec2, cleaned, { alreadyClean: true })
          }
        } else if (/^נחם יהוה אלהינו את אבלי ציון/.test(plain)) {
          if (mode === 'mincha') {
            const fixedNachem = cleaned
              .replace(/וְהַשּׁוֹמְמָה/g, 'וְהַשּׁוֹמֵמָה')
              .replace(/וַיַּטִילוּ/g, 'וַיַּטִּילוּ')
              .replace(/תִּבְכֶה/g, 'תִּבְכֶּה')
            pushText(sec2, fixedNachem, { cond: 'tisha_bav', highlight: true, label: 'נחם (תשעה באב)', alreadyClean: true })
          }
        } else if (/^ברוך אתה יהוה בונה ירושלים/.test(plain)) {
          if (mode === 'mincha') {
            pushText(sec2, cleaned, { cond: '!tisha_bav', alreadyClean: true })
          } else {
            pushText(sec2, cleaned, { alreadyClean: true })
          }
        } else if (/^ברוך אתה יהוה מלך אוהב צדקה|^ברוך אתה יהוה מלך אהב צדקה/.test(plain)) {
          pushText(sec2, cleaned, { cond: '!aseret_yemei_teshuva', alreadyClean: true })
        } else if (/^ברוך אתה יהוה המלך המשפט/.test(plain)) {
          pushText(sec2, cleaned, { cond: 'aseret_yemei_teshuva', highlight: true, label: 'עשי״ת', alreadyClean: true })
        } else if (isWholeSmallHalacha(raw)) {
          continue
        } else {
          const fixedS2 = cleaned
            .replace(/וְדַעַת/g, 'וָדָעַת')
            .replace(/וּתְכַלְם/g, 'וּתְכַלֵּם')
          pushText(sec2, fixedS2, { alreadyClean: true })
        }
      } else {
        if (/^יתגדל ויתקדש|^עלינו לשבח|^בחול אומר החזן/.test(plain)) break
        if (/^אלהינו ואלהי אבותינו יעלה ויבא/.test(plain)) {
          let endJ = i + 1
          while (endJ < arr.length && !stripNiqqudPlain(cleanText(arr[endJ])).startsWith('זכרנו')) {
            endJ++
          }
          const ending = endJ < arr.length ? cleanText(arr[endJ]) : ''
          const consolidated = `${cleaned} ${'{DAY_PHRASE}'}. ${ending}`.trim()
          pushText(sec3, consolidated, {
            cond: 'yaale_veyavo',
            highlight: true,
            label: 'יעלה ויבוא',
            alreadyClean: true
          })
          i = endJ
        } else if (/^ועל הנסים|^על הנסים/.test(plain)) {
          pushText(sec3, cleaned, { cond: 'chanukah|purim', highlight: true, label: 'על הניסים', alreadyClean: true })
        } else if (/^בימי מתתיהו/.test(plain)) {
          pushText(sec3, cleaned, { cond: 'chanukah', highlight: true, label: 'לחנוכה', alreadyClean: true })
        } else if (/^בימי מרדכי/.test(plain)) {
          pushText(sec3, cleaned, { cond: 'purim', highlight: true, label: 'לפורים', alreadyClean: true })
        } else if (/^וכתוב לחיים טובים|^בספר חיים ברכה/.test(plain)) {
          pushText(sec3, cleaned, { cond: 'aseret_yemei_teshuva', highlight: true, label: 'עשי״ת', alreadyClean: true })
        } else if (/^אלהינו ואלהי אבותינו ברכנו בברכה|^יברכך|^יאר |^ישא |^אדיר במרום/.test(plain)) {
          if (mode === 'shacharit') {
            pushText(bkb, cleaned, { cond: 'minyan', alreadyClean: true })
          } else if (mode === 'mincha') {
            pushText(bkb, cleaned, { cond: 'minyan&fast_day', alreadyClean: true })
          }
        } else if (/^מודים אנחנו/.test(plain) && /אלהי כל בשר/.test(plain)) {
          if (mode !== 'maariv') pushText(mb, cleaned, { cond: 'minyan', alreadyClean: true })
        } else if (/^עשה .*שלום/.test(plain)) {
          pushAytSplit(sec3, raw, { nusach: n })
        } else if (/^ברכנו אבינו/.test(plain)) {
          pushText(sec3, cleaned, { alreadyClean: true })
        } else if (/^שלום רב/.test(plain) && mode === 'maariv') {
          pushText(sec3, cleaned, { alreadyClean: true })
        } else if (/^שים שלום|^שלום רב|^המבדיל|^ותחזינה|^מודים|^ועל כלם|^וכל החיים|^רצה |^יהיו לרצון|^אלהי נצור|^יהי רצון.*בית המקדש/.test(plain)) {
          let fixedS3 = cleaned
          if (/^אלהי נצור/.test(plain) || /^יהי רצון/.test(plain)) {
            const opens = (fixedS3.match(/\(/g) || []).length
            const closes = (fixedS3.match(/\)/g) || []).length
            if (opens !== closes) fixedS3 = fixedS3.replace(/[()]/g, '')
          }
          pushText(sec3, fixedS3, { alreadyClean: true })
        } else if (isWholeSmallHalacha(raw)) {
          continue
        } else {
          pushText(sec3, cleaned, { alreadyClean: true })
        }
      }
    }

    if (kb.length > 0 && mode !== 'maariv') {
      const sefRcK = cleanText(loadRef('Siddur Sefard, Rosh Chodesh, Mussaf')[10] || '').replace(/^חזן:\s*/, '')
      const ldorIdx = sefRcK.search(hebRe('לדור ודור'))
      if (ldorIdx >= 0) {
        const ldorPart = sefRcK.slice(ldorIdx).trim()
        pushNote(kb, 'חזן:', { cond: 'minyan' })
        pushText(kb, ldorPart, { cond: 'minyan', alreadyClean: true })
      }
      pushText(kb, 'בָּרוּךְ אַתָּה יְהֹוָה הָאֵל הַקָּדוֹשׁ:', { cond: 'minyan&!aseret_yemei_teshuva', alreadyClean: true })
      pushText(kb, 'בָּרוּךְ אַתָּה יְהֹוָה הַמֶּלֶךְ הַקָּדוֹשׁ:', {
        cond: 'minyan&aseret_yemei_teshuva',
        highlight: true,
        label: 'עשי״ת',
        alreadyClean: true
      })
      extras.push({ id: 'kedusha', title: 'קדושה (חזרת הש״ץ)', cond: 'minyan', blocks: kb })
    }
    if (mode !== 'maariv') pushChazanAneinu(extras, n)
    if (mb.length > 0) extras.push({ id: 'modim_derabbanan', title: 'מודים דרבנן', cond: 'minyan', blocks: mb })
    if (bkb.length > 0) {
      extras.push({
        id: 'birkat_kohanim',
        title: mode === 'mincha' ? 'ברכת כהנים (תענית)' : 'ברכת כהנים (חזרת הש״ץ)',
        cond: mode === 'mincha' ? 'minyan&fast_day' : 'minyan',
        blocks: bkb
      })
    }
    if (sefardSickTxt) {
      extras.push({
        id: 'sick_prayer',
        title: 'תפילה על החולה (רפאנו)',
        cond: '!sick_prayer',
        blocks: [{ type: 'text', text: sefardSickTxt }]
      })
    }

    secs.push({ id: 'avot_gevurot', title: 'אבות, גבורות וקדושה', blocks: sec1 })
    secs.push({ id: 'middle_berachot', title: 'ברכות אמצעיות', blocks: sec2 })
    secs.push({ id: 'avodah_hodayah', title: 'רצה, מודים ושלום', blocks: sec3 })
    return { sections: secs, extras }
  }

  // --- shacharit_1 ---
  {
    const s1 = []
    {
      const b = []
      const ua = loadRef('Siddur Sefard, Upon Arising, Modeh Ani')
      const mb = loadRef('Siddur Sefard, Weekday Shacharit, Morning Blessings')
      pushSegments(b, ua.slice(0, 2))
      pushNote(b, 'נוטלים ידיים ומברכים:')
      pushSegments(b, [mb[0], ua[3], mb[1], mb[2]])
      s1.push({ id: 'modeh_asher', title: 'מודה אני ונטילת ידיים', blocks: b })
    }
    {
      const bt = loadRef('Siddur Sefard, Weekday Shacharit, Blessings on Torah')
      {
        const b = []
        for (const raw of bt.slice(7)) {
          const pl = stripNiqqudPlain(cleanText(raw))
          const opts = /שעשה לי כל צרכי|שעשה לי כלצרכי/.test(pl) ? { cond: '!tisha_bav&!yom_kippur' } : {}
          const fixed = cleanText(raw).replace(/הַנּוֹתֵן/g, 'הַנּוֹתֵן').replace(/הַנֹּתֵן/g, 'הַנּוֹתֵן')
          pushSegments(b, [fixed], { ...opts, alreadyClean: true })
        }
        s1.push({ id: 'birkot_hashachar', title: 'ברכות השחר', blocks: b })
      }
      {
        const b = []
        pushSegments(b, bt.slice(0, 7))
        s1.push({ id: 'birkot_hatorah', title: 'ברכות התורה', blocks: b })
      }
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Preparatory Prayers, Ma Tovu'))
      const ua = loadRef('Siddur Sefard, Upon Arising, Modeh Ani')
      pushNote(b, 'בעטיפת טלית קטן:')
      pushSegments(b, ua.slice(4))
      pushNote(b, 'בעטיפת טלית גדול:')
      const tallit = loadRef('Siddur Sefard, Upon Arising, Tallit')
      for (const raw of tallit) {
        const pl = stripNiqqudPlain(cleanText(raw))
        if (/^לפני עטיפת|^בשעה שמניח|^וכשבודק/.test(pl)) continue
        pushSegments(b, [raw])
      }
      pushNote(b, 'בהנחת תפילין:', { cond: '!shabbat&!yom_tov' })
      pushSegments(
        b,
        loadRef('Siddur Sefard, Upon Arising, Tefilin').filter((s) => !/לשם יחוד/.test(stripNiqqudPlain(s))),
        { cond: '!shabbat&!yom_tov' }
      )
      s1.push({ id: 'tallit_tefillin', title: 'מה טובו, טלית ותפילין', blocks: b })
    }
    {
      const b = []
      const mp = loadRef('Siddur Sefard, Weekday Shacharit, Morning Prayer')
      pushSegments(b, mp.slice(0, 2))
      pushText(b, mp[3], { cond: 'tachanun', highlight: true, label: 'רבונו של עולם (תחנון)' })
      pushSegments(b, mp.slice(4))
      const kb = loadRef('Siddur Sefard, Weekday Shacharit, Korbanot')
      for (const raw of kb.slice(7, 10)) {
        const fixed = cleanText(raw)
          .replace(/וְיָגֹלוּ/g, 'וְיָגֹלּוּ')
          .replace(/מַה שֶּׁכָּתוּב,\s*מַה שֶּׁכָּתוּב,/g, 'מַה שֶּׁכָּתוּב,')
          .replace(/אֲמִירָה זֹו/g, 'אֲמִירָה זוֹ')
        pushSegments(b, [fixed], { alreadyClean: true })
      }
      pushText(b, kb[25], { cond: 'rosh_chodesh', highlight: true, label: 'מוסף ר״ח' })
      s1.push({ id: 'korbanot', title: 'עקידה ופרשת התמיד', blocks: b })
    }
    {
      const b = []
      const kb = loadRef('Siddur Sefard, Weekday Shacharit, Korbanot')
      for (const raw of kb.slice(10, 24)) {
        const fixed = cleanText(raw)
          .replace(/כְּדֵי\s+שֶׁתְּהֵא/g, 'כְּדֵי שֶׁתְּהֵא')
          .replace(/שֶׁשָׁפִין/g, 'שֶׁשָּׁפִין')
          .replace(/שֶׁשׁוֹרִין/g, 'שֶׁשּׁוֹרִין')
          .replace(/הַצִּפּוֹרֶן/g, 'הַצִּפֹּרֶן')
        pushSegments(b, [fixed], { alreadyClean: true })
      }
      s1.push({ id: 'pittum_haketoret', title: 'פיטום הקטורת', blocks: b })
    }
    {
      const b = []
      const kb = loadRef('Siddur Sefard, Weekday Shacharit, Korbanot')
      pushSegments(b, kb.slice(28))
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Preparatory Prayers, Korbanot, Baraita of Rabbi Yishmael'))
      pushKaddish(b, n, 'derabbanan')
      s1.push({ id: 'eizehu_mekoman', title: 'איזהו מקומן ורבי ישמעאל', blocks: b })
    }
    prayers.shacharit_1 = makePrayer('shacharit_1', n, 'שחרית א׳ • ברכות השחר', 'shacharit', s1, 'shacharit_2', 'פסוקי דזמרה')
  }

  // --- shacharit_2 ---
  {
    const hodu = loadRef('Siddur Sefard, Weekday Shacharit, Hodu')
    const s2 = []
    {
      const b = []
      pushSegments(b, hodu.slice(1, 8))
      pushKaddish(b, n, 'yatom')
      pushSegments(b, hodu.slice(8, 11))
      s2.push({ id: 'hodu', title: 'הודו ומזמור שיר חנוכת', blocks: b })
    }
    {
      const b = []
      pushText(b, hodu[12])
      s2.push({ id: 'baruch_sheamar', title: 'ברוך שאמר', blocks: b })
    }
    {
      const b = []
      pushNote(b, 'מזמור לתודה (מדלגים בערב פסח, בחוה״מ פסח ובערב יו״כ):', { cond: '!no_mizmor_letoda' })
      pushText(b, hodu[14], { cond: '!no_mizmor_letoda' })
      s2.push({ id: 'mizmor_letoda', title: 'מזמור לתודה', cond: '!no_mizmor_letoda', blocks: b })
    }
    {
      const b = []
      pushSegments(b, hodu.slice(15, 31))
      s2.push({ id: 'ashrei_psalms', title: 'יהי כבוד, אשרי והללויה', blocks: b })
    }
    {
      const b = []
      pushSegments(b, hodu.slice(33))
      s2.push({ id: 'shirat_hayam', title: 'ויברך דוד ושירת הים', blocks: b })
    }
    {
      const b = []
      const yi = loadRef('Siddur Sefard, Weekday Shacharit, Yishtabach')
      pushText(b, yi[1])
      pushText(b, yi[3], { cond: 'aseret_yemei_teshuva', highlight: true, label: 'שיר המעלות (עשי״ת)' })
      pushKaddish(b, n, 'half')
      s2.push({ id: 'yishtabach', title: 'ישתבח', blocks: b })
    }
    prayers.shacharit_2 = makePrayer('shacharit_2', n, 'שחרית ב׳ • פסוקי דזמרה', 'shacharit', s2, 'shacharit_3', 'ק״ש וברכותיה')
  }

  // --- shacharit_3 ---
  {
    const sh = loadRef('Siddur Sefard, Weekday Shacharit, The Shema')
    const s3 = []
    const secB = []
    const secA = []
    const secSh = []
    const secEm = []
    let stage = 0
    for (let i = 0; i < sh.length; i++) {
      const raw = sh[i]
      const cleaned = cleanText(raw)
      if (!cleaned) continue
      const plain = stripNiqqudPlain(cleaned)
      if (/^אהבת עולם/.test(plain)) stage = 1
      else if (/^שמע ישראל|^אל מלך נאמן/.test(plain)) stage = 2
      else if (/^אמת ויציב|^ויציב/.test(plain)) stage = 3
      if (/^המנהג הפשוט|^המתפלל צריך|^יש להפסיק|^כשקורא|^יחיד אומר|^שליח ציבור:?$|^ואומר שליח צבור:?$/.test(plain)) continue
      if (stage === 0) {
        if (i <= 4) pushSegments(secB, [raw], { cond: 'minyan' })
        else pushSegments(secB, [raw])
      } else if (stage === 1) {
        pushSegments(secA, [raw])
      } else if (stage === 2) {
        if (/^אל מלך נאמן/.test(plain)) {
          pushText(secSh, cleaned, { cond: '!minyan', alreadyClean: true })
        } else if (/^יהוה אלהיכם אמת/.test(plain)) {
          pushNote(secSh, 'חזן: יְהֹוָה אֱלֹהֵיכֶם אֱמֶת.', { cond: 'minyan' })
        } else {
          pushSegments(secSh, [raw])
        }
      } else {
        pushSegments(secEm, [raw])
      }
    }
    s3.push({ id: 'yotzer_or', title: 'ברכו ויוצר אור', blocks: secB })
    s3.push({ id: 'ahavat_olam', title: 'אהבת עולם', blocks: secA })
    s3.push({ id: 'shema', title: 'קריאת שמע', blocks: secSh })
    s3.push({ id: 'emet_veyatziv', title: 'אמת ויציב וגאל ישראל', blocks: secEm })
    prayers.shacharit_3 = makePrayer('shacharit_3', n, 'שחרית ג׳ • ק״ש וברכותיה', 'shacharit', s3, 'shacharit_4', 'עמידה')
  }

  // --- shacharit_4 ---
  {
    const am = buildSefardAmidahSections('Siddur Sefard, Weekday Shacharit, Amidah', 'shacharit')
    prayers.shacharit_4 = makePrayer(
      'shacharit_4',
      n,
      'שחרית ד׳ • עמידה',
      'shacharit',
      am.sections,
      'shacharit_5',
      'תחנון וסיום',
      am.extras
    )
  }

  // Helper to gate 13 Middot + speaker labels in Sefard Tachanun with minyan
  function pushSefardTachanun(blocks, segs, opts = {}) {
    for (const raw of segs) {
      const cleaned = cleanText(raw)
        .replace(/מִמֶּנוּ/g, 'מִמֶּנּוּ')
        .replace(/חַנוּן/g, 'חַנּוּן')
        .replace(/נִצְטַדַק/g, 'נִצְטַדָּק')
        .replace(/עֲקֶדָה/g, 'עֲקֵדָה')
      const pl = stripNiqqudPlain(cleaned)
      if (!pl) continue
      const is13Middot = /^קהל וש"?ץ|^ויעבור|^יהוה יהוה אל רחום/.test(pl)
      const c = is13Middot ? combineCond('minyan', opts.cond) : opts.cond
      pushSegments(blocks, [cleaned], { ...opts, cond: c, alreadyClean: true })
    }
  }

  // --- shacharit_5 ---
  {
    const s5 = []
    {
      const b = []
      const tc = loadRef('Siddur Sefard, Weekday Shacharit, Tachanun')
      pushSefardTachanun(b, tc.slice(2, 14), { cond: 'tachanun' })
      const mt = loadRef('Siddur Sefard, Weekday Shacharit, For Monday & Thursday')
      pushSefardTachanun(b, mt.slice(1, 20), { cond: 'tachanun_long', highlight: true, label: 'והוא רחום (שני וחמישי)' })
      pushSefardTachanun(b, mt.slice(20, 25), { cond: 'tachanun' })
      pushKaddish(b, n, 'half', 'tachanun&!avinu_malkeinu')
      s5.push({ id: 'tachanun', title: 'תחנון ווידוי', cond: 'tachanun', blocks: b })
    }
    pushAvinuMalkeinu(s5, n, false)
    pushTorahReading(s5, n)
    {
      const ash = loadRef('Siddur Sefard, Weekday Shacharit, Ashrei')
      {
        const b = []
        pushKaddish(b, n, 'half', 'no_tachanun&!torah_reading&!hallel_any')
        pushSegments(b, ash.slice(0, 1))
        pushSegments(b, ash.slice(3, 4), { cond: 'lamenatzeach' })
        for (const raw of ash.slice(5, 16)) {
          const c = cleanText(raw)
          const vIdx = c.search(hebRe('ואני זאת בריתי'))
          if (vIdx > 0 && hebRe('ובא לציון').test(c)) {
            pushText(b, c.slice(0, vIdx).trim(), { alreadyClean: true })
            pushText(b, c.slice(vIdx).trim(), { cond: '!tisha_bav', alreadyClean: true })
          } else {
            pushSegments(b, [c], { alreadyClean: true })
          }
        }
        pushKaddish(b, n, 'half', 'has_musaf')
        pushKaddish(b, n, 'shalem', '!has_musaf')
        s5.push({ id: 'ashrei_uva', title: 'אשרי ובא לציון', blocks: b })
      }
      {
        const b = []
        const al = loadRef('Siddur Sefard, Weekday Shacharit, Aleinu')
        pushSegments(b, al.slice(1, 4))
        pushKaddish(b, n, 'yatom')
        s5.push({ id: 'aleinu', title: 'עלינו לשבח', blocks: b })
      }
    }
    const song = loadRef('Siddur Sefard, Weekday Shacharit, Song of the Day')
    const hoshienuClean = cleanText(song[24]).replace(/בָּרוּךְ יְהֹוָה אֱלֹהֵי/g, 'בָּרוּךְ יְהֹוָה אֱלֹהִים')
    {
      const dayConfigs = [
        { dow: 'dow_0', title: 'שיר של יום • ראשון', start: 2, end: 4 },
        { dow: 'dow_1', title: 'שיר של יום • שני', start: 6, end: 8 },
        { dow: 'dow_2', title: 'שיר של יום • שלישי', start: 10, end: 12 },
        { dow: 'dow_3', title: 'שיר של יום • רביעי', start: 14, end: 16 },
        { dow: 'dow_4', title: 'שיר של יום • חמישי', start: 18, end: 20 },
        { dow: 'dow_5', title: 'שיר של יום • שישי', start: 22, end: 24 }
      ]
      for (const dc of dayConfigs) {
        const b = []
        pushSegments(b, song.slice(dc.start, dc.end))
        pushText(b, hoshienuClean, { alreadyClean: true })
        pushKaddish(b, n, 'yatom')
        s5.push({ id: `shir_${dc.dow}`, title: dc.title, cond: dc.dow, blocks: b })
      }
      {
        const b = []
        pushText(b, 'הַיּוֹם יוֹם שַׁבָּת קֹדֶשׁ שֶׁבּוֹ הַלְוִיִּם הָיוּ אוֹמְרִים בַּמִּקְדָּשׁ:', { alreadyClean: true })
        const ps92 = loadRef('Psalms 92')
        pushText(b, ps92.map((v) => cleanText(v)).join(' '), { alreadyClean: true })
        pushText(b, hoshienuClean, { alreadyClean: true })
        pushKaddish(b, n, 'yatom')
        s5.push({ id: 'shir_dow_6', title: 'שיר של יום • שבת', cond: 'dow_6', blocks: b })
      }
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Sefard, Weekday Shacharit, Barchi Nafshi').slice(1, 8))
      pushText(b, hoshienuClean, { alreadyClean: true })
      pushKaddish(b, n, 'yatom', 'rosh_chodesh')
      s5.push({ id: 'barchi_nafshi', title: 'ברכי נפשי (ר״ח)', cond: 'rosh_chodesh', blocks: b })
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Sefard, Weekday Shacharit, L\'David Hashem').slice(1, 2))
      pushKaddish(b, n, 'yatom')
      s5.push({ id: 'ledavid', title: 'לדוד ה׳ אורי', cond: 'ledavid_elul', blocks: b })
    }
    pushEinKeloheinuKetoret(s5, n)
    pushAdonOlam(s5)
    prayers.shacharit_5 = makePrayer('shacharit_5', n, 'שחרית ה׳ • תחנון וסיום', 'shacharit', s5)
  }

  // --- mincha ---
  {
    const sm = []
    {
      const b = []
      const mk = loadRef('Siddur Sefard, Weekday Mincha, Korbanot')
      pushSegments(b, mk.slice(0, 22))
      sm.push({ id: 'korbanot_mincha', title: 'קרבנות ופיטום הקטורת', blocks: b })
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Sefard, Weekday Shacharit, Ashrei').slice(0, 1))
      pushKaddish(b, n, 'half')
      sm.push({ id: 'ashrei', title: 'אשרי', blocks: b })
    }
    const am = buildSefardAmidahSections('Siddur Sefard, Weekday Mincha, Amidah', 'mincha')
    sm.push(...am.sections)
    const mt = loadRef('Siddur Sefard, Weekday Mincha, Tachanun')
    {
      const b = []
      pushSefardTachanun(b, mt.slice(1, 17), { cond: 'tachanun' })
      sm.push({ id: 'tachanun', title: 'תחנון ווידוי', cond: 'tachanun', blocks: b })
    }
    pushAvinuMalkeinu(sm, n, true)
    {
      const b = []
      pushKaddish(b, n, 'shalem')
      const al = loadRef('Siddur Sefard, Weekday Shacharit, Aleinu')
      pushSegments(b, al.slice(1, 4))
      pushKaddish(b, n, 'yatom')
      sm.push({ id: 'aleinu', title: 'עלינו לשבח', blocks: b })
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Sefard, Weekday Shacharit, L\'David Hashem').slice(1, 2))
      pushKaddish(b, n, 'yatom', 'ledavid_elul')
      sm.push({ id: 'ledavid', title: 'לדוד ה׳ אורי', cond: 'ledavid_elul', blocks: b })
    }
    prayers.mincha = makePrayer('mincha', n, 'תפילת מנחה', 'mincha', sm, null, null, am.extras)
  }

  // --- arvit ---
  {
    const sa = []
    const sh = loadRef('Siddur Sefard, Weekday Maariv, The Shema')
    {
      const b = []
      pushText(b, sh[1])
      for (const raw of sh.slice(2, 6)) {
        const pl = stripNiqqudPlain(cleanText(raw))
        if (/^יחיד אומר|^שליח ציבור:?$/.test(pl)) continue
        pushSegments(b, [raw], { cond: 'minyan' })
      }
      pushSegments(b, sh.slice(6, 8))
      sa.push({ id: 'barchot_shema', title: 'והוא רחום, ברכו וברכות ק״ש', blocks: b })
    }
    {
      const b = []
      // Slice [8..26) stops cleanly after Hashkiveinu and OMITS diaspora Baruch Hashem L'Olam / Yir'u Eineinu ([26..28])!
      for (let i = 8; i < 26; i++) {
        const cleaned = cleanText(sh[i])
        const plain = stripNiqqudPlain(cleaned)
        if (/^אל מלך נאמן/.test(plain)) {
          pushText(b, cleaned, { cond: '!minyan', alreadyClean: true })
        } else if (/^יהוה אלהיכם אמת/.test(plain)) {
          pushNote(b, 'חזן: יְהֹוָה אֱלֹהֵיכֶם אֱמֶת.', { cond: 'minyan' })
        } else {
          pushSegments(b, [sh[i]])
        }
      }
      pushKaddish(b, n, 'half')
      sa.push({ id: 'shema_hashkiveinu', title: 'שמע והשכיבנו', blocks: b })
    }
    const am = buildSefardAmidahSections('Siddur Sefard, Weekday Maariv, Amidah', 'maariv')
    sa.push(...am.sections)
    {
      const b = []
      pushKaddish(b, n, 'half')
      const ms = loadRef('Siddur Sefard, Weekday Maariv, Motzaei Shabbat')
      pushSegments(b, ms.slice(3, 11))
      pushKaddish(b, n, 'shalem')
      sa.push({ id: 'vata_kadosh', title: 'ויהי נועם ואתה קדוש (מוצ״ש)', cond: 'motzaei_shabbat', blocks: b })
    }
    {
      const b = []
      pushKaddish(b, n, 'shalem', '!motzaei_shabbat')
      const al = loadRef('Siddur Sefard, Weekday Shacharit, Aleinu')
      pushSegments(b, al.slice(1, 4))
      pushKaddish(b, n, 'yatom')
      sa.push({ id: 'aleinu', title: 'עלינו לשבח', blocks: b })
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Sefard, Weekday Shacharit, L\'David Hashem').slice(1, 2))
      pushKaddish(b, n, 'yatom')
      sa.push({ id: 'ledavid', title: 'לדוד ה׳ אורי', cond: 'ledavid_elul', blocks: b })
    }
    {
      const b = []
      const om = loadRef('Siddur Sefard, Weekday Maariv, Sefirat HaOmer')
      pushSegments(b, om.slice(1, 4))
      pushText(b, '{OMER_COUNT}', { highlight: true, label: 'הספירה להיום', alreadyClean: true })
      for (const raw of om.slice(53, 65)) {
        pushSegments(b, [cleanText(raw).replace(/בִּסְפִירַת הַיּוֹם|בספירת היום/g, 'בִּסְפִירַת הַיּוֹם')], { alreadyClean: true })
      }
      sa.push({ id: 'sefirat_haomer', title: 'ספירת העומר', cond: 'sefirat_haomer', blocks: b })
    }
    prayers.arvit = makePrayer('arvit', n, 'תפילת ערבית', 'arvit', sa, null, null, am.extras)
  }

  // --- hallel ---
  {
    const hl = loadRef('Siddur Sefard, Rosh Chodesh, Hallel')
    const sh = []
    {
      const b = []
      pushText(
        b,
        'בָּרוּךְ אַתָּה יְהֹוָה אֱלֹהֵינוּ מֶלֶךְ הָעוֹלָם, אֲשֶׁר קִדְּשָׁנוּ בְּמִצְוֹתָיו וְצִוָּנוּ לִגְמֹר אֶת הַהַלֵּל:',
        { cond: 'hallel_full', highlight: true, label: 'ברכת ההלל (הלל שלם)', alreadyClean: true }
      )
      pushText(b, cleanText(hl[2]), {
        cond: '!hallel_full',
        highlight: true,
        label: 'ברכת ההלל (חצי הלל)',
        alreadyClean: true
      })
      sh.push({ id: 'beracha', title: 'ברכת ההלל', blocks: b })
    }
    {
      const b = []
      pushSegments(b, hl.slice(3, 5))
      sh.push({ id: 'p113_114', title: 'תהילים קי״ג–קי״ד', blocks: b })
    }
    {
      const b = []
      pushText(b, hl[6], { cond: 'hallel_full', highlight: true, label: 'נאמר בהלל שלם בלבד' })
      pushText(b, hl[7])
      pushText(b, hl[9], { cond: 'hallel_full', highlight: true, label: 'נאמר בהלל שלם בלבד' })
      pushText(b, hl[10])
      sh.push({ id: 'p115_116', title: 'תהילים קט״ו–קט״ז', blocks: b })
    }
    {
      const b = []
      pushSegments(b, [hl[11]])
      const hoduResp = 'קהל: הוֹדוּ לַיהֹוָה כִּי טוֹב כִּי לְעוֹלָם חַסְדּוֹ:'
      pushSegments(b, [hl[12]])
      pushNote(b, hoduResp, { cond: 'minyan' })
      pushSegments(b, [hl[14]])
      pushNote(b, hoduResp, { cond: 'minyan' })
      pushSegments(b, [hl[16]])
      pushNote(b, hoduResp, { cond: 'minyan' })
      pushSegments(b, [hl[18]])
      pushNote(b, hoduResp, { cond: 'minyan' })
      pushSegments(b, hl.slice(20, 25))
      pushKaddish(b, n, 'half', '!has_musaf')
      pushKaddish(b, n, 'shalem', 'has_musaf')
      sh.push({ id: 'p117_118', title: 'תהילים קי״ז–קי״ח ויהללוך', blocks: b })
    }
    prayers.hallel = makePrayer('hallel', n, 'סדר הלל', 'festive', sh)
  }

  // --- musaf_rc ---
  {
    const mu = loadRef('Siddur Sefard, Rosh Chodesh, Mussaf')
    const sefMusaf = loadRef('Siddur Sefard, Musaf')
    const shachAm = loadRef('Siddur Sefard, Weekday Shacharit, Amidah')
    const mr = []
    const musafExtras = []
    {
      const b = []
      pushKaddish(b, n, 'half', 'standalone_musaf')
      pushSegments(b, mu.slice(2, 6))
      pushText(b, 'מוֹרִיד הַטָּל:', { cond: 'morid_hatal', highlight: true, label: 'קיץ', alreadyClean: true })
      pushText(b, 'מַשִּׁיב הָרוּחַ וּמוֹרִיד הַגָּשֶׁם:', {
        cond: 'mashiv_haruach',
        highlight: true,
        label: 'חורף',
        alreadyClean: true
      })
      pushText(b, cleanText(mu[7]).replace(/^\.\s*/, '').replace(/הַזֵּה/g, 'הַזֶּה'), { alreadyClean: true })
      const kb = []
      pushNote(kb, 'קהל וחזן:', { cond: 'minyan' })
      pushText(kb, sefMusaf[11], { cond: 'minyan' })
      for (let i = 12; i <= 16; i++) {
        const seg = cleanText(sefMusaf[i])
        const parts = seg.split(/(?=(?:קו"ח|חזן|קהל וחזן|שליח ציבור):)/)
        for (const p of parts) {
          const mTag = p.match(/^((?:קו"ח|חזן|קהל וחזן|שליח ציבור):)\s*([\s\S]*)$/)
          if (mTag) {
            pushNote(kb, mTag[1], { cond: 'minyan' })
            if (mTag[2].trim()) pushText(kb, mTag[2].trim(), { cond: 'minyan', alreadyClean: true })
          } else if (p.trim()) {
            pushText(kb, p.trim(), { cond: 'minyan', alreadyClean: true })
          }
        }
      }
      pushText(kb, 'בָּרוּךְ אַתָּה יְהֹוָה הָאֵל הַקָּדוֹשׁ:', { cond: 'minyan', alreadyClean: true })
      musafExtras.push({ id: 'kedusha', title: 'קדושה (מוסף)', cond: 'minyan', blocks: kb })
      pushText(b, mu[11])
      mr.push({ id: 'avot_kedusha', title: 'אבות, גבורות וכתר', blocks: b })
    }
    {
      const b = []
      pushSegments(b, mu.slice(12, 15))
      const raw15 = String(mu[15] || '')
      const mLeap = raw15.match(/<small>\s*בשנת העיבור עד חדש ניסן:?\s*<\/small>\s*(<b>[^<]*<\/b>\)?)/i)
      if (mLeap) {
        const before = cleanText(raw15.slice(0, mLeap.index))
        const ins = cleanText(mLeap[1]).replace(/\)/g, '')
        const after = cleanText(raw15.slice(mLeap.index + mLeap[0].length))
        pushText(b, before, { alreadyClean: true })
        pushText(b, ins, { cond: 'leap_before_nisan', highlight: true, label: 'שנה מעוברת', alreadyClean: true })
        pushText(b, after, { alreadyClean: true })
      } else {
        pushText(b, mu[15])
      }
      mr.push({ id: 'roshei_chadashim', title: 'ראשי חדשים', blocks: b })
    }
    {
      const b = []
      pushSegments(b, mu.slice(16, 19))
      const mb = []
      pushText(mb, mu[20], { cond: 'minyan', alreadyClean: false })
      musafExtras.push({ id: 'modim_derabbanan', title: 'מודים דרבנן', cond: 'minyan', blocks: mb })
      // Clean Sefard Chanukah Al HaNisim (avoids corrupted Edot mashup in mu[22..23])
      pushText(b, shachAm[97], { cond: 'chanukah', highlight: true, label: 'על הניסים (חנוכה)' })
      pushText(b, shachAm[99], { cond: 'chanukah' })
      pushSegments(b, mu.slice(24, 26))

      const shachBk = shachAm.slice(108, 115)
      const bkb = []
      for (const raw of shachBk) {
        const pl = stripNiqqudPlain(cleanText(raw))
        if (/^(?:חזן|קהל|שליח ציבור):?$|^לאחר ברכת כהנים/.test(pl)) pushNote(bkb, cleanText(raw), { cond: 'minyan' })
        else pushText(bkb, raw, { cond: 'minyan' })
      }
      musafExtras.push({ id: 'birkat_kohanim', title: 'ברכת כהנים (חזרת הש״ץ)', cond: 'minyan', blocks: bkb })

      pushText(b, mu[27])
      pushText(b, mu[28])
      pushText(b, mu[29])
      pushText(b, mu[30])
      pushNote(b, 'יש אומרים:')
      pushNote(b, mu[32], { alreadyClean: false })
      pushText(b, mu[33])
      pushText(b, mu[35])
      pushText(b, mu[36])
      pushText(b, mu[37])
      pushText(b, mu[38])
      pushKaddish(b, n, 'shalem')
      mr.push({ id: 'avodah_shalom', title: 'רצה, מודים ושלום', blocks: b })
    }
    prayers.musaf_rc = makePrayer('musaf_rc', n, 'מוסף לראש חודש', 'festive', mr, null, null, musafExtras)
  }

  // --- birkat_hamazon ---
  {
    const bm = loadRef('Siddur Sefard, Birchat HaMazon, Birchat HaMazon')
    const sb = []
    {
      const b = []
      pushNote(b, 'שיר שלפני ברכת המזון:')
      pushText(b, bm[1] || cleanText(seg('Siddur Ashkenaz, Berachot, Birkat HaMazon', 1)), { cond: 'tachanun' })
      pushText(b, bm[3] || cleanText(seg('Siddur Ashkenaz, Berachot, Birkat HaMazon', 3)), { cond: 'no_tachanun' })
      pushNote(b, 'שלושה שאכלו כאחד חייבים בזימון:')
      pushNote(b, 'המזמן: רַבּוֹתַי נְבָרֵךְ.')
      pushNote(b, 'המסובים: יְהִי שֵׁם יְהֹוָה מְבֹרָךְ מֵעַתָּה וְעַד עוֹלָם.')
      pushText(b, bm[14])
      pushText(b, bm[18])
      pushText(b, bm[20])
      sb.push({ id: 'zimun', title: 'זימון', blocks: b })
    }
    {
      const b = []
      pushText(b, bm[36])
      sb.push({ id: 'hazan', title: 'הזן את הכל', blocks: b })
    }
    {
      const b = []
      pushText(b, bm[38])
      const alIndex = bm.findIndex((x) => /על הנסים|ועל הנסים/.test(stripNiqqudPlain(x)))
      const hanIdx = bm.findIndex((x) => /בימי מתתיהו/.test(stripNiqqudPlain(x)))
      const purIdx = bm.findIndex((x) => /בימי מרדכי/.test(stripNiqqudPlain(x)))
      const hakolIdx = bm.findIndex((x) => /^ועל הכל/.test(stripNiqqudPlain(cleanText(x))))
      if (alIndex >= 0) pushText(b, bm[alIndex], { cond: 'chanukah|purim', highlight: true, label: 'על הניסים' })
      if (hanIdx >= 0) pushText(b, bm[hanIdx], { cond: 'chanukah', highlight: true, label: 'לחנוכה' })
      if (purIdx >= 0) pushText(b, bm[purIdx], { cond: 'purim', highlight: true, label: 'לפורים' })
      if (hakolIdx >= 0) pushText(b, bm[hakolIdx])
      sb.push({ id: 'nodeh', title: 'נודה לך (ברכת הארץ)', blocks: b })
    }
    {
      const b = []
      const rahIdx = bm.findIndex((x) => /^רחם/.test(stripNiqqudPlain(cleanText(x))))
      const retIdx = bm.findIndex((x) => /^רצה והחליצנו/.test(stripNiqqudPlain(cleanText(x))))
      const uvIdx = bm.findIndex((x) => /^ובנה ירושלים/.test(stripNiqqudPlain(cleanText(x))))
      if (rahIdx >= 0) pushText(b, bm[rahIdx])
      if (retIdx >= 0) pushText(b, bm[retIdx], { cond: 'shabbat', highlight: true, label: 'לשבת' })
      pushText(
        b,
        'אֱלֹהֵינוּ וֵאלֹהֵי אֲבוֹתֵינוּ יַעֲלֶה וְיָבֹא וְיַגִּיעַ וְיֵרָאֶה וְיֵרָצֶה וְיִשָּׁמַע וְיִפָּקֵד וְיִזָּכֵר זִכְרוֹנֵנוּ וּפִקְדוֹנֵנוּ, וְזִכְרוֹן אֲבוֹתֵינוּ, וְזִכְרוֹן מָשִׁיחַ בֶּן דָּוִד עַבְדֶּךָ, וְזִכְרוֹן יְרוּשָׁלַיִם עִיר קָדְשֶׁךָ, וְזִכְרוֹן כָּל עַמְּךָ בֵּית יִשְׂרָאֵל לְפָנֶיךָ, לִפְלֵיטָה לְטוֹבָה לְחֵן וּלְחֶסֶד וּלְרַחֲמִים, לְחַיִּים טוֹבִים וּלְשָׁלוֹם בְּיוֹם {DAY_PHRASE}. זָכְרֵנוּ יְהֹוָה אֱלֹהֵינוּ בּוֹ לְטוֹבָה, וּפָקְדֵנוּ בּוֹ לִבְרָכָה, וְהוֹשִׁיעֵנוּ בּוֹ לְחַיִּים טוֹבִים, וּבִדְבַר יְשׁוּעָה וְרַחֲמִים חוּס וְחָנֵּנוּ, וְרַחֵם עָלֵינוּ וְהוֹשִׁיעֵנוּ, כִּי אֵלֶיךָ עֵינֵינוּ, כִּי אֵל מֶלֶךְ חַנּוּן וְרַחוּם אָתָּה:',
        { cond: 'yaale_veyavo', highlight: true, label: 'יעלה ויבוא', alreadyClean: true }
      )
      if (uvIdx >= 0) pushText(b, bm[uvIdx])
      sb.push({ id: 'boneh', title: 'בונה ירושלים', blocks: b })
    }
    {
      const b = []
      const hatIdx = bm.findIndex((x) => /האל אבינו/.test(stripNiqqudPlain(x)))
      if (hatIdx >= 0) pushText(b, bm[hatIdx])
      sb.push({ id: 'hatov', title: 'הטוב והמטיב', blocks: b })
    }
    {
      const b = []
      const hatIdx = bm.findIndex((x) => /האל אבינו/.test(stripNiqqudPlain(x)))
      const yiruIdx = bm.findIndex((x) => /^יראו את יהוה קדושיו/.test(stripNiqqudPlain(cleanText(x))))
      const hStart = hatIdx >= 0 ? hatIdx + 1 : 60
      const hEnd = yiruIdx >= 0 ? yiruIdx : bm.length
      pushNote(b, 'אורח מברך את בעל הבית: יְהִי רָצוֹן שֶׁלֹּא יֵבוֹשׁ וְלֹא יִכָּלֵם בַּעַל הַבַּיִת הַזֶּה.')
      for (let i = hStart; i < hEnd; i++) {
        if (i === 77) continue
        const plain = stripNiqqudPlain(cleanText(bm[i]))
        if (!plain) continue
        if (/בשבת/.test(plain) && i + 1 < hEnd && /הרחמן/.test(stripNiqqudPlain(bm[i + 1]))) {
          pushText(b, bm[i + 1], { cond: 'shabbat', highlight: true, label: 'לשבת' })
          i++
        } else if (/בראש חודש/.test(plain) && i + 1 < hEnd) {
          pushText(b, bm[i + 1], { cond: 'rosh_chodesh', highlight: true, label: 'לראש חודש' })
          i++
        } else if (/ביום טוב|ביו"ט/.test(plain) && i + 1 < hEnd) {
          pushText(b, bm[i + 1], { cond: 'yom_tov|rosh_hashanah', highlight: true, label: 'ליום טוב' })
          i++
        } else if (/בראש השנה/.test(plain) && i + 1 < hEnd) {
          pushText(b, bm[i + 1], { cond: 'rosh_hashanah', highlight: true, label: 'לראש השנה' })
          i++
        } else if (/בסוכות/.test(plain) && i + 1 < hEnd) {
          pushText(b, bm[i + 1], { cond: 'sukkot', highlight: true, label: 'לסוכות' })
          i++
        } else if (/מגדיל/.test(plain)) {
          pushText(
            b,
            'הָרַחֲמָן הוּא יְזַכֵּנוּ לִימוֹת הַמָּשִׁיחַ וּלְחַיֵּי הָעוֹלָם הַבָּא. {MIGDOL} יְשׁוּעוֹת מַלְכּוֹ וְעֹשֶׂה חֶסֶד לִמְשִׁיחוֹ לְדָוִד וּלְזַרְעוֹ עַד עוֹלָם:',
            { alreadyClean: true }
          )
          pushText(
            b,
            'עֹשֶׂה שָׁלוֹם בִּמְרוֹמָיו, הוּא יַעֲשֶׂה שָׁלוֹם עָלֵינוּ וְעַל כָּל יִשְׂרָאֵל וְאִמְרוּ אָמֵן:',
            { cond: '!aseret_yemei_teshuva', alreadyClean: true }
          )
          pushText(
            b,
            'עֹשֶׂה הַשָּׁלוֹם בִּמְרוֹמָיו, הוּא יַעֲשֶׂה שָׁלוֹם עָלֵינוּ וְעַל כָּל יִשְׂרָאֵל וְאִמְרוּ אָמֵן:',
            { cond: 'aseret_yemei_teshuva', highlight: true, label: 'עשי״ת', alreadyClean: true }
          )
        } else if (isWholeSmallHalacha(bm[i])) {
          if (plain.length <= 95 && !/אורח|אבי מורי|בעל הבית|אם שכח/.test(plain)) {
            pushNote(b, bm[i], { alreadyClean: false })
          }
        } else {
          pushText(b, bm[i])
        }
      }
      if (yiruIdx >= 0) pushText(b, bm[yiruIdx])
      sb.push({ id: 'harachaman', title: 'הרחמן וסיום', blocks: b })
    }
    prayers.birkat_hamazon = makePrayer('birkat_hamazon', n, 'ברכת המזון', 'berachot', sb)
  }

  // --- berachot (EXACT 4 sections) ---
  {
    const sbe = []
    {
      const b = []
      const me = loadRef('Siddur Sefard, Blessings, Me\'ein Shalosh')
      pushText(b, cleanText(me[2]).replace(/מִפִּרְיוֹ|מִפְּרְיָהּ/g, 'מִפִּרְיָהּ'), { alreadyClean: true })
      pushNote(b, 'למיני מזונות: עַל הַמִּחְיָה וְעַל הַכַּלְכָּלָה')
      pushNote(b, 'ליין: עַל הַגֶּפֶן וְעַל פְּרִי הַגֶּפֶן')
      pushNote(b, 'לפירות שבעת המינים: עַל הָעֵץ וְעַל פְּרִי הָעֵץ')
      pushText(b, cleanText(me[7]).replace(/וְתִגְמֹלֵנוּ/g, 'וְתִגְמְלֵנוּ'), { alreadyClean: true })
      pushText(b, 'וּרְצֵה וְהַחֲלִיצֵנוּ בְּיוֹם הַשַּׁבָּת הַזֶּה:', {
        cond: 'shabbat',
        highlight: true,
        label: 'לשבת',
        alreadyClean: true
      })
      pushText(b, 'וְזָכְרֵנוּ לְטוֹבָה בְּיוֹם רֹאשׁ הַחֹדֶשׁ הַזֶּה:', {
        cond: 'rosh_chodesh',
        highlight: true,
        label: 'לראש חודש',
        alreadyClean: true
      })
      pushText(b, 'וְזָכְרֵנוּ לְטוֹבָה בְּיוֹם הַזִּכָּרוֹן הַזֶּה:', {
        cond: 'rosh_hashanah',
        highlight: true,
        label: 'לראש השנה',
        alreadyClean: true
      })
      pushText(b, 'וְשַׂמְּחֵנוּ בְּיוֹם חַג הַמַּצּוֹת הַזֶּה:', {
        cond: 'pesach',
        highlight: true,
        label: 'לפסח',
        alreadyClean: true
      })
      pushText(b, 'וְשַׂמְּחֵנוּ בְּיוֹם חַג הַשָּׁבֻעוֹת הַזֶּה:', {
        cond: 'shavuot',
        highlight: true,
        label: 'לשבועות',
        alreadyClean: true
      })
      pushText(b, 'וְשַׂמְּחֵנוּ בְּיוֹם חַג הַסֻּכּוֹת הַזֶּה:', {
        cond: 'sukkot',
        highlight: true,
        label: 'לסוכות',
        alreadyClean: true
      })
      pushText(b, 'וְשַׂמְּחֵנוּ בְּיוֹם שְׁמִינִי עֲצֶרֶת הַחַג הַזֶּה:', {
        cond: 'shemini_atzeret',
        highlight: true,
        label: 'לשמיני עצרת',
        alreadyClean: true
      })
      pushText(
        b,
        'כִּי אַתָּה יְהֹוָה טוֹב וּמֵטִיב לַכֹּל, וְנוֹדֶה לְךָ עַל הָאָרֶץ וְעַל מִחְיָתָהּ (ליין: וְעַל פְּרִי גַּפְנָהּ / לפירות: וְעַל פֵּרוֹתֶיהָ). בָּרוּךְ אַתָּה יְהֹוָה עַל הָאָרֶץ וְעַל הַמִּחְיָה וְעַל הַכַּלְכָּלָה (וְעַל פְּרִי גַּפְנָהּ / וְעַל פֵּרוֹתֶיהָ):',
        { alreadyClean: true }
      )
      sbe.push({ id: 'meein_shalosh', title: 'מעין שלוש (על המחיה)', blocks: b })
    }
    {
      const b = []
      const bn = loadRef('Siddur Sefard, Blessings, Borei Nefashot')
      pushNote(b, 'על פירות, ירקות, משקין ושאר מאכלים:')
      pushText(b, bn[2])
      sbe.push({ id: 'borei_nefashot', title: 'בורא נפשות', blocks: b })
    }
    {
      const b = []
      const mb = loadRef('Siddur Sefard, Weekday Shacharit, Morning Blessings')
      pushText(b, mb[1])
      sbe.push({ id: 'asher_yatzar', title: 'אשר יצר', blocks: b })
    }
    {
      const b = []
      const td = loadRef('Siddur Sefard, Blessings, Traveler\'s Prayer')
      const cleanTd = cleanText(td[2])
        .replace(/וְתִסְמְכֵנִי/g, 'וְתִסְמְכֵנוּ')
        .replace(/וְתַחְזִירֵנִי/g, 'וְתַחֲזִירֵנוּ')
        .replace(/תְפִלָה/g, 'תְּפִלָּה')
        .replace(/\[\s*אם דעתו לחזור מיד אומר:\s*([^\]]+)\]/g, '(לדרך חזרה: $1)')
      pushText(b, cleanTd, { alreadyClean: true })
      pushText(b, td[4])
      pushNote(b, 'אומרים ג׳ פעמים:')
      pushText(b, td[14])
      sbe.push({ id: 'tefillat_haderech', title: 'תפילת הדרך', blocks: b })
    }
    prayers.berachot = makePrayer('berachot', n, 'ברכות ותפילות', 'berachot', sbe)
  }

  // --- shema_bedtime ---
  {
    const ss = []
    const ks = loadRef('Siddur Sefard, Bedtime Shema')
    {
      const b = []
      pushText(b, ks[0])
      const cleanMapil = cleanText(ks[1])
        .replace(/וְתַרְגִּ?ילֵנוּ/g, 'וְתַרְגִּילֵנִי')
        .replace(/תַּ?רְגִּ?ילֵנוּ/g, 'תַּרְגִּילֵנִי')
        .replace(/תְּ?בִיאֵנוּ/g, 'תְּבִיאֵנִי')
        .replace(/וְתַצִּ?ילֵנוּ/g, 'וְתַצִּילֵנִי')
        .replace(/חֶלְקֵנוּ/g, 'חֶלְקִי')
        .replace(/עֲבֵירָה/g, 'עֲבֵרָה')
        .replace(/יֵצֶר טוֹב/g, 'יֵצֶר הַטּוֹב')
        .replace(/מִשָּׂטָן וּמִפֶּגַע/g, 'מִשָּׂטָן וּמִפֶּגַע')
        .replace(/וּמֵחֳלָאִים/g, 'וּמֵחֳלָיִם')
        .replace(/בְּמָמוֹנֵנוּ/g, 'בְּמָמוֹנִי')
        .replace(/וָחֳלָאִים/g, 'וָחֳלָיִם')
      pushText(b, cleanMapil, { alreadyClean: true })
      ss.push({ id: 'hamapil', title: 'מחילה והמפיל', blocks: b })
    }
    {
      const b = []
      pushSegments(b, ks.slice(3, 13))
      ss.push({ id: 'shema', title: 'קריאת שמע', blocks: b })
    }
    {
      const b = []
      for (const raw of ks.slice(13)) {
        const fixed = cleanText(raw)
          .replace(/אוּרִיאֶל/g, 'אוּרִיאֵל')
          .replace(/רַאשִׁי/g, 'רֹאשִׁי')
        pushSegments(b, [fixed], { alreadyClean: true })
      }
      ss.push({ id: 'shmirah', title: 'פסוקי שמירה', blocks: b })
    }
    prayers.shema_bedtime = makePrayer('shema_bedtime', n, 'ק״ש על המיטה', 'berachot', ss)
  }

  return prayers
}

// ===========================================================================
// EDOT HAMIZRACH BUILDER
// ===========================================================================

function buildEdot() {
  const n = 'edot_hamizrach'
  const prayers = {}

  function emitEdotAyt(targetSec, ayt, opts = {}) {
    if (ayt.kind === 'edot_chatima') {
      if (ayt.body) pushText(targetSec, ayt.body, { alreadyClean: true })
      pushText(targetSec, ayt.normalChatima, { cond: '!aseret_yemei_teshuva', alreadyClean: true })
      pushText(targetSec, ayt.aytChatima, {
        cond: 'aseret_yemei_teshuva',
        highlight: true,
        label: 'עשי״ת',
        alreadyClean: true
      })
      if (ayt.after) pushText(targetSec, ayt.after, { alreadyClean: true })
      return
    }
    if (ayt.kind === 'edot_insert') {
      let afterTxt = ayt.after || ''
      if (opts.stripTrailingAmen) afterTxt = afterTxt.replace(/\s*אָ?מֵן:?\s*$/, '').trim()
      if (ayt.before) pushText(targetSec, ayt.before, { alreadyClean: true })
      pushText(targetSec, ayt.insert, {
        cond: 'aseret_yemei_teshuva',
        highlight: true,
        label: 'עשי״ת',
        alreadyClean: true
      })
      if (afterTxt) pushText(targetSec, afterTxt, { alreadyClean: true })
    }
  }

  function buildEdotAmidahSections(ref, mode) {
    const arr = loadRef(ref)
    const edotMinchaAm = loadRef('Siddur Edot HaMizrach, Weekday Mincha, Amida')
    const fixFastPrayer = (s) =>
      String(s || '')
        .replace(/מִמֶּנוּ/g, 'מִמֶּנּוּ')
        .replace(/אֶלָא/g, 'אֶלָּא')
        .replace(/וּמִתְכַפֵר/g, 'וּמִתְכַּפֵּר')
        .replace(/שֶׁיְּהֵי/g, 'שֶׁיְּהֵא')
        .replace(/הַמִזְבֵחַ/g, 'הַמִּזְבֵּחַ')
    const emitEdotNachemFallback = (targetSec) => {
      const nachemTxt = cleanText(edotMinchaAm[26] || '').replace(/^בתשעה באב אומרים:?\s*/, '').trim()
      const menachemTxt = cleanText(edotMinchaAm[27] || '').split('\n')[0].replace(/וממשיכים[\s\S]*$/, '').trim()
      if (nachemTxt) {
        pushText(targetSec, nachemTxt, {
          cond: 'tisha_bav',
          highlight: true,
          label: 'נחם (תשעה באב)',
          alreadyClean: true
        })
      }
      if (menachemTxt) {
        pushText(targetSec, menachemTxt, {
          cond: 'tisha_bav',
          highlight: true,
          alreadyClean: true
        })
      }
    }
    const edotSickTxt =
      'יְהִי רָצוֹן מִלְּפָנֶיךָ יְהֹוָה אֱלֹהֵינוּ וֵאלֹהֵי אֲבוֹתֵינוּ שֶׁתִּשְׁלַח רְפוּאָה שְׁלֵמָה לַחוֹלֶה (פלוני/פלונית) בֶּן/בַּת (פלונית), רְפוּאַת הַנֶּפֶשׁ וּרְפוּאַת הַגּוּף, בְּתוֹךְ שְׁאָר חוֹלֵי עַמְּךָ יִשְׂרָאֵל בְּרַחֲמִים:'
    const sec1 = []
    const sec2 = []
    const sec3 = []
    const extras = []
    const kb = []
    const mb = []
    const bkb = []
    let phase = 1
    let seenShemaKolenu = false
    let emittedNachem = false

    for (let i = 1; i < arr.length; i++) {
      const raw = arr[i]
      const cleaned = cleanText(raw)
      if (!cleaned) continue
      const plain = stripNiqqudPlain(cleaned)

      // Stop before trailing Avinu Malkeinu / Yehi Shem / Motzaei Shabbat / Hallel rubric
      if (/^אבינו מלכנו|^הריני מכין עצמי|^ברכי נפשי|^יהי שם יהוה/.test(plain)) break
      if (/^בימים שאין בהם תחנון|^בראש חודש אומרים כאן הלל|^בעשרת ימי תשובה אומרים/.test(plain)) break
      if (
        /^בברכת "מודים" יכרע|^ברכת כהנים$|^סגולה לומר|^נוסח עננו בג|^לשם יחוד|^כשעוקר הכהן|^וכשעומדים הכהנים|^ו?כשמתחיל שליח ציבור|^בתענית ציבור השליח ציבור|^בברכות|^קדושה(?:\s|$)|^(?:בקיץ|בחורף):?$|^הרוצה להתענות תענית יחיד/.test(
          plain
        )
      ) {
        continue
      }
      // Skip Chazan's repetition Aneinu after Goel (individual says Aneinu inside Shomea Tefilah)
      if (/העונה לעמו ישראל בעת צרה/.test(plain) || (!seenShemaKolenu && /^עננו\s/.test(plain))) continue

      if (/^אתה חונן/.test(plain)) phase = 2
      if (/^שמע קולנו/.test(plain)) seenShemaKolenu = true
      if (/^רצה יהוה/.test(plain)) phase = 3

      const ayt = splitAytInline(raw)

      if (phase === 1) {
        if (/^בקיץ: מוריד הטל/.test(plain)) {
          pushText(sec1, 'מוֹרִיד הַטָּל:', { cond: 'morid_hatal', highlight: true, label: 'קיץ', alreadyClean: true })
          pushText(sec1, 'מַשִּׁיב הָרוּחַ וּמוֹרִיד הַגָּשֶׁם:', {
            cond: 'mashiv_haruach',
            highlight: true,
            label: 'חורף',
            alreadyClean: true
          })
        } else if (/נקדישך ונעריצך|כתר יתנו לך/.test(plain)) {
          if (mode !== 'maariv') pushText(kb, cleaned, { cond: 'minyan', alreadyClean: true })
        } else if (ayt && (ayt.kind === 'edot_chatima' || ayt.kind === 'edot_insert')) {
          emitEdotAyt(sec1, ayt)
        } else if (/^זכרנו לחיים|^מי כמוך אב הרחמן/.test(plain)) {
          pushText(sec1, cleaned, { cond: 'aseret_yemei_teshuva', highlight: true, label: 'עשי״ת', alreadyClean: true })
        } else {
          pushSegments(sec1, [raw], { dropSmallNotes: true })
        }
      } else if (phase === 2) {
        if (/^אתה חוננתנו/.test(plain)) {
          if (mode === 'maariv') {
            pushText(sec2, cleaned, { cond: 'motzaei_shabbat', highlight: true, label: 'מוצ״ש', alreadyClean: true })
          }
        } else if (/^בתשעה באב יש אומרים\s*עננו/.test(plain)) {
          if (mode === 'maariv') {
            const tbAneinu = cleaned.replace(/^בתשעה באב יש אומרים:?\s*\n?/, '').trim()
            pushText(sec2, tbAneinu, {
              cond: 'tisha_bav',
              highlight: true,
              label: 'עננו (ליל תשעה באב)',
              alreadyClean: true
            })
          }
        } else if (/^בתענית אומר היחיד עננו/.test(plain)) {
          if (mode !== 'maariv') {
            const individualAneinu = cleaned.replace(/^בתענית אומר היחיד עננו[^\n]*\n?/, '').trim()
            pushText(sec2, individualAneinu, { cond: 'fast_day', highlight: true, label: 'עננו (תענית)', alreadyClean: true })
          }
        } else if (/^עננו אבינו עננו/.test(plain)) {
          if (mode !== 'maariv') {
            pushText(sec2, cleaned, { cond: 'fast_day', highlight: true, label: 'עננו (תענית)', alreadyClean: true })
          }
        } else if (/^רפאנו יהוה ונרפא/.test(plain)) {
          const kiIdx = cleaned.search(hebRe('כי אל רופא'))
          if (kiIdx > 0) {
            pushText(sec2, cleaned.slice(0, kiIdx).trim(), { alreadyClean: true })
            pushText(sec2, edotSickTxt, {
              cond: 'sick_prayer',
              highlight: true,
              label: 'תפילה על החולה',
              alreadyClean: true
            })
            pushText(sec2, cleaned.slice(kiIdx).trim(), { alreadyClean: true })
          } else {
            pushText(sec2, cleaned, { alreadyClean: true })
            pushText(sec2, edotSickTxt, {
              cond: 'sick_prayer',
              highlight: true,
              label: 'תפילה על החולה',
              alreadyClean: true
            })
          }
        } else if (/^ברכנו יהוה אלהינו בכל מעשי ידינו/.test(plain)) {
          pushText(sec2, cleaned, { cond: 'ten_beracha', alreadyClean: true })
        } else if (/^ברך עלינו/.test(plain)) {
          pushText(sec2, cleaned, { cond: 'tal_umatar', highlight: true, label: 'טל ומטר', alreadyClean: true })
        } else if (/^בתשעה באב אומרים:?\s*נחם/.test(plain)) {
          emittedNachem = true
          pushText(sec2, cleaned.replace(/^בתשעה באב אומרים:?\s*/, ''), {
            cond: 'tisha_bav',
            highlight: true,
            label: 'נחם (תשעה באב)',
            alreadyClean: true
          })
        } else if (/^ברוך אתה יהוה,?\s*מנחם ציון/.test(plain)) {
          pushText(sec2, cleaned.split('\n')[0].replace(/וממשיכים[\s\S]*$/, '').trim(), {
            cond: 'tisha_bav',
            highlight: true,
            alreadyClean: true
          })
        } else if (/^ברוך אתה יהוה,?\s*בונה ירושלים/.test(plain)) {
          if (!emittedNachem) {
            emittedNachem = true
            emitEdotNachemFallback(sec2)
          }
          pushText(sec2, cleaned, { cond: '!tisha_bav', alreadyClean: true })
        } else if (/^תשכון בתוך/.test(plain) && /ברוך אתה יהוה,?\s*בונה ירושלים/.test(plain)) {
          const chRe = new RegExp('(' + hebRe('ברוך אתה יהוה').source + ',?\\s*' + hebRe('בונה ירושלים').source + '[\\s\\S]*)$')
          const mCh = cleaned.match(chRe)
          if (mCh) {
            const body = cleaned.slice(0, mCh.index).trim()
            if (body) pushText(sec2, body, { alreadyClean: true })
            if (!emittedNachem) {
              emittedNachem = true
              emitEdotNachemFallback(sec2)
            }
            pushText(sec2, mCh[1].trim(), { cond: '!tisha_bav', alreadyClean: true })
          } else {
            pushSegments(sec2, [raw], { dropSmallNotes: true })
          }
        } else if (ayt && (ayt.kind === 'edot_chatima' || ayt.kind === 'edot_insert')) {
          emitEdotAyt(sec2, ayt)
        } else if (isWholeSmallHalacha(raw)) {
          continue
        } else {
          pushSegments(sec2, [raw], { dropSmallNotes: true })
        }
      } else {
        if (/^בראש חודש ובחול המועד אומרים/.test(plain)) {
          let endJ = i + 1
          while (endJ < arr.length && !stripNiqqudPlain(cleanText(arr[endJ])).startsWith('לרחם בו עלינו')) {
            endJ++
          }
          pushText(
            sec3,
            'אֱלֹהֵינוּ וֵאלֹהֵי אֲבוֹתֵינוּ, יַעֲלֶה וְיָבֹא, וְיַגִּיעַ וְיֵרָאֶה, וְיֵרָצֶה וְיִשָּׁמַע, וְיִפָּקֵד וְיִזָּכֵר זִכְרוֹנֵנוּ וְזִכְרוֹן אֲבוֹתֵינוּ, זִכְרוֹן יְרוּשָׁלַיִם עִירָךְ, וְזִכְרוֹן מָשִׁיחַ בֶּן דָּוִד עַבְדָּךְ, וְזִכְרוֹן כָּל עַמְּךָ בֵּית יִשְׂרָאֵל לְפָנֶיךָ, לִפְלֵיטָה לְטוֹבָה, לְחֵן לְחֶסֶד וּלְרַחֲמִים, לְחַיִּים טוֹבִים וּלְשָׁלוֹם, בְּיוֹם {DAY_PHRASE}, לְרַחֵם בּוֹ עָלֵינוּ וּלְהוֹשִׁיעֵנוּ. זָכְרֵנוּ יְהֹוָה אֱלֹהֵינוּ בּוֹ לְטוֹבָה, וּפָקְדֵנוּ בּוֹ לִבְרָכָה, וְהוֹשִׁיעֵנוּ בּוֹ לְחַיִּים טוֹבִים, בִּדְבַר יְשׁוּעָה וְרַחֲמִים חוּס וְחָנֵּנוּ, וַחֲמוֹל וְרַחֵם עָלֵינוּ, וְהוֹשִׁיעֵנוּ כִּי אֵלֶיךָ עֵינֵינוּ, כִּי אֵל מֶלֶךְ חַנּוּן וְרַחוּם אָתָּה:',
            { cond: 'yaale_veyavo', highlight: true, label: 'יעלה ויבוא', alreadyClean: true }
          )
          i = endJ
        } else if (/^על הנסים/.test(plain)) {
          pushText(sec3, cleaned, { cond: 'chanukah|purim', highlight: true, label: 'על הניסים', alreadyClean: true })
        } else if (/^(?:בחנוכה אומרים:?\s*)?בימי מתתיה/.test(plain)) {
          pushText(sec3, cleaned.replace(/^בחנוכה אומרים:?\s*/, ''), { cond: 'chanukah', highlight: true, label: 'לחנוכה', alreadyClean: true })
        } else if (/^(?:בפורים אומרים:?\s*)?בימי מרדכי/.test(plain)) {
          pushText(sec3, cleaned.replace(/^בפורים אומרים:?\s*/, ''), { cond: 'purim', highlight: true, label: 'לפורים', alreadyClean: true })
        } else if (/^מודים דרבנן:?$/.test(plain)) {
          continue
        } else if (/^מודים דרבנן/.test(plain) || (/מודים אנחנו לך/.test(plain) && /אלהי כל בשר/.test(plain))) {
          if (mode !== 'maariv') pushText(mb, cleaned, { cond: 'minyan', alreadyClean: true })
        } else if (/אם יש יותר מכהן|אשר קדשנו בקד(?:ו)?שתו של אהרן/.test(plain)) {
          const bkCond = mode === 'shacharit' ? 'minyan' : mode === 'mincha' ? 'minyan&fast_day' : null
          if (bkCond) {
            const brIdx = cleaned.search(hebRe('ברוך אתה'))
            if (brIdx >= 0) {
              pushNote(bkb, 'כהנים (כשיש יותר מכהן אחד):', { cond: bkCond })
              const pureBk = cleaned
                .slice(brIdx)
                .replace(/\s*הקהל עונים אמן:?\s*$/g, '')
                .trim()
              pushText(bkb, pureBk, { cond: bkCond, alreadyClean: true })
            }
          }
        } else if (/^אלהינו ואלהי אבותינו,?\s*ברכנו|^יברכך|^יאר |^ישא |^רבון העולמים עשינו/.test(plain)) {
          if (mode === 'shacharit') pushText(bkb, cleaned, { cond: 'minyan', alreadyClean: true })
          else if (mode === 'mincha') pushText(bkb, cleaned, { cond: 'minyan&fast_day', alreadyClean: true })
        } else if (/^ביום תענית יאמר/.test(plain)) {
          if (mode !== 'maariv') {
            pushText(sec3, fixFastPrayer(cleaned.replace(/^ביום תענית יאמר\s*/, '')), {
              cond: 'fast_day',
              highlight: true,
              label: 'תפילת מתענה (תענית)',
              alreadyClean: true
            })
          }
        } else if (ayt && ayt.kind === 'alt_pair') {
          pushAytSplit(sec3, raw)
        } else if (ayt && (ayt.kind === 'edot_chatima' || ayt.kind === 'edot_insert')) {
          emitEdotAyt(sec3, ayt, { stripTrailingAmen: /^שים שלום|^שלום רב/.test(plain) })
        } else if (/^שים שלום|^שלום רב/.test(plain)) {
          pushText(sec3, cleaned.replace(/\s*אָ?מֵן:?\s*$/, ''), { alreadyClean: true })
        } else if (/^עשה שלום/.test(plain)) {
          pushAytSplit(sec3, raw)
        } else if (isWholeSmallHalacha(raw) && !/^יהי רצון.*בית המקדש/.test(plain)) {
          continue
        } else {
          pushSegments(sec3, [fixFastPrayer(cleaned)], { alreadyClean: true })
        }
      }
    }

    if (kb.length > 0) extras.push({ id: 'kedusha', title: 'קדושה (חזרת הש״ץ)', cond: 'minyan', blocks: kb })
    if (mb.length > 0) extras.push({ id: 'modim_derabbanan', title: 'מודים דרבנן', cond: 'minyan', blocks: mb })
    if (bkb.length > 0) {
      extras.push({
        id: 'birkat_kohanim',
        title: mode === 'mincha' ? 'ברכת כהנים (תענית)' : 'ברכת כהנים (חזרת הש״ץ)',
        cond: mode === 'mincha' ? 'minyan&fast_day' : 'minyan',
        blocks: bkb
      })
    }
    if (mode !== 'maariv') pushChazanAneinu(extras, n)
    extras.push({
      id: 'sick_prayer',
      title: 'תפילה על החולה (רפאנו)',
      cond: '!sick_prayer',
      blocks: [{ type: 'text', text: edotSickTxt }]
    })

    return {
      sections: [
        { id: 'avot_gevurot', title: 'אבות, גבורות וקדושה', blocks: sec1 },
        { id: 'middle_berachot', title: 'ברכות אמצעיות', blocks: sec2 },
        { id: 'avodah_hodayah', title: 'רצה, מודים ושלום', blocks: sec3 }
      ],
      extras
    }
  }

  // --- shacharit_1 ---
  {
    const s1 = []
    {
      const b = []
      const ma = loadRef('Siddur Edot HaMizrach, Preparatory Prayers, Modeh Ani')
      const maClean = cleanText(String(ma[3] || '').replace(/<small[^>]*>\s*האשה אומרת:[^<]*<\/small>/g, '')).replace(
        /שֶהֶחֱזַרְתָּ/g,
        'שֶׁהֶחֱזַרְתָּ'
      )
      pushText(b, maClean, { alreadyClean: true })
      const mb = loadRef('Siddur Edot HaMizrach, Preparatory Prayers, Morning Blessings')
      pushSegments(b, [mb[2], mb[4], mb[6]])
      s1.push({ id: 'modeh_asher', title: 'מודה אני ונטילת ידיים', blocks: b })
    }
    {
      const b = []
      const mb = loadRef('Siddur Edot HaMizrach, Preparatory Prayers, Morning Blessings')
      const fixMb = (s) =>
        String(s || '')
          .replace(/הַנוֹתֵן/g, 'הַנּוֹתֵן')
          .replace(/שֶׁתַרְגִּילֵנִי/g, 'שֶׁתַּרְגִּילֵנִי')
          .replace(/לָּךְ/g, 'לָךְ')
      for (let i = 7; i < mb.length; i++) {
        if (i === 16) {
          pushText(b, fixMb(cleanText(mb[i])), { cond: '!tisha_bav&!yom_kippur', alreadyClean: true })
        } else if (i === 19) {
          pushText(b, cleanText(mb[19]).replace(/\s*האשה אומרת:.*$/, '').trim(), { alreadyClean: true })
          pushNote(b, 'נשים אומרות: שֶׁלֹּא עָשַׂנִי גּוֹיָה.')
        } else if (i === 20) {
          pushText(b, cleanText(mb[20]).replace(/\s*האשה אומרת:.*$/, '').trim(), { alreadyClean: true })
          pushNote(b, 'נשים אומרות: שֶׁלֹּא עָשַׂנִי שִׁפְחָה.')
        } else if (i === 15 || i === 21 || i === 23) {
          continue
        } else if (i === 24) {
          pushNote(b, `נשים מברכות (בלי שם ומלכות): ${cleanText(mb[24])}`)
        } else if (!isWholeSmallHalacha(mb[i])) {
          pushSegments(b, [fixMb(cleanText(mb[i]))], { alreadyClean: true })
        }
      }
      s1.push({ id: 'birkot_hashachar', title: 'ברכות השחר', blocks: b })
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Edot HaMizrach, Preparatory Prayers, Torah Blessings').slice(1))
      const mp = loadRef('Siddur Edot HaMizrach, Weekday Shacharit, Morning Prayer')
      pushText(b, cleanText(mp[9]).replace(/לְאִשְׁתוֹ/g, 'לְאִשְׁתּוֹ'), { alreadyClean: true })
      s1.push({ id: 'birkot_hatorah', title: 'ברכות התורה', blocks: b })
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Edot HaMizrach, Weekday Shacharit, Order of Talit').slice(1))
      const tf = loadRef('Siddur Edot HaMizrach, Weekday Shacharit, Order of Tefillin')
      const tf2Parts = String(tf[2] || '').split(/<br\s*\/?>\s*<br\s*\/?>/i)
      pushText(b, tf2Parts[0] || tf[2], { cond: '!shabbat&!yom_tov' })
      if (tf2Parts[1]) {
        const roshPart = cleanText(tf2Parts[1]).replace(/^אם הפסיק[^\n]*\n?/, '').trim()
        if (roshPart) pushNote(b, `אם הפסיק בשיחה בין של יד לשל ראש מברך: ${roshPart}`, { cond: '!shabbat&!yom_tov' })
      }
      pushSegments(b, loadRef('Hosea 2:21-22'), { cond: '!shabbat&!yom_tov' })
      pushSegments(b, loadRef('Exodus 13:1-10'), { cond: '!shabbat&!yom_tov' })
      pushText(b, tf[5], { cond: '!shabbat&!yom_tov' })
      s1.push({ id: 'tallit_tefillin', title: 'טלית ותפילין', blocks: b })
    }
    {
      const b = []
      const mp = loadRef('Siddur Edot HaMizrach, Weekday Shacharit, Morning Prayer')
      pushSegments(b, mp.slice(3, 9), { dropSmallNotes: true })
      pushSegments(b, mp.slice(10, 12), { dropSmallNotes: true })
      pushSegments(b, mp.slice(13, 19), { dropSmallNotes: true })
      pushSegments(b, loadRef('Numbers 28:11-15'), { cond: 'rosh_chodesh', highlight: true, label: 'מוסף ר״ח' })
      s1.push({ id: 'korbanot', title: 'עקידה ופרשת התמיד', blocks: b })
    }
    {
      const b = []
      const inc = loadRef('Siddur Edot HaMizrach, Weekday Shacharit, Incense Offering')
      pushSegments(b, inc.slice(1, 9), { dropSmallNotes: true })
      pushSegments(b, inc.slice(9, 16), { dropSmallNotes: true })
      pushText(b, cleanText(inc[17]).replace(/^בלחש:?\s*/, ''), { alreadyClean: true })
      s1.push({ id: 'pittum_haketoret', title: 'פיטום הקטורת', blocks: b })
    }
    {
      const b = []
      const inc = loadRef('Siddur Edot HaMizrach, Weekday Shacharit, Incense Offering')
      const fixEizehu = (s) =>
        String(s || '')
          .replace(/קָדְשִׁי/g, 'קָדְשֵׁי')
          .replace(/שִׁיְּירֵי|שִׁיְרֵי/g, 'שְׁיָרֵי')
          .replace(/לִפָנִים/g, 'לִפְנִים')
          .replace(/בִּכְלִי שָׁרֵת/g, 'בִּכְלֵי שָׁרֵת')
          .replace(/וְכַן/g, 'וְכֵן')
          .replace(/וְיַכְרִיעַ בְּנֵיהֶם:/g, 'וְיַכְרִיעַ בֵּינֵיהֶם:')
      pushSegments(b, inc.slice(18, 31).map((s) => fixEizehu(cleanText(s))), { alreadyClean: true })
      pushKaddish(b, n, 'derabbanan')
      s1.push({ id: 'eizehu_mekoman', title: 'איזהו מקומן ורבי ישמעאל', blocks: b })
    }
    prayers.shacharit_1 = makePrayer('shacharit_1', n, 'שחרית א׳ • ברכות השחר', 'shacharit', s1, 'shacharit_2', 'פסוקי דזמרה')
  }

  // --- shacharit_2 ---
  {
    const s2 = []
    {
      const b = []
      const hd = loadRef('Siddur Edot HaMizrach, Weekday Shacharit, Hodu')
      pushSegments(b, hd.slice(1, 6), { dropSmallNotes: true })
      pushText(b, `${cleanText(hd[7])} (ב׳ פעמים)`, {
        cond: 'aseret_yemei_teshuva|hoshana_rabbah',
        highlight: true,
        label: 'עשי״ת והוש״ר',
        alreadyClean: true
      })
      pushNote(b, cleanText(hd[8]))
      pushText(b, `${cleanText(hd[9])} (ב׳ פעמים)`, { alreadyClean: true })
      pushSegments(b, hd.slice(10, 12), { dropSmallNotes: true })
      pushText(b, hd[14])
      s2.push({ id: 'hodu', title: 'הודו', blocks: b })
    }
    const pz = loadRef('Siddur Edot HaMizrach, Weekday Shacharit, Pesukei D\'Zimra')
    {
      const b = []
      const p1Parts = String(pz[1]).split(/<br\s*\/?>/i)
      const bsRaw = p1Parts.find((p) => /ברוך שאמר והיה/.test(stripNiqqudPlain(p.replace(/<[^>]+>/g, '')))) || pz[1]
      pushText(b, bsRaw)
      s2.push({ id: 'baruch_sheamar', title: 'ברוך שאמר', blocks: b })
    }
    {
      const b = []
      pushNote(b, 'מזמור לתודה (מדלגים בערב פסח, בחוה״מ פסח ובערב יו״כ):', { cond: '!no_mizmor_letoda' })
      pushText(b, pz[2], { cond: '!no_mizmor_letoda' })
      s2.push({ id: 'mizmor_letoda', title: 'מזמור לתודה', cond: '!no_mizmor_letoda', blocks: b })
    }
    {
      const b = []
      pushSegments(b, pz.slice(3, 13), { dropSmallNotes: true })
      s2.push({ id: 'ashrei_psalms', title: 'יהי כבוד, אשרי והללויה', blocks: b })
    }
    {
      const b = []
      pushSegments(b, pz.slice(13, 18), { dropSmallNotes: true })
      s2.push({ id: 'shirat_hayam', title: 'ויברך דוד ושירת הים', blocks: b })
    }
    {
      const b = []
      pushText(b, pz[18])
      pushText(b, pz[20], { cond: 'aseret_yemei_teshuva', highlight: true, label: 'שיר המעלות (עשי״ת)' })
      pushKaddish(b, n, 'half')
      pushBarchuLines(b, pz.slice(23), 'minyan')
      s2.push({ id: 'yishtabach', title: 'ישתבח וברכו', blocks: b })
    }
    prayers.shacharit_2 = makePrayer('shacharit_2', n, 'שחרית ב׳ • פסוקי דזמרה', 'shacharit', s2, 'shacharit_3', 'ק״ש וברכותיה')
  }

  // --- shacharit_3 ---
  {
    const sh = loadRef('Siddur Edot HaMizrach, Weekday Shacharit, The Shema')
    const s3 = []
    const secB = []
    const secA = []
    const secSh = []
    const secEm = []
    let stage = 0
    let emittedElMelech = false
    for (let i = 1; i < sh.length; i++) {
      const raw = sh[i]
      const rawPlain = stripNiqqudPlain(String(raw || '').replace(/<[^>]+>/g, ''))
      if (/^(?:וחוזר החזן:?\s*)?יהוה אלהיכם אמת:?\s*$/.test(rawPlain)) {
        pushNote(secSh, 'חזן: יְהֹוָה אֱלֹהֵיכֶם אֱמֶת.', { cond: 'minyan' })
        continue
      }
      if (isWholeSmallHalacha(raw)) continue
      const cleaned = cleanText(raw)
        .replace(/אֶל חַי וְקַיָּם/g, 'אֵל חַי וְקַיָּם')
        .replace(/^בלחש:?\s*/, '')
        .replace(/בָּרוּךְ,\s*שֵׁם/, 'בָּרוּךְ שֵׁם')
      if (!cleaned) continue
      const plain = stripNiqqudPlain(cleaned)
      if (/^אהבת עולם/.test(plain)) stage = 1
      else if (/^שמע ישראל|^אל מלך נאמן/.test(plain)) stage = 2
      else if (/^ויציב(?=\s|,|$)|^אמת ויציב/.test(plain)) stage = 3
      if (stage === 0) pushText(secB, cleaned, { alreadyClean: true })
      else if (stage === 1) pushText(secA, cleaned, { alreadyClean: true })
      else if (stage === 2) {
        if (!emittedElMelech && /^שמע ישראל/.test(plain)) {
          emittedElMelech = true
          pushText(secSh, 'אֵל מֶלֶךְ נֶאֱמָן:', { cond: '!minyan', alreadyClean: true })
        }
        pushText(secSh, cleaned, { alreadyClean: true })
      } else pushText(secEm, cleaned, { alreadyClean: true })
    }
    s3.push({ id: 'yotzer_or', title: 'יוצר אור', blocks: secB })
    s3.push({ id: 'ahavat_olam', title: 'אהבת עולם', blocks: secA })
    s3.push({ id: 'shema', title: 'קריאת שמע', blocks: secSh })
    s3.push({ id: 'emet_veyatziv', title: 'אמת ויציב וגאל ישראל', blocks: secEm })
    prayers.shacharit_3 = makePrayer('shacharit_3', n, 'שחרית ג׳ • ק״ש וברכותיה', 'shacharit', s3, 'shacharit_4', 'עמידה')
  }

  // --- shacharit_4 ---
  {
    const am = buildEdotAmidahSections('Siddur Edot HaMizrach, Weekday Shacharit, Amida', 'shacharit')
    prayers.shacharit_4 = makePrayer(
      'shacharit_4',
      n,
      'שחרית ד׳ • עמידה',
      'shacharit',
      am.sections,
      'shacharit_5',
      'תחנון וסיום',
      am.extras
    )
  }

  // --- shacharit_5 ---
  {
    const s5 = []
    const fixVidui = (s) =>
      String(s || '')
        .replace(/אֶל מֶלֶךְ/g, 'אֵל מֶלֶךְ')
        .replace(/לרַצּוֹתְךָ/g, 'לְרַצּוֹתְךָ')
        .replace(/בּבֹשֶׁת/g, 'בְּבֹשֶׁת')
        .replace(/(^|\s)יקַדְּמוּ/g, '$1יְקַדְּמוּ')
        .replace(/מִמָּךָּ/g, 'מִמְּךָ')
        .replace(/וְהושִׁיעֵנוּ/g, 'וְהוֹשִׁיעֵנוּ')
        .replace(/(^|\s)הושִׁיעֵנוּ/g, '$1הוֹשִׁיעֵנוּ')
        .replace(/וְיֵבשׁוּ/g, 'וְיֵבֹשׁוּ')
    {
      const b = []
      const vd = loadRef('Siddur Edot HaMizrach, Weekday Shacharit, Vidui')
      pushSegments(
        b,
        vd.slice(1, 10).filter((s) => !isWholeSmallHalacha(s)).map((s) => fixVidui(cleanText(s))),
        { cond: 'tachanun', alreadyClean: true }
      )
      pushSegments(
        b,
        vd.slice(14, 33).filter((s) => !isWholeSmallHalacha(s)).map((s) => fixVidui(cleanText(s))),
        {
          cond: 'tachanun_long',
          highlight: true,
          label: 'שני וחמישי',
          alreadyClean: true
        }
      )
      pushKaddish(b, n, 'half', 'tachanun&!avinu_malkeinu')
      s5.push({ id: 'tachanun', title: 'וידוי ונפילת אפיים', cond: 'tachanun', blocks: b })
    }
    pushAvinuMalkeinu(s5, n, false)
    pushTorahReading(s5, n)
    {
      const b = []
      pushYehiShem(b, 'no_tachanun&!torah_reading&!hallel_any')
      pushKaddish(b, n, 'half', 'no_tachanun&!torah_reading&!hallel_any')
      const ash = loadRef('Siddur Edot HaMizrach, Weekday Shacharit, Ashrei')
      pushSegments(b, ash.slice(1, 4))
      pushSegments(b, ash.slice(5), { cond: 'lamenatzeach' })
      const uv = loadRef('Siddur Edot HaMizrach, Weekday Shacharit, Uva LeSion')
      pushSegments(b, uv.slice(1, 3))
      pushKaddish(b, n, 'half', 'has_musaf')
      pushKaddish(b, n, 'shalem', '!has_musaf')
      s5.push({ id: 'ashrei_uva', title: 'אשרי ובא לציון', blocks: b })
    }
    {
      const song = loadRef('Siddur Edot HaMizrach, Weekday Shacharit, Song of the Day')
      const s13Parts = String(song[13] || '').split(/<br\s*\/?>\s*<br\s*\/?>/i)
      const hoshienuTail = s13Parts[1] ? cleanText(s13Parts[1]) : ''
      const stripSongIntro = (raw) =>
        cleanText(String(raw || '').replace(/<small[^>]*>\s*מזמור ליום [^<]*<\/small>/gi, ''))
          .replace(/\s*וממשיך\s+הושיענו[\s\S]*$/g, '')
          .trim()
      const dayConfigs = [
        { dow: 'dow_0', title: 'שיר של יום • ראשון', start: 2, end: 4 },
        { dow: 'dow_1', title: 'שיר של יום • שני', start: 4, end: 6 },
        { dow: 'dow_2', title: 'שיר של יום • שלישי', start: 6, end: 8 },
        { dow: 'dow_3', title: 'שיר של יום • רביעי', start: 8, end: 10 },
        { dow: 'dow_4', title: 'שיר של יום • חמישי', start: 10, end: 12 },
        { dow: 'dow_5', title: 'שיר של יום • שישי', start: 12, end: 14, hasTail: true }
      ]
      for (const dc of dayConfigs) {
        const b = []
        const rawSlice = song.slice(dc.start, dc.end)
        for (const r of rawSlice) {
          const cleanedSong = stripSongIntro(r)
          if (cleanedSong) pushText(b, cleanedSong, { alreadyClean: true })
        }
        if (!dc.hasTail && hoshienuTail) pushText(b, hoshienuTail, { alreadyClean: true })
        pushKaddish(b, n, 'yatom')
        s5.push({ id: `shir_${dc.dow}`, title: dc.title, cond: dc.dow, blocks: b })
      }
      {
        const b = []
        pushNote(b, 'בשבת אומרים מזמור שיר ליום השבת (תהילים צ״ב):')
        const ps92 = loadRef('Psalms 92')
        pushText(b, ps92.map((v) => cleanText(v)).join(' '), { alreadyClean: true })
        if (hoshienuTail) pushText(b, hoshienuTail, { alreadyClean: true })
        pushKaddish(b, n, 'yatom')
        s5.push({ id: 'shir_dow_6', title: 'שיר של יום • שבת', cond: 'dow_6', blocks: b })
      }
    }
    {
      const b = []
      const bn = loadRef('Siddur Edot HaMizrach, Rosh Hodesh, Barchi Nafshi')
      pushText(b, bn[2])
      pushKaddish(b, n, 'yatom', 'rosh_chodesh')
      s5.push({ id: 'barchi_nafshi', title: 'ברכי נפשי (ר״ח)', cond: 'rosh_chodesh', blocks: b })
    }
    {
      const b = []
      pushText(b, loadRef('Siddur Edot HaMizrach, Weekday Shacharit, Alenu')[5])
      pushKaddish(b, n, 'yatom', 'ledavid_elul')
      s5.push({ id: 'ledavid', title: 'לדוד ה׳ אורי', cond: 'ledavid_elul', blocks: b })
    }
    pushEinKeloheinuKetoret(s5, n)
    {
      const b = []
      pushSegments(b, loadRef('Siddur Edot HaMizrach, Weekday Shacharit, Alenu').slice(1, 5))
      s5.push({ id: 'aleinu', title: 'עלינו לשבח', blocks: b })
    }
    prayers.shacharit_5 = makePrayer('shacharit_5', n, 'שחרית ה׳ • תחנון וסיום', 'shacharit', s5)
  }

  // --- mincha ---
  {
    const sm = []
    {
      const b = []
      const off = loadRef('Siddur Edot HaMizrach, Weekday Mincha, Offerings')
      pushSegments(b, off.slice(2, 14), { dropSmallNotes: true })
      pushKaddish(b, n, 'half')
      sm.push({ id: 'korbanot_ashrei', title: 'קטורת ואשרי', blocks: b })
    }
    const am = buildEdotAmidahSections('Siddur Edot HaMizrach, Weekday Mincha, Amida', 'mincha')
    sm.push(...am.sections)
    const vid = loadRef('Siddur Edot HaMizrach, Weekday Mincha, Vidui')
    {
      const b = []
      pushSegments(b, vid.slice(1, 10), { cond: 'tachanun', dropSmallNotes: true })
      sm.push({ id: 'tachanun', title: 'וידוי ונפילת אפיים', cond: 'tachanun', blocks: b })
    }
    pushAvinuMalkeinu(sm, n, true)
    {
      const b = []
      pushYehiShem(b, 'no_tachanun')
      pushKaddish(b, n, 'shalem')
      pushText(b, vid[16], { cond: '!erev_shabbat&!fast_day' })
      pushText(b, vid[18], { cond: 'erev_shabbat', highlight: true, label: 'ערב שבת' })
      pushText(b, vid[20], { cond: 'fast_day&!erev_shabbat', highlight: true, label: 'תענית' })
      pushKaddish(b, n, 'yatom')
      sm.push({ id: 'kaddish_mizmor', title: 'קדיש ומזמור של יום', blocks: b })
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Edot HaMizrach, Weekday Mincha, Alenu').slice(1))
      sm.push({ id: 'aleinu', title: 'עלינו לשבח', blocks: b })
    }
    {
      const b = []
      pushText(b, loadRef('Siddur Edot HaMizrach, Weekday Shacharit, Alenu')[5])
      pushKaddish(b, n, 'yatom', 'ledavid_elul')
      sm.push({ id: 'ledavid', title: 'לדוד ה׳ אורי', cond: 'ledavid_elul', blocks: b })
    }
    prayers.mincha = makePrayer('mincha', n, 'תפילת מנחה', 'mincha', sm, null, null, am.extras)
  }

  // --- arvit ---
  {
    const sa = []
    {
      const b = []
      const bar = loadRef('Siddur Edot HaMizrach, Weekday Arvit, Barchu')
      pushText(b, bar[4])
      pushKaddish(b, n, 'half')
      pushText(b, bar[7])
      pushBarchuLines(b, bar.slice(8, 11), 'minyan')
      const sh = loadRef('Siddur Edot HaMizrach, Weekday Arvit, The Shema')
      pushSegments(b, sh.slice(1, 3), { dropSmallNotes: true })
      sa.push({ id: 'barchot_shema', title: 'והוא רחום, ברכו וברכות ק״ש', blocks: b })
    }
    {
      const b = []
      const sh = loadRef('Siddur Edot HaMizrach, Weekday Arvit, The Shema')
      pushText(b, 'אֵל מֶלֶךְ נֶאֱמָן:', { cond: '!minyan', alreadyClean: true })
      pushText(b, sh[4])
      const sh5Clean = cleanText(sh[5])
        .replace(/^בלחש:?\s*/, '')
        .replace(/בָּרוּךְ,\s*שֵּׁם/, 'בָּרוּךְ שֵׁם')
      pushText(b, sh5Clean, { alreadyClean: true })
      pushSegments(b, sh.slice(6, 8), { dropSmallNotes: true })
      const sh8Clean = cleanText(sh[8])
      const chazanIdx = sh8Clean.search(/\s*וחוזר החזן:/)
      if (chazanIdx > 0) {
        pushText(b, sh8Clean.slice(0, chazanIdx).trim(), { alreadyClean: true })
        pushNote(b, 'חזן: יְהֹוָה אֱלֹהֵיכֶם אֱמֶת.', { cond: 'minyan' })
      } else {
        pushText(b, sh8Clean, { alreadyClean: true })
      }
      pushSegments(b, sh.slice(9, 11), { dropSmallNotes: true })
      pushKaddish(b, n, 'half')
      sa.push({ id: 'shema_hashkiveinu', title: 'שמע והשכיבנו', blocks: b })
    }
    const am = buildEdotAmidahSections('Siddur Edot HaMizrach, Weekday Arvit, Amidah', 'maariv')
    sa.push(...am.sections)
    const arAm = loadRef('Siddur Edot HaMizrach, Weekday Arvit, Amidah')
    const fixAramaic = (s) =>
      String(s || '')
        .replace(/קָדִיש(?![ׁ\u05C1])/g, 'קַדִּישׁ')
        .replace(/בִּשְמֵי/g, 'בִּשְׁמֵי')
        .replace(/מֵרוֹמַא/g, 'מְרוֹמָא')
        .replace(/עִלָאַה/g, 'עִלָּאָה')
        .replace(/שְכִינְתֵּהּ/g, 'שְׁכִינְתֵּהּ')
        .replace(/עובַד/g, 'עוֹבַד')
        .replace(/זִיו יִקְרֵיהּ/g, 'זִיו יְקָרֵהּ')
    {
      const b = []
      pushYehiShem(b)
      pushKaddish(b, n, 'half')
      pushSegments(b, arAm.slice(57, 61).map((s) => fixAramaic(cleanText(s))), { alreadyClean: true })
      pushKaddish(b, n, 'shalem')
      sa.push({ id: 'vata_kadosh', title: 'ויהי נועם ואתה קדוש (מוצ״ש)', cond: 'motzaei_shabbat', blocks: b })
    }
    {
      const b = []
      pushYehiShem(b, '!motzaei_shabbat')
      pushKaddish(b, n, 'shalem', '!motzaei_shabbat')
      pushText(b, arAm[66])
      pushKaddish(b, n, 'yatom')
      pushBarchuLines(b, arAm.slice(70, 73), 'minyan')
      pushSegments(b, loadRef('Siddur Edot HaMizrach, Weekday Arvit, Alenu').slice(1, 5))
      sa.push({ id: 'aleinu', title: 'שיר למעלות ועלינו לשבח', blocks: b })
    }
    {
      const b = []
      pushText(b, loadRef('Siddur Edot HaMizrach, Weekday Shacharit, Alenu')[5])
      pushKaddish(b, n, 'yatom', 'ledavid_elul')
      sa.push({ id: 'ledavid', title: 'לדוד ה׳ אורי', cond: 'ledavid_elul', blocks: b })
    }
    {
      const b = []
      const om = loadRef('Siddur Edot HaMizrach, Counting of the Omer')
      pushText(
        b,
        'הִנְנִי מוּכָן וּמְזֻמָּן לְקַיֵּם מִצְוַת עֲשֵׂה שֶׁל סְפִירַת הָעֹמֶר, כְּמוֹ שֶׁכָּתוּב בַּתּוֹרָה: וּסְפַרְתֶּם לָכֶם מִמָּחֳרַת הַשַּׁבָּת מִיּוֹם הֲבִיאֲכֶם אֶת עֹמֶר הַתְּנוּפָה, שֶׁבַע שַׁבָּתוֹת תְּמִימֹת תִּהְיֶינָה:',
        { alreadyClean: true }
      )
      pushText(
        b,
        'בָּרוּךְ אַתָּה יְהֹוָה אֱלֹהֵינוּ מֶלֶךְ הָעוֹלָם, אֲשֶׁר קִדְּשָׁנוּ בְּמִצְוֹתָיו וְצִוָּנוּ עַל סְפִירַת הָעֹמֶר:',
        { alreadyClean: true }
      )
      pushText(b, '{OMER_COUNT}', { highlight: true, label: 'הספירה להיום', alreadyClean: true })
      pushSegments(b, om.slice(151, 160))
      pushText(b, cleanText(om[160]).replace(/^ואומר בלחש:?\s*/, ''), { alreadyClean: true })
      sa.push({ id: 'sefirat_haomer', title: 'ספירת העומר', cond: 'sefirat_haomer', blocks: b })
    }
    prayers.arvit = makePrayer('arvit', n, 'תפילת ערבית', 'arvit', sa, null, null, am.extras)
  }

  // --- hallel ---
  {
    const hl = loadRef('Siddur Edot HaMizrach, Rosh Hodesh, Hallel')
    const sh = []
    {
      const b = []
      pushText(b, cleanText(hl[4]), {
        cond: 'hallel_full',
        highlight: true,
        label: 'ברכת ההלל (הלל שלם)',
        alreadyClean: true
      })
      pushNote(b, 'מנהג עדות המזרח: בראש חודש ובחוה״מ פסח קוראים הלל בדילוג בלא ברכה.', {
        cond: '!hallel_full',
        highlight: true,
        label: 'חצי הלל'
      })
      sh.push({ id: 'beracha', title: 'ברכת ההלל', blocks: b })
    }
    {
      const b = []
      pushSegments(b, hl.slice(5, 7))
      sh.push({ id: 'p113_114', title: 'תהילים קי״ג–קי״ד', blocks: b })
    }
    {
      const b = []
      pushText(b, hl[8], { cond: 'hallel_full', highlight: true, label: 'נאמר בהלל שלם בלבד' })
      pushText(b, hl[9])
      pushText(b, hl[11], { cond: 'hallel_full', highlight: true, label: 'נאמר בהלל שלם בלבד' })
      pushText(b, hl[12])
      sh.push({ id: 'p115_116', title: 'תהילים קט״ו–קט״ז', blocks: b })
    }
    {
      const b = []
      pushSegments(b, hl.slice(13, 23))
      const hl24 = cleanText(hl[24]).replace(/\s*אָ?מֵן:?\s*$/, '').trim()
      const brIdx = hl24.search(hebRe('ברוך אתה'))
      if (brIdx >= 0) {
        pushText(b, hl24.slice(0, brIdx).trim(), { alreadyClean: true })
        pushText(b, hl24.slice(brIdx).trim(), {
          cond: 'hallel_full',
          highlight: true,
          label: 'חתימת ברכה (הלל שלם)',
          alreadyClean: true
        })
      } else {
        pushText(b, hl24, { alreadyClean: true })
      }
      pushKaddish(b, n, 'half', '!has_musaf')
      pushKaddish(b, n, 'shalem', 'has_musaf')
      sh.push({ id: 'p117_118', title: 'תהילים קי״ז–קי״ח ויהללוך', blocks: b })
    }
    prayers.hallel = makePrayer('hallel', n, 'סדר הלל', 'festive', sh)
  }

  // --- musaf_rc ---
  {
    const mu = loadRef('Siddur Edot HaMizrach, Rosh Hodesh, Mussaf')
    const fixMusaf = (s) =>
      String(s || '')
        .replace(/לְבָּנִים/g, 'לְבָנִים')
        .replace(/(^|\s)לכָל(\s)/g, '$1לְכָל$2')
        .replace(/הַמְשֻׁלֶּשֶת/g, 'הַמְשֻׁלֶּשֶׁת')
    const mr = []
    const musafExtras = []
    {
      const b = []
      pushKaddish(b, n, 'half', 'standalone_musaf')
      pushSegments(b, mu.slice(2, 5))
      pushText(b, 'מוֹרִיד הַטָּל:', { cond: 'morid_hatal', highlight: true, label: 'קיץ', alreadyClean: true })
      pushText(b, 'מַשִּׁיב הָרוּחַ וּמוֹרִיד הַגָּשֶׁם:', {
        cond: 'mashiv_haruach',
        highlight: true,
        label: 'חורף',
        alreadyClean: true
      })
      pushText(b, fixMusaf(cleanText(mu[6])), { alreadyClean: true })
      const kb = []
      pushText(kb, fixMusaf(cleanText(mu[7])), { cond: 'minyan', alreadyClean: true })
      musafExtras.push({ id: 'kedusha', title: 'קדושה (מוסף)', cond: 'minyan', blocks: kb })
      pushText(b, fixMusaf(cleanText(mu[8])), { alreadyClean: true })
      mr.push({ id: 'avot_kedusha', title: 'אבות, גבורות וכתר', blocks: b })
    }
    {
      const b = []
      pushSegments(b, mu.slice(9, 12).map((s) => fixMusaf(cleanText(s))), { alreadyClean: true })
      const raw12 = String(mu[12] || '')
      const mLeap = raw12.match(/<small[^>]*>\s*(?:<small[^>]*>)?\s*בשנה מעוברת אומרים:?\s*(?:<\/small>)?([\s\S]*?)<\/small>/i)
      if (mLeap) {
        const before = fixMusaf(cleanText(raw12.slice(0, mLeap.index)))
        const ins = fixMusaf(cleanText(mLeap[1]))
        const after = fixMusaf(cleanText(raw12.slice(mLeap.index + mLeap[0].length)))
        pushText(b, before, { alreadyClean: true })
        pushText(b, ins, { cond: 'leap_before_nisan', highlight: true, label: 'שנה מעוברת', alreadyClean: true })
        pushText(b, after, { alreadyClean: true })
      } else {
        pushText(b, fixMusaf(cleanText(mu[12])), { alreadyClean: true })
      }
      mr.push({ id: 'roshei_chadashim', title: 'ראשי חדשים', blocks: b })
    }
    {
      const b = []
      pushText(b, fixMusaf(cleanText(mu[13])), { alreadyClean: true })
      pushText(b, fixMusaf(cleanText(mu[15])), { alreadyClean: true })
      const mb = []
      pushText(mb, fixMusaf(cleanText(mu[16])), { cond: 'minyan', alreadyClean: true })
      musafExtras.push({ id: 'modim_derabbanan', title: 'מודים דרבנן', cond: 'minyan', blocks: mb })
      pushText(b, fixMusaf(cleanText(mu[18])), { cond: 'chanukah', highlight: true, label: 'על הניסים (חנוכה)', alreadyClean: true })
      pushText(b, fixMusaf(cleanText(mu[19])), { cond: 'chanukah', alreadyClean: true })
      pushText(b, fixMusaf(cleanText(mu[20])), { alreadyClean: true })

      const bkb = []
      for (const rawBlk of mu.slice(24, 34)) {
        const c = fixMusaf(cleanText(rawBlk))
        if (!c) continue
        const p = stripNiqqudPlain(c)
        if (/^(?:חזן|כהנים|קהל|אומר החזן|אומרים הכהנים):?$|^ואומר החזן/.test(p) || (c.length < 30 && /^(?:חזן|כהנים|קהל)/.test(p))) {
          pushNote(bkb, c, { cond: 'minyan' })
        } else {
          pushText(bkb, c, { cond: 'minyan', alreadyClean: true })
        }
      }
      musafExtras.push({ id: 'birkat_kohanim', title: 'ברכת כהנים (חזרת הש״ץ)', cond: 'minyan', blocks: bkb })

      pushText(b, fixMusaf(cleanText(mu[34]).replace(/\s*אָ?מֵן:?\s*$/, '')), { alreadyClean: true })
      pushText(b, fixMusaf(cleanText(mu[35])), { alreadyClean: true })
      pushText(b, fixMusaf(cleanText(mu[36])), { alreadyClean: true })
      pushText(b, fixMusaf(cleanText(mu[38])), { alreadyClean: true })
      pushText(b, fixMusaf(cleanText(mu[39])), { alreadyClean: true })
      pushText(b, fixMusaf(cleanText(mu[40])), { alreadyClean: true })
      pushText(b, fixMusaf(cleanText(mu[42])), { alreadyClean: true })
      pushKaddish(b, n, 'shalem')
      mr.push({ id: 'avodah_shalom', title: 'רצה, מודים ושלום', blocks: b })
    }
    prayers.musaf_rc = makePrayer('musaf_rc', n, 'מוסף לראש חודש', 'festive', mr, null, null, musafExtras)
  }

  // --- birkat_hamazon ---
  {
    const bm = loadRef('Siddur Edot HaMizrach, Post Meal Blessing')
    const sb = []
    {
      const b = []
      pushNote(b, 'שיר שלפני ברכת המזון:')
      pushText(b, bm[2])
      pushText(b, bm[3], { cond: 'tachanun' })
      pushText(b, cleanText(seg('Siddur Ashkenaz, Berachot, Birkat HaMazon', 3)), { cond: 'no_tachanun', alreadyClean: true })
      pushNote(b, 'שלושה שאכלו כאחד חייבים בזימון:')
      pushNote(b, 'המזמן: הַב לָן וְנִבְרִיךְ לְמַלְכָּא עִלָּאָה קַדִּישָׁא. המסובים: שָׁמַיִם.')
      pushText(b, 'בִּרְשׁוּת מַלְכָּא עִלָּאָה קַדִּישָׁא:', { alreadyClean: true })
      pushText(b, 'וּבִרְשׁוּת שַׁבָּת מַלְכְּתָא:', { cond: 'shabbat', highlight: true, label: 'לשבת', alreadyClean: true })
      pushText(b, 'וּבִרְשׁוּת יוֹמָא טָבָא אוּשְׁפִּיזָא קַדִּישָׁא:', { cond: 'yom_tov', highlight: true, label: 'ליום טוב', alreadyClean: true })
      pushText(b, 'וּבִרְשׁוּת שִׁבְעָה אוּשְׁפִּיזִין עִלָּאִין קַדִּישִׁין:', { cond: 'sukkot', highlight: true, label: 'בסוכה', alreadyClean: true })
      pushText(b, 'וּבִרְשׁוּת מוֹרַי וְרַבּוֹתַי וּבִרְשׁוּתְכֶם. נְבָרֵךְ (בעשרה ויותר: אֱלֹהֵינוּ) שֶׁאָכַלְנוּ מִשֶּׁלּוֹ:', { alreadyClean: true })
      pushText(b, bm[12])
      sb.push({ id: 'zimun', title: 'זימון', blocks: b })
    }
    {
      const b = []
      pushText(b, bm[15])
      sb.push({ id: 'hazan', title: 'הזן את הכל', blocks: b })
    }
    {
      const b = []
      pushText(b, bm[16])
      pushText(b, bm[18], { cond: 'chanukah|purim', highlight: true, label: 'על הניסים' })
      pushText(b, cleanText(bm[19]).replace(/^בחנוכה אומרים:?\s*/, ''), { cond: 'chanukah', highlight: true, label: 'לחנוכה', alreadyClean: true })
      pushText(b, cleanText(bm[20]).replace(/^בפורים אומרים:?\s*/, ''), { cond: 'purim', highlight: true, label: 'לפורים', alreadyClean: true })
      pushText(b, bm[21])
      sb.push({ id: 'nodeh', title: 'נודה לך (ברכת הארץ)', blocks: b })
    }
    {
      const b = []
      pushText(b, bm[22])
      pushText(b, bm[24], { cond: 'shabbat', highlight: true, label: 'לשבת' })
      pushText(
        b,
        'אֱלֹהֵינוּ וֵאלֹהֵי אֲבוֹתֵינוּ, יַעֲלֶה וְיָבֹא, וְיַגִּיעַ וְיֵרָאֶה, וְיֵרָצֶה וְיִשָּׁמַע, וְיִפָּקֵד וְיִזָּכֵר זִכְרוֹנֵנוּ וְזִכְרוֹן אֲבוֹתֵינוּ, זִכְרוֹן יְרוּשָׁלַיִם עִירָךְ, וְזִכְרוֹן מָשִׁיחַ בֶּן דָּוִד עַבְדָּךְ, וְזִכְרוֹן כָּל עַמְּךָ בֵּית יִשְׂרָאֵל לְפָנֶיךָ, לִפְלֵיטָה לְטוֹבָה, לְחֵן לְחֶסֶד וּלְרַחֲמִים, לְחַיִּים טוֹבִים וּלְשָׁלוֹם, בְּיוֹם {DAY_PHRASE}, לְרַחֵם בּוֹ עָלֵינוּ וּלְהוֹשִׁיעֵנוּ. זָכְרֵנוּ יְהֹוָה אֱלֹהֵינוּ בּוֹ לְטוֹבָה, וּפָקְדֵנוּ בּוֹ לִבְרָכָה, וְהוֹשִׁיעֵנוּ בּוֹ לְחַיִּים טוֹבִים, בִּדְבַר יְשׁוּעָה וְרַחֲמִים חוּס וְחָנֵּנוּ, וַחֲמוֹל וְרַחֵם עָלֵינוּ, וְהוֹשִׁיעֵנוּ כִּי אֵלֶיךָ עֵינֵינוּ, כִּי אֵל מֶלֶךְ חַנּוּן וְרַחוּם אָתָּה:',
        { cond: 'yaale_veyavo', highlight: true, label: 'יעלה ויבוא', alreadyClean: true }
      )
      pushText(b, bm[34])
      sb.push({ id: 'boneh', title: 'בונה ירושלים', blocks: b })
    }
    {
      const b = []
      pushText(b, cleanText(bm[41]).replace(/\s*יענו אמן\.?\s*$/, '').trim(), { alreadyClean: true })
      sb.push({ id: 'hatov', title: 'הטוב והמטיב', blocks: b })
    }
    {
      const b = []
      pushSegments(b, bm.slice(42, 43))
      pushText(b, bm[44], { cond: 'shabbat', highlight: true, label: 'לשבת' })
      pushText(b, bm[46], { cond: 'rosh_chodesh', highlight: true, label: 'לראש חודש' })
      pushText(b, bm[48], { cond: 'rosh_hashanah', highlight: true, label: 'לראש השנה' })
      pushText(b, bm[50], { cond: 'sukkot', highlight: true, label: 'לסוכות' })
      pushText(b, bm[52], { cond: 'yom_tov|pesach|sukkot', highlight: true, label: 'למועדים' })
      pushText(b, bm[54], { cond: 'yom_tov|rosh_hashanah', highlight: true, label: 'ליום טוב' })
      pushText(b, bm[55])
      pushText(b, bm[57])
      const migdolReplaced = String(bm[58] || '').replace(
        /מַגְדִּיל\s*\(<small[^>]*>[^<]*<\/small>\s*מִגְדּ֖?וֹל\)/,
        '{MIGDOL}'
      )
      pushText(b, migdolReplaced)
      sb.push({ id: 'harachaman', title: 'הרחמן וסיום', blocks: b })
    }
    prayers.birkat_hamazon = makePrayer('birkat_hamazon', n, 'ברכת המזון', 'berachot', sb)
  }

  // --- berachot (EXACT 4 sections) ---
  {
    const sbe = []
    {
      const b = []
      const al = loadRef('Siddur Edot HaMizrach, Al Hamihya')
      pushText(b, al[1])
      pushNote(b, 'למזונות: עַל הַמִּחְיָה וְעַל הַכַּלְכָּלָה')
      pushNote(b, 'ליין: וְעַל הַגֶּפֶן וְעַל פְּרִי הַגֶּפֶן')
      pushNote(b, 'לפירות ז׳ המינים: וְעַל הָעֵץ וְעַל פְּרִי הָעֵץ')
      pushText(b, al[5])
      const stripMeLabel = (rawSeg) =>
        cleanText(rawSeg)
          .replace(/^(?:בשבת|בראש[־ ]חודש|בראש[־ ]השנה|בפסח|בשבועות|בסוכות|בשמיני עצרת)\s+/, '')
          .trim()
      const cleanAlHoliday = (rawSeg, addChagForSukkot = false) => {
        let s = String(rawSeg || '').replace(/<small[^>]*>\s*ביום טוב:?\s*<\/small>\s*טוֹב\s*/g, '')
        s = stripMeLabel(s)
        if (addChagForSukkot) s = s.replace(/בְּיוֹם הַסֻּכּוֹת/, 'בְּיוֹם חַג הַסֻּכּוֹת')
        return s.replace(/\s{2,}/g, ' ').trim()
      }
      const cleanAlYomTov = (rawSeg, addChagForSukkot = false) => {
        let s = String(rawSeg || '').replace(/<small[^>]*>\s*ביום טוב:?\s*<\/small>/g, '')
        s = stripMeLabel(s)
        if (addChagForSukkot) s = s.replace(/בְּיוֹם הַסֻּכּוֹת/, 'בְּיוֹם חַג הַסֻּכּוֹת')
        return s.replace(/\s{2,}/g, ' ').trim()
      }
      pushText(b, stripMeLabel(al[6]), { cond: 'shabbat', highlight: true, label: 'לשבת', alreadyClean: true })
      pushText(b, stripMeLabel(al[7]), { cond: 'rosh_chodesh', highlight: true, label: 'לראש חודש', alreadyClean: true })
      pushText(b, stripMeLabel(al[8]), { cond: 'rosh_hashanah', highlight: true, label: 'לראש השנה', alreadyClean: true })
      pushText(b, cleanAlHoliday(al[9], false), { cond: 'pesach&!yom_tov', highlight: true, label: 'לפסח (חוה״מ)', alreadyClean: true })
      pushText(b, cleanAlYomTov(al[9], false), { cond: 'pesach&yom_tov', highlight: true, label: 'לפסח (יו״ט)', alreadyClean: true })
      pushText(b, stripMeLabel(al[10]), { cond: 'shavuot', highlight: true, label: 'לשבועות', alreadyClean: true })
      pushText(b, cleanAlHoliday(al[11], true), { cond: 'sukkot&!yom_tov', highlight: true, label: 'לסוכות (חוה״מ)', alreadyClean: true })
      pushText(b, cleanAlYomTov(al[11], true), { cond: 'sukkot&yom_tov', highlight: true, label: 'לסוכות (יו״ט)', alreadyClean: true })
      pushText(b, stripMeLabel(al[12]), { cond: 'shemini_atzeret', highlight: true, label: 'לשמיני עצרת', alreadyClean: true })
      pushText(
        b,
        'כִּי אַתָּה טוֹב וּמֵטִיב לַכֹּל, וְנוֹדֶה לְךָ עַל הָאָרֶץ וְעַל מִחְיָתָהּ וְעַל כַּלְכָּלָתָהּ (ליין: פְּרִי גַּפְנָהּ / לפירות: פֵּרוֹתֶיהָ). בָּרוּךְ אַתָּה יְהֹוָה עַל הָאָרֶץ וְעַל הַמִּחְיָה וְעַל הַכַּלְכָּלָה (וְעַל פְּרִי גַּפְנָהּ / וְעַל פֵּרוֹתֶיהָ):',
        { alreadyClean: true }
      )
      sbe.push({ id: 'meein_shalosh', title: 'מעין שלוש (על המחיה)', blocks: b })
    }
    {
      const b = []
      const enj = loadRef('Siddur Edot HaMizrach, Blessings on Enjoyments')
      pushNote(b, 'על פירות, ירקות, משקין ושאר מאכלים:')
      pushText(b, enj[12])
      sbe.push({ id: 'borei_nefashot', title: 'בורא נפשות', blocks: b })
    }
    {
      const b = []
      const mb = loadRef('Siddur Edot HaMizrach, Preparatory Prayers, Morning Blessings')
      pushText(b, mb[4])
      sbe.push({ id: 'asher_yatzar', title: 'אשר יצר', blocks: b })
    }
    {
      const b = []
      const td = loadRef('Siddur Edot HaMizrach, Assorted Blessings and Prayers, Traveler\'s Prayer')
      pushSegments(b, td.slice(1), { dropSmallNotes: true })
      sbe.push({ id: 'tefillat_haderech', title: 'תפילת הדרך', blocks: b })
    }
    prayers.berachot = makePrayer('berachot', n, 'ברכות ותפילות', 'berachot', sbe)
  }

  // --- shema_bedtime ---
  {
    const ss = []
    const ks = loadRef('Siddur Edot HaMizrach, Bedtime Shema')
    {
      const b = []
      pushText(b, ks[4])
      pushText(b, ks[6])
      ss.push({ id: 'hamapil', title: 'מחילה והמפיל', blocks: b })
    }
    {
      const b = []
      pushSegments(b, ks.slice(8, 14), { dropSmallNotes: true })
      ss.push({ id: 'shema', title: 'קריאת שמע', blocks: b })
    }
    {
      const b = []
      pushSegments(b, ks.slice(14, 18), { dropSmallNotes: true })
      pushText(b, ks[19], { cond: 'tachanun&!motzaei_shabbat', highlight: true, label: 'וידוי' })
      pushSegments(b, ks.slice(21, 28), { dropSmallNotes: true })
      pushText(b, cleanText(ks[28]).replace(/^בלחש:?\s*/, ''), { alreadyClean: true })
      pushSegments(b, ks.slice(29), { dropSmallNotes: true })
      ss.push({ id: 'shmirah', title: 'פסוקי שמירה', blocks: b })
    }
    prayers.shema_bedtime = makePrayer('shema_bedtime', n, 'ק״ש על המיטה', 'berachot', ss)
  }

  return prayers
}

// ---------------------------------------------------------------------------
// 4. DavidLibre TTF Cmap Validator + Output Writer
// ---------------------------------------------------------------------------

function readTtfCmap(ttfPath) {
  const buf = fs.readFileSync(ttfPath)
  const numTables = buf.readUInt16BE(4)
  let cmapOffset = -1
  for (let i = 0; i < numTables; i++) {
    const tag = buf.toString('ascii', 12 + i * 16, 16 + i * 16)
    if (tag === 'cmap') {
      cmapOffset = buf.readUInt32BE(20 + i * 16)
      break
    }
  }
  if (cmapOffset < 0) throw new Error('cmap table not found in TTF')
  const numSub = buf.readUInt16BE(cmapOffset + 2)
  const codepoints = new Set()
  for (let i = 0; i < numSub; i++) {
    const subOff = cmapOffset + buf.readUInt32BE(cmapOffset + 4 + i * 8 + 4)
    const fmt = buf.readUInt16BE(subOff)
    if (fmt === 4) {
      const segCount = buf.readUInt16BE(subOff + 6) / 2
      for (let s = 0; s < segCount; s++) {
        const endCode = buf.readUInt16BE(subOff + 14 + s * 2)
        const startCode = buf.readUInt16BE(subOff + 16 + 2 * segCount + s * 2)
        if (startCode !== 0xffff) {
          for (let cp = startCode; cp <= endCode; cp++) codepoints.add(cp)
        }
      }
    } else if (fmt === 12) {
      const nGroups = buf.readUInt32BE(subOff + 12)
      for (let g = 0; g < nGroups; g++) {
        const startChar = buf.readUInt32BE(subOff + 16 + g * 12)
        const endChar = buf.readUInt32BE(subOff + 20 + g * 12)
        for (let cp = startChar; cp <= endChar; cp++) codepoints.add(cp)
      }
    }
  }
  return codepoints
}

function main() {
  const fontCmaps = TTF_PATHS.map((p) => ({ name: path.basename(p), cmap: readTtfCmap(p) }))
  const missingGlyphs = new Map()

  const builders = {
    ashkenaz: buildAshkenaz(),
    sfard: buildSefard(),
    edot_hamizrach: buildEdot()
  }

  let totalFiles = 0
  let totalBytes = 0
  let maxBlockLen = 0
  let maxBlockWhere = ''
  let maxBlockBytes = 0
  let maxBlockBytesWhere = ''

  const sectionsDir = path.join(OUT_DIR, 's')
  fs.mkdirSync(OUT_DIR, { recursive: true })
  for (const entry of fs.readdirSync(OUT_DIR)) {
    if (entry.endsWith('.json')) {
      fs.unlinkSync(path.join(OUT_DIR, entry))
    }
  }
  fs.rmSync(sectionsDir, { recursive: true, force: true })
  fs.mkdirSync(sectionsDir, { recursive: true })

  let totalManifests = 0
  let totalManifestBytes = 0
  let totalSectionFiles = 0
  let totalSectionBytes = 0

  for (const [nusach, map] of Object.entries(builders)) {
    const prefix = NUSACH_PREFIX[nusach] || nusach
    const manifestPrayers = {}

    for (const [id, prayer] of Object.entries(map)) {
      if (!prayer.sections || prayer.sections.length === 0) {
        throw new Error(`Empty sections in ${nusach}/${id}`)
      }
      const allGroups = [...prayer.sections, ...(prayer.amidahExtras || [])]
      for (const sec of allGroups) {
        if (!sec.blocks || sec.blocks.length === 0) {
          throw new Error(`Empty blocks in ${nusach}/${id} section ${sec.id}`)
        }
        for (const blk of sec.blocks) {
          if (!blk.text) throw new Error(`Empty block text in ${nusach}/${id} section ${sec.id}`)
          if (blk.text.length > MAX_BLOCK_LEN) {
            throw new Error(`Block too long (${blk.text.length} > ${MAX_BLOCK_LEN}) in ${nusach}/${id}/${sec.id}`)
          }
          const byteLen = Buffer.byteLength(blk.text, 'utf8')
          if (byteLen > MAX_BLOCK_BYTES) {
            throw new Error(`Block too many UTF-8 bytes (${byteLen} > ${MAX_BLOCK_BYTES}) in ${nusach}/${id}/${sec.id}`)
          }
          if (/<[^>]+>/.test(blk.text)) {
            throw new Error(`Stray HTML tag in ${nusach}/${id}/${sec.id}: ${blk.text.slice(0, 60)}`)
          }
          if (blk.text.length > maxBlockLen) {
            maxBlockLen = blk.text.length
            maxBlockWhere = `${nusach}/${id}/${sec.id}`
          }
          if (byteLen > maxBlockBytes) {
            maxBlockBytes = byteLen
            maxBlockBytesWhere = `${nusach}/${id}/${sec.id}`
          }
          const checkStr = blk.text.replace(/\{(?:DAY_PHRASE|MIGDOL|OMER_COUNT)\}/g, '')
          for (const ch of checkStr) {
            const cp = ch.codePointAt(0)
            if (cp === 0x0a || cp === 0x0d || cp === 0x20) continue
            for (const f of fontCmaps) {
              if (!f.cmap.has(cp)) {
                const key = `${f.name}|${cp}`
                missingGlyphs.set(key, (missingGlyphs.get(key) || 0) + 1)
              }
            }
          }
        }
      }

      const hasExtras = Array.isArray(prayer.amidahExtras) && prayer.amidahExtras.length > 0
      let extrasTargetIdx = -1
      if (hasExtras) {
        extrasTargetIdx = prayer.sections.findIndex(
          (sec) => sec.id === 'avot_gevurot' || sec.id === 'avot_kedusha'
        )
        if (extrasTargetIdx === -1) {
          throw new Error(`No avot_gevurot/avot_kedusha target for amidahExtras in ${nusach}/${id}`)
        }
      }

      const seenSecIds = new Set()
      const sectionMetas = []

      for (let s = 0; s < prayer.sections.length; s++) {
        const sec = prayer.sections[s]
        if (seenSecIds.has(sec.id)) {
          throw new Error(`Duplicate section id "${sec.id}" in ${nusach}/${id}`)
        }
        seenSecIds.add(sec.id)

        const fileName = `${prefix}_${id}__${sec.id}.json`
        const secPayload = {
          id: sec.id,
          title: sec.title,
          ...(sec.cond ? { cond: sec.cond } : {}),
          blocks: sec.blocks,
          ...(s === extrasTargetIdx ? { amidahExtras: prayer.amidahExtras } : {})
        }
        const secJson = JSON.stringify(secPayload)
        fs.writeFileSync(path.join(sectionsDir, fileName), secJson, 'utf8')
        totalSectionFiles += 1
        totalSectionBytes += Buffer.byteLength(secJson, 'utf8')

        const hasUncondBlock = sec.blocks.some((b) => !b.cond)
        const activeConds = hasUncondBlock
          ? null
          : Array.from(new Set(sec.blocks.map((b) => b.cond).filter(Boolean)))

        let hasUncondHl = false
        const hlCondSet = new Set()
        for (const b of sec.blocks) {
          if (!b.highlight) continue
          if (!b.cond) hasUncondHl = true
          else hlCondSet.add(b.cond)
        }
        const hlConds = hasUncondHl
          ? ['*']
          : hlCondSet.size > 0
            ? Array.from(hlCondSet)
            : null

        const meta = {
          id: sec.id,
          title: sec.title
        }
        if (sec.cond) meta.cond = sec.cond
        if (activeConds) meta.activeConds = activeConds
        if (hlConds) meta.hlConds = hlConds
        sectionMetas.push(meta)
      }

      manifestPrayers[id] = {
        id,
        title: prayer.title || '',
        group: prayer.group || '',
        sections: sectionMetas
      }
    }

    const manifest = { nusach, prayers: manifestPrayers }
    const manifestJson = JSON.stringify(manifest)
    fs.writeFileSync(path.join(OUT_DIR, `m_${prefix}.json`), manifestJson, 'utf8')
    totalManifests += 1
    totalManifestBytes += Buffer.byteLength(manifestJson, 'utf8')
  }

  totalFiles = totalManifests + totalSectionFiles
  totalBytes = totalManifestBytes + totalSectionBytes

  if (missingGlyphs.size > 0) {
    console.error('ERROR: Characters missing from embedded TTF fonts:')
    for (const [key, cnt] of missingGlyphs.entries()) {
      const [fname, cpStr] = key.split('|')
      const cp = Number(cpStr)
      console.error(`  ${fname}: U+${cp.toString(16).toUpperCase().padStart(4, '0')} x${cnt}`)
    }
    process.exit(1)
  }

  console.log(
    `Generated ${totalManifests} manifests (${(totalManifestBytes / 1024).toFixed(1)} KB) + ${totalSectionFiles} section JSON files (${(totalSectionBytes / 1024).toFixed(1)} KB) = ${totalFiles} files (${(totalBytes / 1024).toFixed(1)} KB total).`
  )
  console.log(`Max block length: ${maxBlockLen} UTF-16 chars (${maxBlockWhere})`)
  console.log(`Max block size: ${maxBlockBytes} UTF-8 bytes (${maxBlockBytesWhere})`)
  console.log(`All ${fontCmaps.length} TTF fonts glyph coverage: 100% PASS (0 missing glyphs).`)
}

main()
