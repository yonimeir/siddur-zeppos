import { createWidget, widget, align, text_style, getTextLayout } from '@zos/ui'
import { Time } from '@zos/sensor'
import { setScrollMode, SCROLL_MODE_FREE } from '@zos/page'
import { replace, back } from '@zos/router'
import {
  setPageBrightTime,
  resetPageBrightTime,
  pauseDropWristScreenOff,
  resetDropWristScreenOff,
  setWakeUpRelaunch
} from '@zos/display'
import { px } from '@zos/utils'
import { BIRKAT_HAMAZON } from '../data/birkat-hamazon'
import { getBirkatContext, isBlockActive } from '../utils/hebrew-calendar'
import { formatBlockText, reverseHebrewVisual } from '../utils/text-format'
import { loadSettings, updateSetting } from '../utils/settings'

const COLOR_BG = 0x000000
const COLOR_TEXT = 0xffffff
const COLOR_MUTED = 0x999999
const COLOR_GOLD = 0xffc857
const COLOR_GOLD_BTN = 0xd49b2a
const COLOR_GOLD_PRESS = 0xa6781e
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

Page({
  onInit(params) {
    const parsed = parseParams(params)
    const settings = loadSettings()
    const total = BIRKAT_HAMAZON.sections.length
    let idx = typeof parsed.section === 'number' ? parsed.section : settings.lastSection
    if (typeof idx !== 'number' || idx < 0 || idx >= total) {
      idx = 1
    }
    this.sectionIndex = idx
    updateSetting('lastSection', idx)
  },

  build() {
    const settings = loadSettings()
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

    const gDate = readWatchDate()
    const ctx = getBirkatContext(gDate, settings.override)
    const sections = BIRKAT_HAMAZON.sections
    const total = sections.length
    const section = sections[this.sectionIndex]
    const fontProp = settings.font === 'david' ? 'fonts/DavidLibre-Regular.ttf' : undefined

    const textWidth = 384
    const textX = 46
    const lineSpace = Math.round(settings.textSize * 0.24)

    // Top progress + section title header (narrower width for circular top bezel)
    const progressText = `${this.sectionIndex + 1} / ${total}`
    createWidget(widget.TEXT, {
      x: px(120),
      y: px(36),
      w: px(240),
      h: px(28),
      color: COLOR_MUTED,
      text_size: px(20),
      align_h: align.CENTER_H,
      align_v: align.CENTER_V,
      text_style: text_style.NONE,
      text: progressText
    })

    const titleProps = {
      x: px(80),
      y: px(66),
      w: px(320),
      h: px(40),
      color: COLOR_GOLD,
      text_size: px(28),
      align_h: align.CENTER_H,
      align_v: align.CENTER_V,
      text_style: text_style.ELLIPSIS,
      text: uiLabel(section.title, settings, 22)
    }
    if (fontProp) titleProps.font = fontProp
    createWidget(widget.TEXT, titleProps)

    let cursorY = 118

    for (let i = 0; i < section.blocks.length; i++) {
      const block = section.blocks[i]
      if (!isBlockActive(block, ctx)) continue

      // Optional highlight section label
      if (block.highlight && block.label) {
        const labelProps = {
          x: px(textX),
          y: px(cursorY),
          w: px(textWidth),
          h: px(32),
          color: COLOR_GOLD,
          text_size: px(22),
          align_h: align.RIGHT,
          align_v: align.CENTER_V,
          text_style: text_style.ELLIPSIS,
          text: uiLabel('★ ' + block.label, settings, 26)
        }
        if (fontProp) labelProps.font = fontProp
        createWidget(widget.TEXT, labelProps)
        cursorY += 34
      }

      const isNote = block.type === 'note'
      const blockTextSize = isNote ? Math.max(22, settings.textSize - 6) : settings.textSize
      const blockLineSpace = isNote ? Math.round(blockTextSize * 0.2) : lineSpace
      const displayText = formatBlockText(block.text, settings, ctx)

      const layout = getTextLayout(displayText, {
        text_size: px(blockTextSize),
        text_width: px(textWidth),
        wrapped: 1
      })

      // Safety buffer because getTextLayout measures with system font and without line_space
      const extraBuffer = isNote ? 16 : 32
      const boxHeight =
        Math.ceil(layout.height * 1.35) + layout.rows * blockLineSpace + extraBuffer

      if (block.highlight) {
        createWidget(widget.FILL_RECT, {
          x: px(436),
          y: px(cursorY + 4),
          w: px(5),
          h: px(Math.max(36, boxHeight - 24)),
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

      cursorY += boxHeight + (isNote ? 6 : 12)
    }

    cursorY += 16

    // Primary navigation row: Next (left/gold with ←) & Prev (right with →) in Hebrew RTL
    const hasPrev = this.sectionIndex > 0
    const hasNext = this.sectionIndex < total - 1

    const nextBtnProps = {
      x: hasPrev ? px(56) : px(72),
      y: px(cursorY),
      w: hasPrev ? px(178) : px(336),
      h: px(72),
      radius: px(36),
      normal_color: COLOR_GOLD_BTN,
      press_color: COLOR_GOLD_PRESS,
      color: 0x000000,
      text_size: px(28),
      text: uiLabel(hasNext ? 'הבא ←' : 'סיום', settings, 14),
      click_func: () => {
        if (hasNext) {
          replace({
            url: 'page/reader',
            params: JSON.stringify({ section: this.sectionIndex + 1 })
          })
        } else {
          back()
        }
      }
    }
    if (fontProp) nextBtnProps.font = fontProp
    createWidget(widget.BUTTON, nextBtnProps)

    if (hasPrev) {
      const prevBtnProps = {
        x: px(246),
        y: px(cursorY),
        w: px(178),
        h: px(72),
        radius: px(36),
        normal_color: COLOR_BTN,
        press_color: COLOR_BTN_PRESS,
        color: COLOR_TEXT,
        text_size: px(28),
        text: uiLabel('→ הקודם', settings, 14),
        click_func: () => {
          replace({
            url: 'page/reader',
            params: JSON.stringify({ section: this.sectionIndex - 1 })
          })
        }
      }
      if (fontProp) prevBtnProps.font = fontProp
      createWidget(widget.BUTTON, prevBtnProps)
    }

    cursorY += 86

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
          params: JSON.stringify({ returnSection: this.sectionIndex })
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
        replace({
          url: 'page/settings',
          params: JSON.stringify({ returnSection: this.sectionIndex })
        })
      }
    }
    if (fontProp) settingsBtnProps.font = fontProp
    createWidget(widget.BUTTON, settingsBtnProps)

    cursorY += 60

    // Bottom circular bezel spacer (100px) so bottom buttons scroll up comfortably
    createWidget(widget.FILL_RECT, {
      x: px(200),
      y: px(cursorY),
      w: px(80),
      h: px(100),
      color: COLOR_BG
    })
  },

  onDestroy() {
    if (this.keepAwakeEnabled) {
      try {
        resetDropWristScreenOff()
        resetPageBrightTime()
        setWakeUpRelaunch({ relaunch: false })
      } catch (e) {}
    }
  }
})
