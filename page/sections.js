import { createWidget, widget, align, text_style } from '@zos/ui'
import { Time } from '@zos/sensor'
import { setScrollMode, SCROLL_MODE_FREE } from '@zos/page'
import { replace } from '@zos/router'
import { px } from '@zos/utils'
import { BIRKAT_HAMAZON } from '../data/birkat-hamazon'
import { getBirkatContext, isBlockActive } from '../utils/hebrew-calendar'
import { reverseHebrewVisual } from '../utils/text-format'
import { loadSettings } from '../utils/settings'

const COLOR_BG = 0x000000
const COLOR_TEXT = 0xffffff
const COLOR_GOLD = 0xffc857
const COLOR_BTN = 0x222222
const COLOR_BTN_PRESS = 0x383838

function readWatchDate() {
  try {
    const t = new Time()
    const rawDay = t.getDay()
    return {
      year: t.getFullYear(),
      month: t.getMonth(),
      day: t.getDate(),
      dayOfWeek: rawDay === 7 ? 0 : rawDay
    }
  } catch (e) {
    return { year: 2026, month: 12, day: 9, dayOfWeek: 3 }
  }
}

function uiLabel(str, settings, maxChars) {
  if (settings && settings.rtlMode === 'visual') {
    return reverseHebrewVisual(str, maxChars || 24)
  }
  return str
}

Page({
  build() {
    const settings = loadSettings()
    const gDate = readWatchDate()
    const ctx = getBirkatContext(gDate, settings.override)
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
      text: uiLabel('מקטעים', settings, 18)
    }
    if (fontProp) headerProps.font = fontProp
    createWidget(widget.TEXT, headerProps)

    let cursorY = 104
    const sections = BIRKAT_HAMAZON.sections

    for (let i = 0; i < sections.length; i++) {
      const sec = sections[i]
      const hasActiveHighlight = sec.blocks.some(
        (b) => b.highlight && isBlockActive(b, ctx)
      )
      const label = hasActiveHighlight ? `★ ${sec.title}` : sec.title

      const btnProps = {
        x: px(56),
        y: px(cursorY),
        w: px(368),
        h: px(70),
        radius: px(35),
        normal_color: COLOR_BTN,
        press_color: COLOR_BTN_PRESS,
        color: hasActiveHighlight ? COLOR_GOLD : COLOR_TEXT,
        text_size: px(28),
        text: uiLabel(label, settings, 22),
        click_func: () => {
          replace({
            url: 'page/reader',
            params: JSON.stringify({ section: i })
          })
        }
      }
      if (fontProp) btnProps.font = fontProp
      createWidget(widget.BUTTON, btnProps)

      cursorY += 84
    }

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
