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

import { Keyboard } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Dialog } from '@/components/ui/Dialog'

const SHORTCUTS: { keys: string[]; label: string }[] = [
  { keys: ['J', '↓'], label: '下一条' },
  { keys: ['K', '↑'], label: '上一条' },
  { keys: ['N'], label: '跳到下一条待审' },
  { keys: ['Enter', 'O'], label: '打开当前条目预览' },
  { keys: ['←', '→'], label: '预览中切换上一条 / 下一条' },
  { keys: ['Esc'], label: '关闭预览或弹窗' },
  { keys: ['?'], label: '显示本说明' },
]

/** 快捷键说明入口按钮（? 键同效），供两个审阅面板共用。 */
export function ReviewShortcutHelpButton({ onClick }: { onClick: () => void }) {
  return (
    <Button
      variant="outline"
      size="sm"
      onClick={onClick}
      aria-label="快捷键说明"
      title="快捷键说明（?）"
    >
      <Keyboard className="h-3.5 w-3.5" />
      快捷键
    </Button>
  )
}

/** 审阅键盘流说明（R-1）：素材审阅与镜头审片共用同一套按键。 */
export function ReviewShortcutHelp({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="审阅快捷键"
      description="在输入框中打字、输入法选词或弹窗打开时，快捷键不会触发。"
      footer={
        <Button variant="ghost" onClick={() => onOpenChange(false)}>
          关闭
        </Button>
      }
    >
      <ul className="space-y-2 py-2">
        {SHORTCUTS.map((s) => (
          <li key={s.label} className="flex items-center justify-between gap-4 text-sm">
            <span className="text-fg-secondary">{s.label}</span>
            <span className="flex shrink-0 gap-1">
              {s.keys.map((k) => (
                <kbd
                  key={k}
                  className="rounded-btn border border-border bg-bg-tertiary px-1.5 py-0.5 font-mono text-[11px] text-fg-primary"
                >
                  {k}
                </kbd>
              ))}
            </span>
          </li>
        ))}
      </ul>
    </Dialog>
  )
}
