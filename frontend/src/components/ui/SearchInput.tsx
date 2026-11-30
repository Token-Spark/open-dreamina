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

import { Search, X } from 'lucide-react'
import { Input } from '@/components/ui/Input'
import { cn } from '@/lib/utils'

export interface SearchInputProps {
  value: string
  onChange: (value: string) => void
  placeholder?: string
  /** 外层容器类名（如宽度）。 */
  className?: string
  /** 内层 input 追加类名（如 h-8 / text-xs）。 */
  inputClassName?: string
  'aria-label'?: string
}

/**
 * 搜索输入框：左侧搜索图标 + 有内容时右侧一键清除（×)。
 * 仅做受控输入与清除，防抖由调用方用 useDebouncedValue 接入查询。
 * 清除按钮带 aria-label，键盘可达；动效只用 transition-colors。
 */
export function SearchInput({
  value,
  onChange,
  placeholder,
  className,
  inputClassName,
  'aria-label': ariaLabel,
}: SearchInputProps) {
  return (
    <div className={cn('relative', className)}>
      <Search
        className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-muted"
        aria-hidden
      />
      <Input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={ariaLabel ?? placeholder ?? '搜索'}
        className={cn(inputClassName, 'pl-8', value ? 'pr-8' : undefined)}
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange('')}
          aria-label="清除搜索"
          className="absolute right-1 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full text-fg-muted transition-colors hover:bg-bg-secondary hover:text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fg-primary/20"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  )
}
