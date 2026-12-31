import { createWidget, widget, align, text_style, prop } from '@zos/ui'
import { setScrollMode, SCROLL_MODE_FREE, scrollTo, getScrollTop } from '@zos/page'
import { replace, back } from '@zos/router'
import { px } from '@zos/utils'
import { CITIES, getCityCoords } from '../utils/zmanim'
import { NUSACH_LIST, NUSACH_LABELS } from '../utils/prayer-loader'
import { FONT_LIST, getFontAssetPath, getFontLabel } from '../utils/fonts'
import { reverseHebrewVisual } from '../utils/text-format'
import { loadSettings, updateSetting } from '../utils/settings'
import { APP_VERSION, THEME_LIST, getTheme } from '../utils/theme'

const TEXT_SIZES = [28, 34, 40]
const PURIM_DAYS = ['14', '15', 'both']
const OVERRIDES = [
  'auto',
  'weekday',
  'rosh_chodesh',
  'chanukah',
  'purim',
  'fast_day',
  'aseret_yemei_teshuva',
  'shabbat'
]
const PRESET_CITIES = CITIES.filter((c) => c.id !== 'gps')

function parseParams(raw) {
  if (!raw) return {}
  if (typeof raw === 'object') return raw
  try {
    return JSON.parse(raw)
  } catch (e) {
    return {}
  }
}

function uiLabel(str, settings, maxChars) {
  if (settings && settings.rtlMode === 'visual') {
    return reverseHebrewVisual(str, maxChars || 24)
  }
  return str
}

function cycleArray(arr, current) {
  const idx = arr.indexOf(current)
  return arr[(idx + 1) % arr.length]
}

function getOverrideLabel(mode) {
  const map = {
    auto: 'אוטומטי',
    weekday: 'חול',
    rosh_chodesh: 'ר״ח',
    chanukah: 'חנוכה',
    purim: 'פורים',
    fast_day: 'תענית',
    aseret_yemei_teshuva: 'עשי״ת',
    shabbat: 'שבת'
  }
  return map[mode] || 'אוטומטי'
}

function getPurimDayLabel(day) {
  if (day === '15') return 'ט״ו (מוקפים)'
  if (day === 'both') return 'י״ד וט״ו'
  return 'י״ד (פרזים)'
}

Page({
  onInit(params) {
    const parsed = parseParams(params)
    this.returnPrayer =
      typeof parsed.returnPrayer === 'string' && parsed.returnPrayer
        ? parsed.returnPrayer
        : null
    this.returnSection =
      typeof parsed.returnSection === 'number' ? parsed.returnSection : null
    this.returnSectionId =
      typeof parsed.returnSectionId === 'string' ? parsed.returnSectionId : ''
    this.returnSectionOffsetY =
      typeof parsed.returnSectionOffsetY === 'number' && parsed.returnSectionOffsetY > 0
        ? parsed.returnSectionOffsetY
        : 0
    this.returnScrollY =
      typeof parsed.returnScrollY === 'number' && parsed.returnScrollY > 0
        ? parsed.returnScrollY
        : 0
    this.initialScrollY =
      typeof parsed.scrollY === 'number' && parsed.scrollY > 0 ? parsed.scrollY : 0
    this.scrollTimer = null
  },

  build() {
    let settings = loadSettings()
    const theme = getTheme(settings.theme)
    const fontProp = getFontAssetPath(settings.font)

    setScrollMode({ mode: SCROLL_MODE_FREE })

    const drawQueue = []
    drawQueue.push(() => createWidget(widget.PAGE_SCROLLBAR, {}))

    const headerProps = {
      x: px(96),
      y: px(46),
      w: px(288),
      h: px(42),
      color: theme.accent,
      text_size: px(30),
      align_h: align.CENTER_H,
      align_v: align.CENTER_V,
      text_style: text_style.ELLIPSIS,
      text: uiLabel('הגדרות תצוגה', settings, 18)
    }
    if (fontProp) headerProps.font = fontProp
    drawQueue.push(() => createWidget(widget.TEXT, headerProps))

    let cursorY = 104

    const addToggleButton = (getLabel, onToggle) => {
      const btnY = cursorY
      let btn = null
      const btnOpts = {
        x: px(56),
        y: px(btnY),
        w: px(368),
        h: px(68),
        radius: px(34),
        normal_color: theme.btn,
        press_color: theme.btnPress,
        color: theme.text,
        text_size: px(25),
        text: uiLabel(getLabel(settings), settings, 26),
        click_func: () => {
          settings = onToggle(settings)
          if (btn) {
            btn.setProperty(prop.MORE, {
              x: px(56),
              y: px(btnY),
              w: px(368),
              h: px(68),
              text: uiLabel(getLabel(settings), settings, 26)
            })
          }
        }
      }
      if (fontProp) btnOpts.font = fontProp
      drawQueue.push(() => {
        btn = createWidget(widget.BUTTON, btnOpts)
      })
      cursorY += 80
    }

    // 1. Nusach
    addToggleButton(
      (s) => `נוסח: ${NUSACH_LABELS[s.nusach] || 'אשכנז'}`,
      (s) => updateSetting('nusach', cycleArray(NUSACH_LIST, s.nusach))
    )

    // 2. City for Zmanim
    addToggleButton(
      (s) => `עיר: ${getCityCoords(s).name}`,
      (s) => {
        const ids = PRESET_CITIES.map((c) => c.id)
        const nextId = cycleArray(ids, s.city === 'gps' ? ids[0] : s.city)
        return updateSetting('city', nextId)
      }
    )

    // 3. Niqqud
    addToggleButton(
      (s) => `ניקוד: ${s.niqqud ? 'פעיל' : 'כבוי'}`,
      (s) => updateSetting('niqqud', !s.niqqud)
    )

    // 4. Font
    addToggleButton(
      (s) => `גופן: ${getFontLabel(s.font)}`,
      (s) => updateSetting('font', cycleArray(FONT_LIST, s.font))
    )

    // 5. Text size
    addToggleButton(
      (s) => `גודל כתב: ${s.textSize}`,
      (s) => updateSetting('textSize', cycleArray(TEXT_SIZES, s.textSize))
    )

    // 6. Display Theme (live reload preserving scrollY)
    const themeBtnOpts = {
      x: px(56),
      y: px(cursorY),
      w: px(368),
      h: px(68),
      radius: px(34),
      normal_color: theme.btn,
      press_color: theme.btnPress,
      color: theme.text,
      text_size: px(25),
      text: uiLabel(`מצב תצוגה: ${settings.theme === 'light' ? 'בהיר' : 'כהה'}`, settings, 26),
      click_func: () => {
        let curY = 0
        try {
          curY = Math.round(Math.abs(getScrollTop() || 0))
        } catch (e) {}
        updateSetting('theme', cycleArray(THEME_LIST, settings.theme))
        replace({
          url: 'page/settings',
          params: JSON.stringify({
            returnPrayer: this.returnPrayer,
            returnSection: this.returnSection,
            returnSectionId: this.returnSectionId,
            returnSectionOffsetY: this.returnSectionOffsetY,
            returnScrollY: this.returnScrollY,
            scrollY: curY
          })
        })
      }
    }
    if (fontProp) themeBtnOpts.font = fontProp
    drawQueue.push(() => createWidget(widget.BUTTON, themeBtnOpts))
    cursorY += 80

    // 7. Praying with Minyan
    addToggleButton(
      (s) => `תפילה במניין: ${s.minyan ? 'כן' : 'לא'}`,
      (s) => updateSetting('minyan', !s.minyan)
    )

    // 8. Prayer for the Sick
    addToggleButton(
      (s) => `ברכה על החולים: ${s.sickPrayer ? 'פעיל' : 'כבוי'}`,
      (s) => updateSetting('sickPrayer', !s.sickPrayer)
    )

    // 9. Purim observance day
    addToggleButton(
      (s) => `פורים: ${getPurimDayLabel(s.purimDay)}`,
      (s) => updateSetting('purimDay', cycleArray(PURIM_DAYS, s.purimDay || '14'))
    )

    // 10. Additions override
    addToggleButton(
      (s) => `הוספות: ${getOverrideLabel(s.override)}`,
      (s) => updateSetting('override', cycleArray(OVERRIDES, s.override))
    )

    // 11. Keep awake
    addToggleButton(
      (s) => `מסך דלוק: ${s.keepAwake ? 'פעיל' : 'כבוי'}`,
      (s) => updateSetting('keepAwake', !s.keepAwake)
    )

    // 12. RTL mode
    addToggleButton(
      (s) => `כיוון טקסט: ${s.rtlMode === 'visual' ? 'היפוך' : 'טבעי'}`,
      (s) => updateSetting('rtlMode', s.rtlMode === 'native' ? 'visual' : 'native')
    )

    cursorY += 8

    // Back button
    const backBtnOpts = {
      x: px(72),
      y: px(cursorY),
      w: px(336),
      h: px(72),
      radius: px(36),
      normal_color: theme.accentBtn,
      press_color: theme.accentPress,
      color: theme.accentBtnText,
      text_size: px(28),
      text: uiLabel('חזור', settings, 14),
      click_func: () => {
        if (this.returnPrayer) {
          const params = {
            prayer: this.returnPrayer,
            section: typeof this.returnSection === 'number' ? this.returnSection : 0
          }
          if (this.returnSectionId) {
            params.sectionId = this.returnSectionId
          }
          if (this.returnSectionOffsetY > 0) {
            params.sectionOffsetY = this.returnSectionOffsetY
          }
          if (this.returnScrollY > 0) {
            params.scrollY = this.returnScrollY
          }
          replace({
            url: 'page/reader',
            params: JSON.stringify(params)
          })
        } else {
          back()
        }
      }
    }
    if (fontProp) backBtnOpts.font = fontProp
    drawQueue.push(() => createWidget(widget.BUTTON, backBtnOpts))
    cursorY += 80

    // Version footer
    const verProps = {
      x: px(96),
      y: px(cursorY),
      w: px(288),
      h: px(30),
      color: theme.muted,
      text_size: px(18),
      align_h: align.CENTER_H,
      align_v: align.CENTER_V,
      text_style: text_style.ELLIPSIS,
      text: uiLabel(`גרסה ${APP_VERSION}`, settings, 20)
    }
    if (fontProp) verProps.font = fontProp
    drawQueue.push(() => createWidget(widget.TEXT, verProps))
    cursorY += 36

    if (theme.isLight) {
      createWidget(widget.FILL_RECT, {
        x: 0,
        y: px(-480),
        w: px(480),
        h: px(cursorY + 600),
        color: theme.bg
      })
    }

    for (let d = 0; d < drawQueue.length; d++) {
      drawQueue[d]()
    }

    // Bottom circular bezel spacer
    createWidget(widget.FILL_RECT, {
      x: px(200),
      y: px(cursorY),
      w: px(80),
      h: px(96),
      color: theme.bg
    })

    if (this.initialScrollY > 0) {
      const targetPx = -Math.abs(px(this.initialScrollY))
      try {
        scrollTo({ y: targetPx })
      } catch (e) {}
      this.scrollTimer = setTimeout(() => {
        try {
          scrollTo({ y: targetPx })
        } catch (e) {}
      }, 60)
    }
  },

  onDestroy() {
    if (this.scrollTimer) {
      try {
        clearTimeout(this.scrollTimer)
      } catch (e) {}
      this.scrollTimer = null
    }
  }
})
