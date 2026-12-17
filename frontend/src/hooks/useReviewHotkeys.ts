// Copyright 2026 Open Dreamina Contributors
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

import { useEffect, useRef } from 'react'
import { isComposingKeyEvent } from '@/lib/ime'
import { REVIEW_ITEM_DOM_ID_PREFIX } from '@/lib/reviewJump'

export interface ReviewHotkeysOptions {
  /**
   * 是否启用。面板在 Lightbox / 对比弹窗等自有浮层打开时传 false；
   * 通用 Dialog 另由 DOM 守卫拦截（见下）。
   */
  enabled: boolean
  /** 当前筛选/可见顺序下的条目锚点 id（即卡片 DOM id 对应的条目 id）。 */
  itemIds: string[]
  /** 把焦点移到指定条目（滚动 + 聚焦，必要时先展开分页）。 */
  onFocusItem: (itemId: string) => void
  /** 跳到下一条待审；currentId 为当前焦点条目（无则为 null）。 */
  onNextPending: (currentId: string | null) => void
  /** 打开当前焦点条目的全屏预览（Enter / o）。 */
  onOpenItem?: (itemId: string) => void
  /** 显示快捷键说明（?）。 */
  onShowHelp: () => void
}

/** 事件目标是否在可编辑控件内：输入框、文本域、下拉、富文本编辑区。 */
function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  return target.closest('input, textarea, select, [contenteditable="true"]') != null
}

/**
 * 审阅连续键盘流（R-1）：j/k（或 ↓/↑）在条目间移动焦点，
 * n 跳下一条待审，Enter/o 打开预览，? 显示快捷键说明。
 *
 * 铁律守卫，任一命中即不接管按键：
 * - IME 组合态（isComposing / keyCode 229，文本编辑规范第 1 条）；
 * - 焦点在 input / textarea / select / contentEditable 内（打字优先）；
 * - 带 Ctrl / ⌘ / Alt 的组合键（浏览器与系统快捷键优先）；
 * - 任意模态 Dialog 打开时（role="dialog" + aria-modal）；
 *   Lightbox 无此标记，由面板经 enabled 关闭（其方向键步进不受影响）。
 *
 * 焦点位置以实际 DOM 焦点为准；焦点不在卡片上时沿用上次键盘移动的
 * 游标，使连续按键不依赖滚动动画完成。无游标时 j 落到第一条、k 落到最后一条，
 * 两端不循环（与 Lightbox 的循环步进不同，列表移动到头即停，避免迷失位置）。
 */
export function useReviewHotkeys({
  enabled,
  itemIds,
  onFocusItem,
  onNextPending,
  onOpenItem,
  onShowHelp,
}: ReviewHotkeysOptions) {
  const cursorRef = useRef<string | null>(null)
  // 回调与列表经 ref 读取，避免每次渲染重绑监听
  const latestRef = useRef({ itemIds, onFocusItem, onNextPending, onOpenItem, onShowHelp })
  latestRef.current = { itemIds, onFocusItem, onNextPending, onOpenItem, onShowHelp }

  useEffect(() => {
    if (!enabled) return

    const currentId = (): string | null => {
      const { itemIds: ids } = latestRef.current
      const active = document.activeElement
      if (active instanceof HTMLElement && active.id.startsWith(REVIEW_ITEM_DOM_ID_PREFIX)) {
        const id = active.id.slice(REVIEW_ITEM_DOM_ID_PREFIX.length)
        if (ids.includes(id)) return id
      }
      return cursorRef.current && ids.includes(cursorRef.current) ? cursorRef.current : null
    }

    const move = (delta: number) => {
      const { itemIds: ids, onFocusItem: focusItem } = latestRef.current
      if (ids.length === 0) return
      const cur = currentId()
      const nextIndex =
        cur == null
          ? delta > 0
            ? 0
            : ids.length - 1
          : Math.min(ids.length - 1, Math.max(0, ids.indexOf(cur) + delta))
      const nextId = ids[nextIndex]
      cursorRef.current = nextId
      focusItem(nextId)
    }

    const onKey = (e: KeyboardEvent) => {
      if (isComposingKeyEvent(e)) return
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (isEditableTarget(e.target)) return
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return

      // ? 在部分键盘布局下只报 Shift+/，一并认作说明键
      const key =
        e.key === '/' && e.shiftKey ? '?' : e.key.length === 1 ? e.key.toLowerCase() : e.key
      switch (key) {
        case 'j':
        case 'ArrowDown':
          e.preventDefault()
          move(1)
          break
        case 'k':
        case 'ArrowUp':
          e.preventDefault()
          move(-1)
          break
        case 'n':
          e.preventDefault()
          latestRef.current.onNextPending(currentId())
          break
        case '?':
          e.preventDefault()
          latestRef.current.onShowHelp()
          break
        case 'Enter':
        case 'o': {
          // Enter 只在焦点正落在卡片本身时接管，避免抢按钮/链接的默认激活
          const cur = currentId()
          const active = document.activeElement
          const focusOnCard =
            active instanceof HTMLElement &&
            active.id === `${REVIEW_ITEM_DOM_ID_PREFIX}${cur ?? ''}`
          if (cur && latestRef.current.onOpenItem && (key === 'o' || focusOnCard)) {
            e.preventDefault()
            latestRef.current.onOpenItem(cur)
          }
          break
        }
        default:
          break
      }
    }

    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [enabled])
}
