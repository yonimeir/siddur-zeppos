import { createWidget, widget, align, text_style } from '@zos/ui'
import { Time } from '@zos/sensor'
import { setScrollMode, SCROLL_MODE_FREE } from '@zos/page'
import { replace } from '@zos/router'
import { px } from '@zos/utils'
import { getSiddurContext, isBlockActive } from '../utils/hebrew-calendar'
import { getCityCoords, getTzOffsetHours, computeZmanim } from '../utils/zmanim'
import { loadPrayer, SHACHARIT_CHAPTERS } from '../utils/prayer-loader'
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
    this.prayerId =
      typeof parsed.prayer === 'string' && parsed.prayer ? parsed.prayer : 'birkat_hamazon'
    this.group = typeof parsed.group === 'string' ? parsed.group : ''
  },

  build() {
    const settings = loadSettings()
    const clock = readWatchDateTime()
    const city = getCityCoords(settings)
    const tzOffset = getTzOffsetHours(clock, clock)
    const zmanim = computeZmanim(clock, city.lat, city.lon, tzOffset)
    const useEveningRollover =
      this.prayerId === 'arvit' ||
      this.prayerId === 'shema_bedtime' ||
      this.prayerId === 'birkat_hamazon' ||
      this.prayerId === 'berachot'
    const afterShkiah = useEveningRollover && clock.nowMinutes >= zmanim.sunset
    const ctx = getSiddurContext(clock, settings.override, {
      afterShkiah,
      prayerId: this.prayerId,
      purimDay: settings.purimDay,
      minyan: settings.minyan,
      sickPrayer: settings.sickPrayer
    })
    const fontProp = getFontAssetPath(settings.font)
    const theme = getTheme(settings.theme)

    setScrollMode({ mode: SCROLL_MODE_FREE })

    const drawQueue = []
    drawQueue.push(() => createWidget(widget.PAGE_SCROLLBAR, {}))

    const prayer = loadPrayer(settings.nusach, this.prayerId)
    const headerTitle = prayer && prayer.title ? prayer.title : 'מקטעים'

    const headerProps = {
      x: px(76),
      y: px(44),
      w: px(328),
      h: px(40),
      color: theme.accent,
      text_size: px(28),
      align_h: align.CENTER_H,
      align_v: align.CENTER_V,
      text_style: text_style.ELLIPSIS,
      text: uiLabel(headerTitle, settings, 22)
    }
    if (fontProp) headerProps.font = fontProp
    drawQueue.push(() => createWidget(widget.TEXT, headerProps))

    let cursorY = 100

    if (prayer && Array.isArray(prayer.sections)) {
      const sections = prayer.sections
      for (let i = 0; i < sections.length; i++) {
        const sec = sections[i]
        if (!isBlockActive(sec, ctx)) continue
        let hasActiveBlock = false
        let hasHighlight = false
        for (let b = 0; b < sec.blocks.length; b++) {
          if (isBlockActive(sec.blocks[b], ctx)) {
            hasActiveBlock = true
            if (sec.blocks[b].highlight) hasHighlight = true
          }
        }
        if (!hasActiveBlock) continue

        const label = hasHighlight ? `• ${sec.title}` : sec.title
        const btnProps = {
          x: px(56),
          y: px(cursorY),
          w: px(368),
          h: px(68),
          radius: px(34),
          normal_color: theme.btn,
          press_color: theme.btnPress,
          color: hasHighlight ? theme.accent : theme.text,
          text_size: px(26),
          text: uiLabel(label, settings, 24),
          click_func: () => {
            replace({
              url: 'page/reader',
              params: JSON.stringify({ prayer: this.prayerId, section: i })
            })
          }
        }
        if (fontProp) btnProps.font = fontProp
        drawQueue.push(() => createWidget(widget.BUTTON, btnProps))
        cursorY += 80
      }
    }

    const isShacharit =
      this.group === 'shacharit' || this.prayerId.indexOf('shacharit_') === 0
    if (isShacharit) {
      cursorY += 6
      const chapHeaderProps = {
        x: px(80),
        y: px(cursorY),
        w: px(320),
        h: px(34),
        color: theme.accent,
        text_size: px(24),
        align_h: align.CENTER_H,
        align_v: align.CENTER_V,
        text_style: text_style.ELLIPSIS,
        text: uiLabel('פרקי שחרית', settings, 20)
      }
      if (fontProp) chapHeaderProps.font = fontProp
      drawQueue.push(() => createWidget(widget.TEXT, chapHeaderProps))
      cursorY += 44

      for (let c = 0; c < SHACHARIT_CHAPTERS.length; c++) {
        const ch = SHACHARIT_CHAPTERS[c]
        const isCurrent = ch.id === this.prayerId
        const chBtnProps = {
          x: px(56),
          y: px(cursorY),
          w: px(368),
          h: px(64),
          radius: px(32),
          normal_color: isCurrent ? theme.accentBtn : theme.btn,
          press_color: isCurrent ? theme.accentPress : theme.btnPress,
          color: isCurrent ? theme.accentBtnText : theme.text,
          text_size: px(24),
          text: uiLabel(ch.title, settings, 26),
          click_func: () => {
            replace({
              url: 'page/reader',
              params: JSON.stringify({ prayer: ch.id })
            })
          }
        }
        if (fontProp) chBtnProps.font = fontProp
        drawQueue.push(() => createWidget(widget.BUTTON, chBtnProps))
        cursorY += 76
      }

      if (ctx.hallel_any) {
        const hlBtnProps = {
          x: px(56),
          y: px(cursorY),
          w: px(368),
          h: px(64),
          radius: px(32),
          normal_color: theme.btn,
          press_color: theme.btnPress,
          color: theme.accent,
          text_size: px(24),
          text: uiLabel(ctx.hallel_full ? '• הלל שלם' : '• חצי הלל', settings, 20),
          click_func: () => {
            replace({
              url: 'page/reader',
              params: JSON.stringify({ prayer: 'hallel' })
            })
          }
        }
        if (fontProp) hlBtnProps.font = fontProp
        drawQueue.push(() => createWidget(widget.BUTTON, hlBtnProps))
        cursorY += 76
      }

      if (ctx.musaf_rc) {
        const muBtnProps = {
          x: px(56),
          y: px(cursorY),
          w: px(368),
          h: px(64),
          radius: px(32),
          normal_color: theme.btn,
          press_color: theme.btnPress,
          color: theme.accent,
          text_size: px(24),
          text: uiLabel('• מוסף לראש חודש', settings, 22),
          click_func: () => {
            replace({
              url: 'page/reader',
              params: JSON.stringify({ prayer: 'musaf_rc' })
            })
          }
        }
        if (fontProp) muBtnProps.font = fontProp
        drawQueue.push(() => createWidget(widget.BUTTON, muBtnProps))
        cursorY += 76
      }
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

    // Bottom circular bezel spacer
    createWidget(widget.FILL_RECT, {
      x: px(200),
      y: px(cursorY),
      w: px(80),
      h: px(96),
      color: theme.bg
    })
  }
})
