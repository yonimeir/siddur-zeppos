import {
  createWidget,
  deleteWidget,
  widget,
  align,
  text_style,
  getTextLayout
} from '@zos/ui'
import { Time } from '@zos/sensor'
import { setScrollMode, SCROLL_MODE_FREE, scrollTo, getScrollTop } from '@zos/page'
import { replace, back } from '@zos/router'
import {
  setPageBrightTime,
  resetPageBrightTime,
  pauseDropWristScreenOff,
  resetDropWristScreenOff,
  setWakeUpRelaunch
} from '@zos/display'
import { px } from '@zos/utils'
import { getSiddurContext, isBlockActive } from '../utils/hebrew-calendar'
import { getCityCoords, getTzOffsetHours, computeZmanim } from '../utils/zmanim'
import { loadPrayer, getLastLoadError } from '../utils/prayer-loader'
import { getFontAssetPath } from '../utils/fonts'
import {
  formatBlockText,
  reverseHebrewVisual,
  stripNiqqud,
  estimateFontRows
} from '../utils/text-format'
import { loadSettings, saveBookmark, clearBookmark } from '../utils/settings'

const COLOR_BG = 0x000000
const COLOR_TEXT = 0xffffff
const COLOR_MUTED = 0x999999
const COLOR_DIVIDER = 0x333333
const COLOR_GOLD = 0xffc857
const COLOR_GOLD_BTN = 0xd49b2a
const COLOR_GOLD_PRESS = 0xa6781e
const COLOR_BTN = 0x222222
const COLOR_BTN_PRESS = 0x383838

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
    return reverseHebrewVisual(str, maxChars || 20)
  }
  return str
}

function probeFontLineHeight(textSize, fontProp) {
  const fallback = Math.ceil(textSize * 1.24)
  let probe = null
  let measured = 0
  try {
    const props = {
      x: px(-600),
      y: 0,
      w: px(384),
      h: px(Math.max(100, textSize * 3)),
      color: COLOR_BG,
      text_size: px(textSize),
      line_space: 0,
      align_h: align.RIGHT,
      align_v: align.TOP,
      text_style: text_style.WRAP,
      text: 'בָּרוּךְ'
    }
    if (fontProp) props.font = fontProp
    probe = createWidget(widget.TEXT, props)

    if (probe && typeof probe.getLineHeight === 'function') {
      measured = probe.getLineHeight()
      if (measured <= 0 && typeof probe.enableCursor === 'function') {
        probe.enableCursor(true)
        measured = probe.getLineHeight()
      }
    }
  } catch (e) {
    measured = 0
  } finally {
    if (probe) {
      try {
        deleteWidget(probe)
      } catch (e) {}
    }
  }

  if (measured >= textSize * 0.95 && measured <= textSize * 1.65) {
    return Math.ceil(measured)
  }
  return fallback
}

function measureBlockHeight(
  displayText,
  blockTextSize,
  blockLineSpace,
  textWidth,
  isNote,
  settings,
  baseLineH
) {
  const bottomPad = isNote ? 6 : 10
  if (settings.font !== 'system') {
    const rows = estimateFontRows(displayText, blockTextSize, textWidth, settings.font)
    return Math.ceil(rows * baseLineH + Math.max(0, rows - 1) * blockLineSpace) + bottomPad
  }

  const layout = getTextLayout(stripNiqqud(displayText), {
    text_size: px(blockTextSize),
    text_width: px(textWidth),
    wrapped: 1
  })
  const rows = Math.max(1, layout.rows || 1)
  const sysLineH = layout.height > 0 ? layout.height / rows : baseLineH
  return Math.ceil(rows * sysLineH + Math.max(0, rows - 1) * blockLineSpace) + bottomPad
}

Page({
  onInit(params) {
    const parsed = parseParams(params)
    this.prayerId =
      typeof parsed.prayer === 'string' && parsed.prayer ? parsed.prayer : 'birkat_hamazon'
    this.targetSection =
      typeof parsed.section === 'number'
        ? parsed.section
        : this.prayerId === 'birkat_hamazon'
          ? 1
          : 0
    this.initialScrollY =
      typeof parsed.scrollY === 'number' && parsed.scrollY > 0 ? parsed.scrollY : null
    this.scrollTimer = null
    this.saveInterval = null
    this.skipBookmarkSave = false
    this.renderedSections = []
    this.prayerTitle = ''
    this.dateKey = ''
    this.activeNusach = 'ashkenaz'
  },

  persistCurrentScroll() {
    if (this.skipBookmarkSave || !this.prayerId || !this.dateKey) return
    try {
      const rawTop = getScrollTop()
      if (typeof rawTop !== 'number' || !isFinite(rawTop)) return
      const scrolledY = Math.round(Math.abs(rawTop))
      if (scrolledY < 80) return

      let sectionTitle = ''
      for (let i = 0; i < this.renderedSections.length; i++) {
        if (this.renderedSections[i].offsetY <= scrolledY + 80) {
          sectionTitle = this.renderedSections[i].title
        }
      }

      saveBookmark({
        prayerId: this.prayerId,
        nusach: this.activeNusach,
        scrollY: scrolledY,
        title: this.prayerTitle,
        sectionTitle,
        dateKey: this.dateKey
      })
    } catch (e) {}
  },

  build() {
    const settings = loadSettings()
    this.activeNusach = settings.nusach || 'ashkenaz'
    this.keepAwakeEnabled = Boolean(settings.keepAwake)

    if (this.keepAwakeEnabled) {
      try {
        setPageBrightTime({ brightTime: 600000 })
        pauseDropWristScreenOff({ duration: 0 })
        setWakeUpRelaunch({ relaunch: true })
      } catch (e) {}
    }

    setScrollMode({ mode: SCROLL_MODE_FREE })
    createWidget(widget.PAGE_SCROLLBAR, {})

    const fontProp = getFontAssetPath(settings.font)
    const prayer = loadPrayer(this.activeNusach, this.prayerId)

    if (!prayer || !Array.isArray(prayer.sections) || prayer.sections.length === 0) {
      const errProps = {
        x: px(60),
        y: px(140),
        w: px(360),
        h: px(76),
        color: COLOR_GOLD,
        text_size: px(28),
        align_h: align.CENTER_H,
        align_v: align.CENTER_V,
        text_style: text_style.WRAP,
        text: uiLabel('לא ניתן לטעון את התפילה', settings, 22)
      }
      if (fontProp) errProps.font = fontProp
      createWidget(widget.TEXT, errProps)

      const diagText = `${this.activeNusach}/${this.prayerId} (${getLastLoadError() || 'no_sec'})`
      createWidget(widget.TEXT, {
        x: px(56),
        y: px(218),
        w: px(368),
        h: px(56),
        color: COLOR_MUTED,
        text_size: px(16),
        align_h: align.CENTER_H,
        align_v: align.CENTER_V,
        text_style: text_style.WRAP,
        text: diagText
      })

      const backBtnOpts = {
        x: px(90),
        y: px(290),
        w: px(300),
        h: px(70),
        radius: px(35),
        normal_color: COLOR_GOLD_BTN,
        press_color: COLOR_GOLD_PRESS,
        color: 0x000000,
        text_size: px(28),
        text: uiLabel('חזור', settings, 14),
        click_func: () => {
          this.skipBookmarkSave = true
          back()
        }
      }
      if (fontProp) backBtnOpts.font = fontProp
      createWidget(widget.BUTTON, backBtnOpts)
      return
    }

    const clock = readWatchDateTime()
    this.dateKey = `${clock.year}-${clock.month}-${clock.day}`
    this.prayerTitle = prayer.title || ''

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
      prayerId: this.prayerId
    })

    const sections = prayer.sections
    const textWidth = 384
    const textX = 46
    const noteTextSize = Math.max(22, settings.textSize - 6)
    const lineSpace = Math.round(settings.textSize * 0.14)
    const noteLineSpace = Math.round(noteTextSize * 0.12)

    const bodyLineH = probeFontLineHeight(settings.textSize, fontProp)
    const noteLineH = probeFontLineHeight(noteTextSize, fontProp)

    // Top prayer header
    const pageHeaderProps = {
      x: px(76),
      y: px(40),
      w: px(328),
      h: px(38),
      color: COLOR_GOLD,
      text_size: px(27),
      align_h: align.CENTER_H,
      align_v: align.CENTER_V,
      text_style: text_style.ELLIPSIS,
      text: uiLabel(prayer.title || '', settings, 24)
    }
    if (fontProp) pageHeaderProps.font = fontProp
    createWidget(widget.TEXT, pageHeaderProps)

    // Quick Sections pill right below title
    const quickSecOpts = {
      x: px(130),
      y: px(82),
      w: px(220),
      h: px(42),
      radius: px(21),
      normal_color: COLOR_BTN,
      press_color: COLOR_BTN_PRESS,
      color: COLOR_GOLD,
      text_size: px(21),
      text: uiLabel('קפיצה למקטע', settings, 16),
      click_func: () => {
        replace({
          url: 'page/sections',
          params: JSON.stringify({
            prayer: this.prayerId,
            group: prayer.group || ''
          })
        })
      }
    }
    if (fontProp) quickSecOpts.font = fontProp
    createWidget(widget.BUTTON, quickSecOpts)

    const startSection =
      this.prayerId === 'birkat_hamazon' && this.targetSection !== 0 ? 1 : 0
    const sectionOffsets = {}
    let cursorY = 136
    let renderedCount = 0

    for (let s = startSection; s < sections.length; s++) {
      const section = sections[s]
      if (!isBlockActive(section, ctx)) continue

      const activeBlocks = []
      for (let i = 0; i < section.blocks.length; i++) {
        if (isBlockActive(section.blocks[i], ctx)) {
          activeBlocks.push(section.blocks[i])
        }
      }
      if (activeBlocks.length === 0) continue

      if (renderedCount === 0) {
        sectionOffsets[s] = 0
        this.renderedSections.push({ index: s, title: section.title, offsetY: cursorY })

        const titleProps = {
          x: px(68),
          y: px(cursorY),
          w: px(344),
          h: px(34),
          color: COLOR_GOLD,
          text_size: px(24),
          align_h: align.CENTER_H,
          align_v: align.CENTER_V,
          text_style: text_style.ELLIPSIS,
          text: uiLabel(section.title, settings, 24)
        }
        if (fontProp) titleProps.font = fontProp
        createWidget(widget.TEXT, titleProps)
        cursorY += 38
      } else {
        cursorY += 12
        createWidget(widget.FILL_RECT, {
          x: px(110),
          y: px(cursorY),
          w: px(260),
          h: px(2),
          color: COLOR_DIVIDER
        })
        cursorY += 12
        sectionOffsets[s] = cursorY
        this.renderedSections.push({ index: s, title: section.title, offsetY: cursorY })

        const titleProps = {
          x: px(68),
          y: px(cursorY),
          w: px(344),
          h: px(34),
          color: COLOR_GOLD,
          text_size: px(24),
          align_h: align.CENTER_H,
          align_v: align.CENTER_V,
          text_style: text_style.ELLIPSIS,
          text: uiLabel(section.title, settings, 24)
        }
        if (fontProp) titleProps.font = fontProp
        createWidget(widget.TEXT, titleProps)
        cursorY += 38
      }
      renderedCount += 1

      for (let i = 0; i < activeBlocks.length; i++) {
        const block = activeBlocks[i]
        const nextBlock = i + 1 < activeBlocks.length ? activeBlocks[i + 1] : null

        if (block.highlight && block.label) {
          const labelProps = {
            x: px(textX),
            y: px(cursorY),
            w: px(textWidth),
            h: px(28),
            color: COLOR_GOLD,
            text_size: px(22),
            align_h: align.RIGHT,
            align_v: align.CENTER_V,
            text_style: text_style.ELLIPSIS,
            text: uiLabel('• ' + block.label, settings, 28)
          }
          if (fontProp) labelProps.font = fontProp
          createWidget(widget.TEXT, labelProps)
          cursorY += 30
        }

        const isNote = block.type === 'note'
        const blockTextSize = isNote ? noteTextSize : settings.textSize
        const blockLineSpace = isNote ? noteLineSpace : lineSpace
        const baseLineH = isNote ? noteLineH : bodyLineH
        const displayText = formatBlockText(block.text, settings, ctx)
        const boxHeight = measureBlockHeight(
          displayText,
          blockTextSize,
          blockLineSpace,
          textWidth,
          isNote,
          settings,
          baseLineH
        )

        if (block.highlight) {
          createWidget(widget.FILL_RECT, {
            x: px(436),
            y: px(cursorY + 4),
            w: px(5),
            h: px(Math.max(24, boxHeight - 10)),
            radius: px(2),
            color: COLOR_GOLD
          })
        }

        const widgetProps = {
          x: px(textX),
          y: px(cursorY),
          w: px(textWidth),
          h: px(boxHeight),
          color: block.highlight ? COLOR_GOLD : isNote ? COLOR_MUTED : COLOR_TEXT,
          text_size: px(blockTextSize),
          line_space: px(blockLineSpace),
          align_h: align.RIGHT,
          align_v: align.TOP,
          text_style: text_style.WRAP,
          text: displayText
        }
        if (fontProp) widgetProps.font = fontProp
        createWidget(widget.TEXT, widgetProps)

        const isSeamlessPair =
          block.highlight && nextBlock && nextBlock.highlight && !nextBlock.label
        const gap = isNote || isSeamlessPair ? 4 : 10
        cursorY += boxHeight + gap
      }
    }

    cursorY += 14

    // Determine bottom continuation action (next chapter / Hallel / Musaf / Finish)
    let nextPrayerId = prayer.nextPrayer || null
    let nextButtonLabel = prayer.nextLabel ? `המשך: ${prayer.nextLabel}` : ''

    if (this.prayerId === 'shacharit_4') {
      if (ctx.hallel_any) {
        nextPrayerId = 'hallel'
        nextButtonLabel = ctx.hallel_full ? 'המשך: הלל שלם' : 'המשך: חצי הלל'
      } else {
        nextPrayerId = 'shacharit_5'
        nextButtonLabel = 'המשך: תחנון וסיום'
      }
    } else if (this.prayerId === 'hallel') {
      nextPrayerId = 'shacharit_5'
      nextButtonLabel = 'המשך: סיום שחרית'
    } else if (this.prayerId === 'shacharit_5' && ctx.musaf_rc) {
      nextPrayerId = 'musaf_rc'
      nextButtonLabel = 'המשך: מוסף ר״ח'
    } else if (this.prayerId === 'musaf_rc') {
      nextPrayerId = null
      nextButtonLabel = ''
    }

    if (nextPrayerId && nextButtonLabel) {
      const nextBtnProps = {
        x: px(56),
        y: px(cursorY),
        w: px(368),
        h: px(72),
        radius: px(36),
        normal_color: COLOR_GOLD_BTN,
        press_color: COLOR_GOLD_PRESS,
        color: 0x000000,
        text_size: px(26),
        text: uiLabel(nextButtonLabel, settings, 22),
        click_func: () => {
          this.skipBookmarkSave = true
          clearBookmark()
          replace({
            url: 'page/reader',
            params: JSON.stringify({ prayer: nextPrayerId })
          })
        }
      }
      if (fontProp) nextBtnProps.font = fontProp
      createWidget(widget.BUTTON, nextBtnProps)
      cursorY += 86
    } else {
      const finishBtnProps = {
        x: px(72),
        y: px(cursorY),
        w: px(336),
        h: px(72),
        radius: px(36),
        normal_color: COLOR_GOLD_BTN,
        press_color: COLOR_GOLD_PRESS,
        color: 0x000000,
        text_size: px(28),
        text: uiLabel('סיום', settings, 14),
        click_func: () => {
          this.skipBookmarkSave = true
          clearBookmark()
          back()
        }
      }
      if (fontProp) finishBtnProps.font = fontProp
      createWidget(widget.BUTTON, finishBtnProps)
      cursorY += 86
    }

    // Utility row: Sections & Settings
    const sectionsBtnProps = {
      x: px(246),
      y: px(cursorY),
      w: px(178),
      h: px(60),
      radius: px(30),
      normal_color: COLOR_BTN,
      press_color: COLOR_BTN_PRESS,
      color: COLOR_MUTED,
      text_size: px(24),
      text: uiLabel('מקטעים', settings, 14),
      click_func: () => {
        replace({
          url: 'page/sections',
          params: JSON.stringify({
            prayer: this.prayerId,
            group: prayer.group || ''
          })
        })
      }
    }
    if (fontProp) sectionsBtnProps.font = fontProp
    createWidget(widget.BUTTON, sectionsBtnProps)

    const settingsBtnProps = {
      x: px(56),
      y: px(cursorY),
      w: px(178),
      h: px(60),
      radius: px(30),
      normal_color: COLOR_BTN,
      press_color: COLOR_BTN_PRESS,
      color: COLOR_MUTED,
      text_size: px(24),
      text: uiLabel('הגדרות', settings, 14),
      click_func: () => {
        let curY = 0
        try {
          curY = Math.round(Math.abs(getScrollTop() || 0))
        } catch (e) {}
        replace({
          url: 'page/settings',
          params: JSON.stringify({
            returnPrayer: this.prayerId,
            returnSection: this.targetSection,
            returnScrollY: curY
          })
        })
      }
    }
    if (fontProp) settingsBtnProps.font = fontProp
    createWidget(widget.BUTTON, settingsBtnProps)

    cursorY += 60

    // Bottom circular bezel spacer
    createWidget(widget.FILL_RECT, {
      x: px(200),
      y: px(cursorY),
      w: px(80),
      h: px(100),
      color: COLOR_BG
    })

    // Restore saved bookmark scrollY or jump to requested section
    let jumpY = 0
    if (typeof this.initialScrollY === 'number' && this.initialScrollY > 0) {
      jumpY = this.initialScrollY
    } else if (
      this.targetSection > startSection &&
      typeof sectionOffsets[this.targetSection] === 'number'
    ) {
      jumpY = Math.max(0, sectionOffsets[this.targetSection] - 42)
    }

    if (jumpY > 0) {
      const targetPx = -Math.abs(px(jumpY))
      try {
        scrollTo({ y: targetPx })
      } catch (e) {}
      this.scrollTimer = setTimeout(() => {
        try {
          scrollTo({ y: targetPx })
        } catch (e) {}
      }, 60)
    }

    // Periodically persist scroll depth as an automatic bookmark
    this.saveInterval = setInterval(() => {
      this.persistCurrentScroll()
    }, 4000)
  },

  onDestroy() {
    this.persistCurrentScroll()
    if (this.saveInterval) {
      try {
        clearInterval(this.saveInterval)
      } catch (e) {}
      this.saveInterval = null
    }
    if (this.scrollTimer) {
      try {
        clearTimeout(this.scrollTimer)
      } catch (e) {}
      this.scrollTimer = null
    }
    if (this.keepAwakeEnabled) {
      try {
        resetDropWristScreenOff()
        resetPageBrightTime()
        setWakeUpRelaunch({ relaunch: false })
      } catch (e) {}
    }
  }
})
