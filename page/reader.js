import {
  createWidget,
  deleteWidget,
  widget,
  align,
  text_style,
  getTextLayout,
  prop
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
import {
  loadUnifiedPrayer,
  normalizePrayerId,
  getLastLoadError
} from '../utils/prayer-loader'
import { getFontAssetPath, getFontLineHeightRatio } from '../utils/fonts'
import {
  formatBlockText,
  reverseHebrewVisual,
  stripNiqqud,
  estimateFontRows
} from '../utils/text-format'
import { loadSettings, saveBookmark, clearBookmark } from '../utils/settings'
import { getTheme } from '../utils/theme'

const WIN_SPAN = 9000
const REBASE_TOP = 2000
const REBASE_BOTTOM = 2400
const MOUNT_PAD = 140
const BG_STRIP_COUNT = 6
const BG_STRIP_H = 2048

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

function probeFontLineHeight(textSize, fontProp, bgColor, fontId) {
  const ratioFloor = Math.ceil(textSize * getFontLineHeightRatio(fontId))
  const sampleText = 'בָּרוּךְ\nאַתָּה'
  let probe = null
  let measured = 0
  try {
    const props = {
      x: px(-600),
      y: 0,
      w: px(384),
      h: px(Math.max(140, textSize * 4)),
      color: typeof bgColor === 'number' ? bgColor : 0x000000,
      text_size: px(textSize),
      line_space: 0,
      align_h: align.RIGHT,
      align_v: align.TOP,
      text_style: text_style.WRAP,
      text: sampleText
    }
    if (fontProp) props.font = fontProp
    probe = createWidget(widget.TEXT, props)

    if (probe && typeof probe.enableCursor === 'function') {
      try {
        probe.enableCursor(true)
      } catch (e) {}
    }

    if (probe && typeof probe.getLineHeight === 'function') {
      measured = probe.getLineHeight() || 0
    }

    if (
      probe &&
      typeof probe.setCursorPos === 'function' &&
      typeof probe.getCursorY === 'function'
    ) {
      try {
        probe.setCursorPos(0)
        const y0 = probe.getCursorY()
        probe.setCursorPos(sampleText.length)
        const y1 = probe.getCursorY()
        if (typeof y0 === 'number' && typeof y1 === 'number' && y1 - y0 > measured) {
          measured = y1 - y0
        }
      } catch (e) {}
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

  if (measured >= textSize * 0.95 && measured <= textSize * 2.0) {
    return Math.max(ratioFloor, Math.ceil(measured))
  }
  return ratioFloor
}

function measureBlockHeight(
  displayText,
  blockTextSize,
  blockLineSpace,
  textWidth,
  isNote,
  settings,
  baseLineH,
  isInlineBreak
) {
  const bottomPad = isInlineBreak
    ? 4
    : isNote
      ? 8
      : Math.max(12, Math.ceil(baseLineH * 0.35))

  if (settings.font !== 'system') {
    const rows = estimateFontRows(displayText, blockTextSize, textWidth, settings.font)
    const extraMultiRowPad =
      !isInlineBreak && !isNote && rows >= 4 ? Math.ceil(baseLineH * 0.25) : 0
    return (
      Math.ceil(rows * baseLineH + Math.max(0, rows - 1) * blockLineSpace) +
      bottomPad +
      extraMultiRowPad
    )
  }

  const layoutFull = getTextLayout(displayText, {
    text_size: px(blockTextSize),
    text_width: px(textWidth),
    wrapped: 1
  })
  const layoutStripped = getTextLayout(stripNiqqud(displayText), {
    text_size: px(blockTextSize),
    text_width: px(textWidth),
    wrapped: 1
  })
  const rows = Math.max(
    1,
    (layoutFull && layoutFull.rows) || 1,
    (layoutStripped && layoutStripped.rows) || 1
  )
  const hRaw = Math.max(
    (layoutFull && layoutFull.height) || 0,
    (layoutStripped && layoutStripped.height) || 0
  )
  const sysLineH = hRaw > 0 ? Math.max(baseLineH, hRaw / rows) : baseLineH
  const extraMultiRowPad =
    !isInlineBreak && !isNote && rows >= 4 ? Math.ceil(sysLineH * 0.25) : 0
  return (
    Math.ceil(rows * sysLineH + Math.max(0, rows - 1) * blockLineSpace) +
    bottomPad +
    extraMultiRowPad
  )
}

Page({
  onInit(params) {
    const parsed = parseParams(params)
    this.rawPrayerId =
      typeof parsed.prayer === 'string' && parsed.prayer ? parsed.prayer : 'birkat_hamazon'
    this.prayerId = normalizePrayerId(this.rawPrayerId)
    this.legacyChapterId = this.rawPrayerId !== this.prayerId ? this.rawPrayerId : null
    this.jumpToLast = parsed.section === 'last'
    this.targetSection =
      typeof parsed.section === 'number'
        ? parsed.section
        : this.prayerId === 'birkat_hamazon' && !this.jumpToLast
          ? 1
          : 0
    this.initialScrollY =
      typeof parsed.scrollY === 'number' && parsed.scrollY > 0 ? parsed.scrollY : null
    this.initialExtrasOpen = Boolean(parsed.extrasOpen)

    this.settings = null
    this.theme = null
    this.fontProp = undefined
    this.ctx = null
    this.prayer = null
    this.bodyLineH = 48
    this.noteLineH = 38
    this.pxScale = px(100) / 100 || 1

    this.extrasOpenMap = {}
    this.items = []
    this.mountedWidgets = []
    this.bgStrips = []
    this.renderedSections = []
    this.sectionOffsets = {}
    this.totalHeight = 0
    this.maxGlobalScrollY = 0
    this.winStart = 0
    this.winEnd = 0
    this.renderGen = 0
    this.isRebasing = false
    this.lastRebaseMs = 0
    this.prevRawTop = 0
    this.sameTopTicks = 0

    this.scrollTimers = []
    this.saveInterval = null
    this.rebaseInterval = null
    this.skipBookmarkSave = false
    this.prayerTitle = ''
    this.dateKey = ''
    this.activeNusach = 'ashkenaz'
    this.keepAwakeEnabled = false
  },

  clearScrollTimers() {
    if (Array.isArray(this.scrollTimers)) {
      for (let t = 0; t < this.scrollTimers.length; t++) {
        try {
          clearTimeout(this.scrollTimers[t])
        } catch (e) {}
      }
      this.scrollTimers = []
    }
  },

  getCurrentGlobalY() {
    let localTop = 0
    try {
      const rawTop = getScrollTop()
      if (typeof rawTop === 'number' && isFinite(rawTop)) {
        localTop = Math.round(Math.abs(rawTop) / this.pxScale)
      }
    } catch (e) {}
    return Math.max(0, Math.min(this.maxGlobalScrollY, this.winStart + localTop))
  },

  persistCurrentScroll() {
    if (this.skipBookmarkSave || !this.prayerId || !this.dateKey) return
    try {
      const scrolledY = this.getCurrentGlobalY()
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

  buildLayoutItems() {
    const settings = this.settings
    const theme = this.theme
    const fontProp = this.fontProp
    const ctx = this.ctx
    const prayer = this.prayer
    const sections = prayer.sections

    const textWidth = 384
    const textX = 46
    const noteTextSize = Math.max(22, settings.textSize - 6)
    const lineSpace = Math.round(settings.textSize * 0.14)
    const noteLineSpace = Math.round(noteTextSize * 0.12)
    const bodyLineH = this.bodyLineH
    const noteLineH = this.noteLineH

    const items = []
    const renderedSections = []
    const sectionOffsets = {}

    // Top prayer header
    const pageHeaderProps = {
      x: px(76),
      w: px(328),
      h: px(38),
      color: theme.accent,
      text_size: px(27),
      align_h: align.CENTER_H,
      align_v: align.CENTER_V,
      text_style: text_style.ELLIPSIS,
      text: uiLabel(prayer.title || '', settings, 24)
    }
    if (fontProp) pageHeaderProps.font = fontProp
    items.push({ kind: 'text', y: 40, h: 38, props: pageHeaderProps })

    // Quick Sections pill right below title
    const quickSecProps = {
      x: px(130),
      w: px(220),
      h: px(42),
      radius: px(21),
      normal_color: theme.btn,
      press_color: theme.btnPress,
      color: theme.accent,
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
    if (fontProp) quickSecProps.font = fontProp
    items.push({ kind: 'button', y: 82, h: 42, props: quickSecProps })

    let cursorY = 136
    let renderedCount = 0

    for (let s = 0; s < sections.length; s++) {
      const section = sections[s]
      if (!isBlockActive(section, ctx)) continue

      const activeBlocks = []
      for (let i = 0; i < section.blocks.length; i++) {
        if (isBlockActive(section.blocks[i], ctx)) {
          activeBlocks.push(section.blocks[i])
        }
      }
      if (activeBlocks.length === 0) continue

      if (renderedCount > 0) {
        cursorY += 12
        items.push({
          kind: 'rect',
          y: cursorY,
          h: 2,
          props: {
            x: px(110),
            w: px(260),
            h: px(2),
            color: theme.divider
          }
        })
        cursorY += 12
        sectionOffsets[s] = cursorY
      } else {
        sectionOffsets[s] = 0
      }

      renderedSections.push({
        index: s,
        id: section.id,
        title: section.title,
        sourceChapter: section.sourceChapter || '',
        offsetY: cursorY
      })

      // Per-section amidahExtras collapsible tray (in-place toggle without page replace)
      if (Array.isArray(section.amidahExtras) && section.amidahExtras.length > 0) {
        const activeExtras = []
        for (let e = 0; e < section.amidahExtras.length; e++) {
          const extra = section.amidahExtras[e]
          if (!isBlockActive(extra, ctx)) continue
          const eBlocks = []
          for (let b = 0; b < extra.blocks.length; b++) {
            if (isBlockActive(extra.blocks[b], ctx)) {
              eBlocks.push(extra.blocks[b])
            }
          }
          if (eBlocks.length > 0) {
            activeExtras.push({ id: extra.id, title: extra.title, blocks: eBlocks })
          }
        }

        if (activeExtras.length > 0) {
          const secId = section.id
          const isOpen = Boolean(this.extrasOpenMap[secId])
          const trayLabel = isOpen ? '- תוספות לעמידה' : '+ תוספות לעמידה'
          const trayBtnProps = {
            x: px(106),
            w: px(268),
            h: px(38),
            radius: px(19),
            normal_color: theme.subtleBtn,
            press_color: theme.subtlePress,
            color: isOpen ? theme.accent : theme.muted,
            text_size: px(20),
            text: uiLabel(trayLabel, settings, 22),
            click_func: () => {
              const curY = this.getCurrentGlobalY()
              this.extrasOpenMap[secId] = !this.extrasOpenMap[secId]
              this.buildLayoutItems()
              this.renderWindow(curY, true)
            }
          }
          if (fontProp) trayBtnProps.font = fontProp
          items.push({ kind: 'button', y: cursorY, h: 38, props: trayBtnProps })
          cursorY += 46

          if (isOpen) {
            for (let ex = 0; ex < activeExtras.length; ex++) {
              const extra = activeExtras[ex]
              const exHeaderProps = {
                x: px(textX),
                w: px(textWidth),
                h: px(28),
                color: theme.accent,
                text_size: px(noteTextSize),
                align_h: align.RIGHT,
                align_v: align.CENTER_V,
                text_style: text_style.ELLIPSIS,
                text: uiLabel('• ' + extra.title, settings, 28)
              }
              if (fontProp) exHeaderProps.font = fontProp
              items.push({ kind: 'text', y: cursorY, h: 28, props: exHeaderProps })
              cursorY += 30

              for (let eb = 0; eb < extra.blocks.length; eb++) {
                const exBlock = extra.blocks[eb]
                const exIsNote = exBlock.type === 'note'
                const exSize = exIsNote ? noteTextSize : settings.textSize
                const exLineSpace = exIsNote ? noteLineSpace : lineSpace
                const exBaseH = exIsNote ? noteLineH : bodyLineH
                const exText = formatBlockText(exBlock.text, settings, ctx)
                const exBoxH = measureBlockHeight(
                  exText,
                  exSize,
                  exLineSpace,
                  textWidth,
                  exIsNote,
                  settings,
                  exBaseH,
                  Boolean(exBlock.inlineBreak)
                )
                const exWidgetProps = {
                  x: px(textX),
                  w: px(textWidth),
                  h: px(exBoxH),
                  color: exIsNote ? theme.muted : theme.text,
                  text_size: px(exSize),
                  line_space: px(exLineSpace),
                  align_h: align.RIGHT,
                  align_v: align.TOP,
                  text_style: text_style.WRAP,
                  text: exText
                }
                if (fontProp) exWidgetProps.font = fontProp
                items.push({ kind: 'text', y: cursorY, h: exBoxH, props: exWidgetProps })
                cursorY += exBoxH + (exBlock.inlineBreak ? 2 : 4)
              }
              cursorY += 6
            }

            items.push({
              kind: 'rect',
              y: cursorY,
              h: 1,
              props: {
                x: px(130),
                w: px(220),
                h: px(1),
                color: theme.subtleDivider
              }
            })
            cursorY += 10
          }
        }
      }

      const titleProps = {
        x: px(68),
        w: px(344),
        h: px(34),
        color: theme.accent,
        text_size: px(24),
        align_h: align.CENTER_H,
        align_v: align.CENTER_V,
        text_style: text_style.ELLIPSIS,
        text: uiLabel(section.title, settings, 24)
      }
      if (fontProp) titleProps.font = fontProp
      items.push({ kind: 'text', y: cursorY, h: 34, props: titleProps })
      cursorY += 38
      renderedCount += 1

      for (let i = 0; i < activeBlocks.length; i++) {
        const block = activeBlocks[i]
        const nextBlock = i + 1 < activeBlocks.length ? activeBlocks[i + 1] : null

        if (block.highlight && block.label) {
          const labelProps = {
            x: px(textX),
            w: px(textWidth),
            h: px(28),
            color: theme.accent,
            text_size: px(22),
            align_h: align.RIGHT,
            align_v: align.CENTER_V,
            text_style: text_style.ELLIPSIS,
            text: uiLabel('• ' + block.label, settings, 28)
          }
          if (fontProp) labelProps.font = fontProp
          items.push({ kind: 'text', y: cursorY, h: 28, props: labelProps })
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
          baseLineH,
          Boolean(block.inlineBreak)
        )

        if (block.highlight) {
          const hlH = Math.max(24, boxHeight - 10)
          items.push({
            kind: 'rect',
            y: cursorY + 4,
            h: hlH,
            props: {
              x: px(436),
              w: px(5),
              h: px(hlH),
              radius: px(2),
              color: theme.accent
            }
          })
        }

        const widgetProps = {
          x: px(textX),
          w: px(textWidth),
          h: px(boxHeight),
          color: block.highlight ? theme.accent : isNote ? theme.muted : theme.text,
          text_size: px(blockTextSize),
          line_space: px(blockLineSpace),
          align_h: align.RIGHT,
          align_v: align.TOP,
          text_style: text_style.WRAP,
          text: displayText
        }
        if (fontProp) widgetProps.font = fontProp
        items.push({ kind: 'text', y: cursorY, h: boxHeight, props: widgetProps })

        const isSeamlessPair =
          block.highlight && nextBlock && nextBlock.highlight && !nextBlock.label
        const gap = block.inlineBreak ? 2 : isNote || isSeamlessPair ? 4 : 10
        cursorY += boxHeight + gap
      }
    }

    cursorY += 14

    // Bottom finish action (no chapter walls in unified one-pager)
    const finishBtnProps = {
      x: px(72),
      w: px(336),
      h: px(72),
      radius: px(36),
      normal_color: theme.accentBtn,
      press_color: theme.accentPress,
      color: theme.accentBtnText,
      text_size: px(28),
      text: uiLabel('סיום', settings, 14),
      click_func: () => {
        this.skipBookmarkSave = true
        clearBookmark()
        back()
      }
    }
    if (fontProp) finishBtnProps.font = fontProp
    items.push({ kind: 'button', y: cursorY, h: 72, props: finishBtnProps })
    cursorY += 86

    // Utility row: Sections & Settings
    const sectionsBtnProps = {
      x: px(246),
      w: px(178),
      h: px(60),
      radius: px(30),
      normal_color: theme.btn,
      press_color: theme.btnPress,
      color: theme.muted,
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
    items.push({ kind: 'button', y: cursorY, h: 60, props: sectionsBtnProps })

    const settingsBtnProps = {
      x: px(56),
      w: px(178),
      h: px(60),
      radius: px(30),
      normal_color: theme.btn,
      press_color: theme.btnPress,
      color: theme.muted,
      text_size: px(24),
      text: uiLabel('הגדרות', settings, 14),
      click_func: () => {
        const curY = this.getCurrentGlobalY()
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
    items.push({ kind: 'button', y: cursorY, h: 60, props: settingsBtnProps })

    cursorY += 60

    this.items = items
    this.renderedSections = renderedSections
    this.sectionOffsets = sectionOffsets
    this.totalHeight = cursorY + 100
    this.maxGlobalScrollY = Math.max(0, this.totalHeight - 480)
  },

  renderWindow(targetGlobalY, isJump) {
    if (this.isRebasing) return
    this.isRebasing = true
    this.renderGen += 1
    const myGen = this.renderGen
    this.clearScrollTimers()

    try {
      const gY = Math.max(0, Math.min(this.maxGlobalScrollY, Math.round(targetGlobalY || 0)))
      let winStart = 0
      let winEnd = this.totalHeight
      if (this.totalHeight > WIN_SPAN) {
        winStart = Math.max(
          0,
          Math.min(this.totalHeight - WIN_SPAN, gY - Math.floor(WIN_SPAN / 2))
        )
        winEnd = Math.min(this.totalHeight, winStart + WIN_SPAN)
      }
      const winLen = Math.max(480, winEnd - winStart)

      // Delete previously mounted window widgets
      for (let i = 0; i < this.mountedWidgets.length; i++) {
        try {
          deleteWidget(this.mountedWidgets[i])
        } catch (e) {}
      }
      this.mountedWidgets = []

      // Reposition reusable Light Mode background strips behind mounted widgets
      if (this.theme && this.theme.isLight && this.bgStrips.length > 0) {
        const bgEnd = winEnd < this.totalHeight ? winLen + 360 : winLen
        for (let k = 0; k < this.bgStrips.length; k++) {
          const strip = this.bgStrips[k]
          const by = -480 + k * BG_STRIP_H
          try {
            if (by < bgEnd) {
              const sh = Math.min(BG_STRIP_H, bgEnd - by)
              strip.setProperty(prop.MORE, {
                x: 0,
                y: px(by),
                w: px(480),
                h: px(sh),
                color: this.theme.bg
              })
              strip.setProperty(prop.VISIBLE, true)
            } else {
              strip.setProperty(prop.MORE, {
                x: 0,
                y: px(-480),
                w: px(480),
                h: px(1),
                color: this.theme.bg
              })
              strip.setProperty(prop.VISIBLE, false)
            }
          } catch (e) {}
        }
      }

      // Mount visible items within sliding window + pad
      const minY = winStart - MOUNT_PAD
      const maxY = winEnd + MOUNT_PAD
      for (let i = 0; i < this.items.length; i++) {
        const item = this.items[i]
        if (item.y + item.h < minY || item.y > maxY) continue

        const wProps = {}
        const keys = Object.keys(item.props)
        for (let k = 0; k < keys.length; k++) {
          const key = keys[k]
          wProps[key] = item.props[key]
        }
        wProps.y = px(item.y - winStart)

        const wType =
          item.kind === 'button'
            ? widget.BUTTON
            : item.kind === 'rect'
              ? widget.FILL_RECT
              : widget.TEXT
        const w = createWidget(wType, wProps)
        if (w) this.mountedWidgets.push(w)
      }

      // Bottom anchor so local scrollable extent equals winLen exactly
      const anchor = createWidget(widget.FILL_RECT, {
        x: px(200),
        y: px(Math.max(0, winLen - 10)),
        w: px(80),
        h: px(10),
        color: this.theme.bg
      })
      if (anchor) this.mountedWidgets.push(anchor)

      this.winStart = winStart
      this.winEnd = winEnd
      const localY = Math.max(0, gY - winStart)
      this.prevRawTop = localY
      this.sameTopTicks = 0
      this.lastRebaseMs = Date.now()

      const targetPx = -Math.abs(px(localY))
      try {
        scrollTo({ y: targetPx })
      } catch (e) {}

      if (isJump) {
        const delays = [0, 80, 200]
        for (let t = 0; t < delays.length; t++) {
          const timerId = setTimeout(() => {
            if (this.renderGen !== myGen) return
            try {
              scrollTo({ y: targetPx })
            } catch (e) {}
          }, delays[t])
          this.scrollTimers.push(timerId)
        }
      } else {
        const driftTimer = setTimeout(() => {
          if (this.renderGen !== myGen) return
          try {
            const rawTop = getScrollTop()
            const curLocal =
              typeof rawTop === 'number' && isFinite(rawTop)
                ? Math.round(Math.abs(rawTop) / this.pxScale)
                : localY
            if (Math.abs(curLocal - localY) > 6) {
              scrollTo({ y: targetPx })
            }
          } catch (e) {}
        }, 40)
        this.scrollTimers.push(driftTimer)
      }
    } finally {
      this.isRebasing = false
    }
  },

  checkRebase(fromComplete) {
    if (this.isRebasing) return
    if (this.winStart === 0 && this.winEnd >= this.totalHeight) return
    if (Date.now() - this.lastRebaseMs < 350) return

    let localTop = 0
    try {
      const rawTop = getScrollTop()
      if (typeof rawTop !== 'number' || !isFinite(rawTop)) return
      localTop = Math.max(0, Math.round(Math.abs(rawTop) / this.pxScale))
    } catch (e) {
      return
    }

    if (Math.abs(localTop - this.prevRawTop) <= 2) {
      this.sameTopTicks += 1
    } else {
      this.sameTopTicks = 0
      this.prevRawTop = localTop
    }

    const winLen = Math.max(480, this.winEnd - this.winStart)
    const nearEdge =
      (this.winStart > 0 && localTop < 600) ||
      (this.winEnd < this.totalHeight && localTop > winLen - 900)
    const inRebaseZone =
      (this.winStart > 0 && localTop < REBASE_TOP) ||
      (this.winEnd < this.totalHeight && localTop > winLen - REBASE_BOTTOM)

    if (nearEdge || (inRebaseZone && (fromComplete || this.sameTopTicks >= 1))) {
      this.renderWindow(this.winStart + localTop, false)
    }
  },

  build() {
    const settings = loadSettings()
    const theme = getTheme(settings.theme)
    const fontProp = getFontAssetPath(settings.font)
    this.settings = settings
    this.theme = theme
    this.fontProp = fontProp
    this.activeNusach = settings.nusach || 'ashkenaz'
    this.keepAwakeEnabled = Boolean(settings.keepAwake)

    if (this.keepAwakeEnabled) {
      try {
        setPageBrightTime({ brightTime: 600000 })
        pauseDropWristScreenOff({ duration: 0 })
        setWakeUpRelaunch({ relaunch: true })
      } catch (e) {}
    }

    // 1. Compute calendar context FIRST so unified prayer assembly picks Hallel/Musaf accurately
    const clock = readWatchDateTime()
    this.dateKey = `${clock.year}-${clock.month}-${clock.day}`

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
    this.ctx = ctx

    // 2. Load unified prayer
    const prayer = loadUnifiedPrayer(this.activeNusach, this.prayerId, ctx)
    this.prayer = prayer

    if (!prayer || !Array.isArray(prayer.sections) || prayer.sections.length === 0) {
      try {
        setScrollMode({ mode: SCROLL_MODE_FREE })
      } catch (e) {}
      if (theme.isLight) {
        createWidget(widget.FILL_RECT, {
          x: 0,
          y: px(-480),
          w: px(480),
          h: px(1200),
          color: theme.bg
        })
      }
      createWidget(widget.PAGE_SCROLLBAR, {})

      const errProps = {
        x: px(60),
        y: px(140),
        w: px(360),
        h: px(76),
        color: theme.accent,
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
        color: theme.muted,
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
        normal_color: theme.accentBtn,
        press_color: theme.accentPress,
        color: theme.accentBtnText,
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

    this.prayerTitle = prayer.title || ''

    // 3. Configure free scrolling with rebase callbacks (fallback if options unsupported)
    try {
      setScrollMode({
        mode: SCROLL_MODE_FREE,
        options: {
          modeParams: {
            scroll_frame_func: () => {
              this.sameTopTicks = 0
            },
            scroll_complete_func: () => {
              this.checkRebase(true)
            }
          }
        }
      })
    } catch (e) {
      setScrollMode({ mode: SCROLL_MODE_FREE })
    }

    // 4. Pre-create reusable Light Mode background strips ONCE behind everything, then PAGE_SCROLLBAR
    this.bgStrips = []
    if (theme.isLight) {
      for (let k = 0; k < BG_STRIP_COUNT; k++) {
        const strip = createWidget(widget.FILL_RECT, {
          x: 0,
          y: px(-480),
          w: px(480),
          h: px(1),
          color: theme.bg
        })
        if (strip) this.bgStrips.push(strip)
      }
    }
    createWidget(widget.PAGE_SCROLLBAR, {})

    // 5. Probe font line heights accurately
    const noteTextSize = Math.max(22, settings.textSize - 6)
    this.bodyLineH = probeFontLineHeight(settings.textSize, fontProp, theme.bg, settings.font)
    this.noteLineH = probeFontLineHeight(noteTextSize, fontProp, theme.bg, settings.font)

    if (this.initialExtrasOpen) {
      for (let s = 0; s < prayer.sections.length; s++) {
        const sec = prayer.sections[s]
        if (Array.isArray(sec.amidahExtras) && sec.amidahExtras.length > 0) {
          this.extrasOpenMap[sec.id] = true
          break
        }
      }
    }

    // 6. Build full virtual layout
    this.buildLayoutItems()

    // 7. Compute initial jump position
    let jumpY = 0
    if (this.legacyChapterId) {
      let chapterOffset = null
      for (let i = 0; i < this.renderedSections.length; i++) {
        if (this.renderedSections[i].sourceChapter === this.legacyChapterId) {
          chapterOffset = this.renderedSections[i].offsetY
          break
        }
      }
      if (typeof chapterOffset === 'number') {
        jumpY = Math.max(0, chapterOffset - 42) + (this.initialScrollY || 0)
      } else if (typeof this.initialScrollY === 'number' && this.initialScrollY > 0) {
        jumpY = this.initialScrollY
      }
    } else if (typeof this.initialScrollY === 'number' && this.initialScrollY > 0) {
      jumpY = this.initialScrollY
    } else if (this.jumpToLast && this.renderedSections.length > 0) {
      const lastSec = this.renderedSections[this.renderedSections.length - 1]
      jumpY = Math.max(0, lastSec.offsetY - 42)
    } else if (
      this.targetSection > 0 &&
      typeof this.sectionOffsets[this.targetSection] === 'number'
    ) {
      jumpY = Math.max(0, this.sectionOffsets[this.targetSection] - 42)
    }
    jumpY = Math.max(0, Math.min(this.maxGlobalScrollY, jumpY))

    // 8. Mount initial sliding window & jump
    this.renderWindow(jumpY, true)

    // 9. Periodic rebase guard & automatic bookmark saver
    this.rebaseInterval = setInterval(() => {
      this.checkRebase(false)
    }, 250)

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
    if (this.rebaseInterval) {
      try {
        clearInterval(this.rebaseInterval)
      } catch (e) {}
      this.rebaseInterval = null
    }
    this.clearScrollTimers()
    if (this.keepAwakeEnabled) {
      try {
        resetDropWristScreenOff()
        resetPageBrightTime()
        setWakeUpRelaunch({ relaunch: false })
      } catch (e) {}
    }
  }
})
