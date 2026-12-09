import { createWidget, widget, align, text_style, prop } from '@zos/ui'
import { setScrollMode, SCROLL_MODE_FREE } from '@zos/page'
import { replace, back } from '@zos/router'
import { px } from '@zos/utils'
import { CITIES, getCityCoords } from '../utils/zmanim'
import { NUSACH_LIST, NUSACH_LABELS } from '../utils/prayer-loader'
import { reverseHebrewVisual } from '../utils/text-format'
import { loadSettings, updateSetting } from '../utils/settings'

const COLOR_BG = 0x000000
const COLOR_TEXT = 0xffffff
const COLOR_GOLD = 0xffc857
const COLOR_GOLD_BTN = 0xd49b2a
const COLOR_GOLD_PRESS = 0xa6781e
const COLOR_BTN = 0x222222
const COLOR_BTN_PRESS = 0x383838

const TEXT_SIZES = [28, 34, 40]
const NAME_MODES = ['full', 'yy', 'hey']
const OVERRIDES = [
  'auto',
  'weekday',
  'rosh_chodesh',
  'chanukah',
  'purim',
  'fast_day',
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
    shabbat: 'שבת'
  }
  return map[mode] || 'אוטומטי'
}

function getNameModeLabel(mode) {
  if (mode === 'yy') return 'יְיָ'
  if (mode === 'hey') return 'ה׳'
  return 'יְהֹוָה'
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
    this.returnScrollY =
      typeof parsed.returnScrollY === 'number' && parsed.returnScrollY > 0
        ? parsed.returnScrollY
        : 0
  },

  build() {
    let settings = loadSettings()
    const fontProp = settings.font === 'david' ? 'fonts/DavidLibre-Regular.ttf' : undefined

    setScrollMode({ mode: SCROLL_MODE_FREE })
    createWidget(widget.PAGE_SCROLLBAR, {})

    const headerProps = {
      x: px(96),
      y: px(46),
      w: px(288),
      h: px(42),
      color: COLOR_GOLD,
      text_size: px(30),
      align_h: align.CENTER_H,
      align_v: align.CENTER_V,
      text_style: text_style.ELLIPSIS,
      text: uiLabel('הגדרות תצוגה', settings, 18)
    }
    if (fontProp) headerProps.font = fontProp
    createWidget(widget.TEXT, headerProps)

    let cursorY = 104

    const addToggleButton = (getLabel, onToggle) => {
      const btnY = cursorY
      const btnOpts = {
        x: px(56),
        y: px(btnY),
        w: px(368),
        h: px(68),
        radius: px(34),
        normal_color: COLOR_BTN,
        press_color: COLOR_BTN_PRESS,
        color: COLOR_TEXT,
        text_size: px(25),
        text: uiLabel(getLabel(settings), settings, 26),
        click_func: () => {
          settings = onToggle(settings)
          btn.setProperty(prop.MORE, {
            x: px(56),
            y: px(btnY),
            w: px(368),
            h: px(68),
            text: uiLabel(getLabel(settings), settings, 26)
          })
        }
      }
      if (fontProp) btnOpts.font = fontProp
      const btn = createWidget(widget.BUTTON, btnOpts)
      cursorY += 80
      return btn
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
      (s) => `גופן: ${s.font === 'david' ? 'David Libre' : 'מערכת'}`,
      (s) => updateSetting('font', s.font === 'david' ? 'system' : 'david')
    )

    // 5. Text size
    addToggleButton(
      (s) => `גודל כתב: ${s.textSize}`,
      (s) => updateSetting('textSize', cycleArray(TEXT_SIZES, s.textSize))
    )

    // 6. Divine Name mode
    addToggleButton(
      (s) => `שם ה׳: ${getNameModeLabel(s.nameMode)}`,
      (s) => updateSetting('nameMode', cycleArray(NAME_MODES, s.nameMode))
    )

    // 7. Additions override
    addToggleButton(
      (s) => `הוספות: ${getOverrideLabel(s.override)}`,
      (s) => updateSetting('override', cycleArray(OVERRIDES, s.override))
    )

    // 8. Keep awake
    addToggleButton(
      (s) => `מסך דלוק: ${s.keepAwake ? 'פעיל' : 'כבוי'}`,
      (s) => updateSetting('keepAwake', !s.keepAwake)
    )

    // 9. RTL mode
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
      normal_color: COLOR_GOLD_BTN,
      press_color: COLOR_GOLD_PRESS,
      color: 0x000000,
      text_size: px(28),
      text: uiLabel('חזור', settings, 14),
      click_func: () => {
        if (this.returnPrayer) {
          const params = {
            prayer: this.returnPrayer,
            section: typeof this.returnSection === 'number' ? this.returnSection : 0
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
    createWidget(widget.BUTTON, backBtnOpts)

    cursorY += 72

    // Bottom circular bezel spacer
    createWidget(widget.FILL_RECT, {
      x: px(200),
      y: px(cursorY),
      w: px(80),
      h: px(96),
      color: COLOR_BG
    })
  }
})
