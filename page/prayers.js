import { createWidget, widget, align, text_style } from '@zos/ui'
import { Time } from '@zos/sensor'
import { setScrollMode, SCROLL_MODE_FREE } from '@zos/page'
import { push } from '@zos/router'
import { px } from '@zos/utils'
import { getSiddurContext } from '../utils/hebrew-calendar'
import { getCityCoords, getTzOffsetHours, computeZmanim } from '../utils/zmanim'
import { EXTRA_PRAYERS } from '../utils/prayer-loader'
import { getFontAssetPath } from '../utils/fonts'
import { reverseHebrewVisual } from '../utils/text-format'
import { loadSettings } from '../utils/settings'
import { getTheme } from '../utils/theme'

function readWatchDateTime() {
  try {
    const t = new Time()
    const rawDay = t.getDay()
    const hours = t.getHours()
    const minutes = t.getMinutes()
    return {
      year: t.getFullYear(),
      month: t.getMonth(),
      day: t.getDate(),
      dayOfWeek: rawDay === 7 ? 0 : rawDay,
      hours,
      minutes,
      seconds: t.getSeconds(),
      utcMs: t.getTime(),
      nowMinutes: hours * 60 + minutes
    }
  } catch (e) {
    return {
      year: 2026,
      month: 12,
      day: 9,
      dayOfWeek: 3,
      hours: 9,
      minutes: 0,
      seconds: 0,
      utcMs: 0,
      nowMinutes: 540
    }
  }
}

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

Page({
  onInit(params) {
    const parsed = parseParams(params)
    this.filter = typeof parsed.filter === 'string' ? parsed.filter : ''
  },

  build() {
    const settings = loadSettings()
    const theme = getTheme(settings.theme)
    const clock = readWatchDateTime()
    const city = getCityCoords(settings)
    const tzOffset = getTzOffsetHours(clock, clock)
    const zmanim = computeZmanim(clock, city.lat, city.lon, tzOffset)
    const afterShkiah = clock.nowMinutes >= zmanim.sunset
    const ctx = getSiddurContext(clock, settings.override, {
      afterShkiah,
      purimDay: settings.purimDay,
      minyan: settings.minyan,
      sickPrayer: settings.sickPrayer
    })
    const fontProp = getFontAssetPath(settings.font)

    setScrollMode({ mode: SCROLL_MODE_FREE })

    const drawQueue = []
    drawQueue.push(() => createWidget(widget.PAGE_SCROLLBAR, {}))

    const isFestiveMode = this.filter === 'festive'
    const headerTitle = isFestiveMode ? 'הלל ומוסף' : 'ברכות ותפילות'

    const headerProps = {
      x: px(76),
      y: px(44),
      w: px(328),
      h: px(40),
      color: theme.accent,
      text_size: px(29),
      align_h: align.CENTER_H,
      align_v: align.CENTER_V,
      text_style: text_style.ELLIPSIS,
      text: uiLabel(headerTitle, settings, 20)
    }
    if (fontProp) headerProps.font = fontProp
    drawQueue.push(() => createWidget(widget.TEXT, headerProps))

    let items = EXTRA_PRAYERS.slice()
    if (isFestiveMode) {
      const festiveIds = ['hallel', 'musaf_rc']
      const top = items.filter((it) => festiveIds.indexOf(it.id) !== -1)
      const rest = items.filter((it) => festiveIds.indexOf(it.id) === -1)
      items = top.concat(rest)
    }

    let cursorY = 102
    for (let i = 0; i < items.length; i++) {
      const item = items[i]
      const isHighlighted = Boolean(item.highlightCond && ctx[item.highlightCond])
      const label = isHighlighted ? `• ${item.title}` : item.title

      const btnProps = {
        x: px(56),
        y: px(cursorY),
        w: px(368),
        h: px(68),
        radius: px(34),
        normal_color: theme.btn,
        press_color: theme.btnPress,
        color: isHighlighted ? theme.accent : theme.text,
        text_size: px(25),
        text: uiLabel(label, settings, 26),
        click_func: () => {
          push({
            url: 'page/reader',
            params: JSON.stringify({
              prayer: item.id,
              section: item.section
            })
          })
        }
      }
      if (fontProp) btnProps.font = fontProp
      drawQueue.push(() => createWidget(widget.BUTTON, btnProps))
      cursorY += 80
    }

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

    createWidget(widget.FILL_RECT, {
      x: px(200),
      y: px(cursorY),
      w: px(80),
      h: px(96),
      color: theme.bg
    })
  }
})
