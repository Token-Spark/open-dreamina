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

/**
 * IME（输入法）组合态守卫。
 *
 * 中文输入法（微软拼音等）在选词期间：Enter 是「选词上屏」、
 * 方向键是「候选翻页」、Esc 是「取消组合」，这些键在组合期到达
 * keydown 时 `isComposing` 为真、keyCode 为 229。业务快捷键
 * （提交、@ 选择器导航、标签添加等）必须先判组合态再接管，
 * 否则拼音串会被当成业务输入抢占。
 *
 * 规范（文本编辑规范第 1 条）：任何 Enter/方向键处理必须先判
 * IME 组合态（isComposing / keyCode 229）。
 */
export function isComposingKeyEvent(e: React.KeyboardEvent | KeyboardEvent): boolean {
  const native =
    (e as React.KeyboardEvent).nativeEvent ?? (e as KeyboardEvent)
  return native.isComposing || native.keyCode === 229
}
