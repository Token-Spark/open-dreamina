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

import { useEffect, useMemo, useState } from 'react'
import {
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Loader2,
  XCircle,
  AlertTriangle,
} from 'lucide-react'
import {
  useReviewSessions,
  useReviewItems,
  useDeleteReviewSession,
  useRescanReviewSession,
  useUpdateReviewSession,
  useUpdateReviewItem,
  useBatchUpdateReviewItems,
} from '@/hooks/useReviews'
import type { ReviewItem, ReviewSession, ReviewStatus } from '@/api/reviews'
import { reviewItemFileUrl } from '@/api/reviews'
import { ReviewItemCard, STATUS_META } from '@/components/review/ReviewItemCard'
import { FilterPill } from '@/components/reviewCenter/FilterPill'
import { ReviewProgress } from '@/components/reviewCenter/ReviewProgress'
import { SessionListPanel } from '@/components/reviewCenter/SessionListPanel'
import type { SessionListItem } from '@/components/reviewCenter/SessionListPanel'
import { SessionToolbar } from '@/components/reviewCenter/SessionToolbar'
import { SummaryDot } from '@/components/reviewCenter/SummaryDot'
import { reviewItemDomId, scrollToReviewItem } from '@/lib/reviewJump'
import { ImageLightbox, type LightboxItem } from '@/components/ImageLightbox'
import { useReviewHotkeys } from '@/hooks/useReviewHotkeys'
import {
  ReviewShortcutHelp,
  ReviewShortcutHelpButton,
} from '@/components/reviewCenter/ReviewShortcutHelp'
import { Button } from '@/components/ui/Button'
import { Dialog } from '@/components/ui/Dialog'
import { toast } from '@/stores/uiStore'
import { toApiError } from '@/api/client'

type StatusFilter = ReviewStatus | 'all'

/** 条目 → Lightbox 预览项：单条与画廊步进共用同一份映射。 */
function toLightboxItem(item: ReviewItem): LightboxItem {
  return {
    url: reviewItemFileUrl(item.id),
    type: item.mime_type?.startsWith('video/')
      ? 'video'
      : item.mime_type?.startsWith('audio/')
        ? 'audio'
        : 'image',
    title: item.file_name,
    meta: {
      状态: STATUS_META[item.status].label,
      大小: item.file_size ? `${(item.file_size / 1024 / 1024).toFixed(1)} MB` : undefined,
      尺寸: item.width && item.height ? `${item.width}×${item.height}` : undefined,
      时长: item.duration ? `${item.duration.toFixed(1)}s` : undefined,
      修改意见: item.feedback || undefined,
    },
  }
}

const STATUS_FILTERS: { key: StatusFilter; label: string; icon: typeof Clock }[] = [
  { key: 'all', label: '全部', icon: ClipboardCheck },
  { key: 'pending', label: '待审', icon: Clock },
  { key: 'approved', label: '通过', icon: CheckCircle2 },
  { key: 'needs_revision', label: '需修改', icon: AlertTriangle },
  { key: 'rejected', label: '驳回', icon: XCircle },
]

/** 审阅中心的素材审阅面板：会话列表 + 条目审核（状态标记与修改意见）。 */
export function MaterialReviewPanel({
  selectedId,
  onSelectSession,
}: {
  selectedId: string | null
  onSelectSession: (id: string | null) => void
}) {
  const { data: sessions, isLoading: sessionsLoading } = useReviewSessions()
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [openItem, setOpenItem] = useState<ReviewItem | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<ReviewSession | null>(null)
  // R-5「下一条待审」跳转目标：切筛选后待条目加载完再定位
  const [jumpTargetId, setJumpTargetId] = useState<string | null>(null)
  const [awaitingJump, setAwaitingJump] = useState(false)
  const [showShortcutHelp, setShowShortcutHelp] = useState(false)

  // 切换会话（含新建后自动选中）时回到全部状态
  useEffect(() => {
    setStatusFilter('all')
  }, [selectedId])

  const listItems = useMemo<SessionListItem[]>(
    () =>
      (sessions ?? []).map((s) => ({
        id: s.id,
        title: s.title,
        pathLabel: s.folder_path.split(/[\\/]/).pop() || s.folder_path,
        completed: s.status === 'completed',
        statPrimary: `${s.item_count} 个文件`,
        statSecondary: s.summary?.reviewed != null ? `${s.summary.reviewed} 已审` : undefined,
        updatedAt: s.updated_at,
      })),
    [sessions],
  )

  const currentSession = sessions?.find((s) => s.id === selectedId) ?? null

  const { data: items, isLoading: itemsLoading } = useReviewItems(
    selectedId,
    statusFilter === 'all' ? undefined : statusFilter,
  )

  const deleteMutation = useDeleteReviewSession()
  const rescanMutation = useRescanReviewSession()
  const updateSessionMutation = useUpdateReviewSession()
  const updateItemMutation = useUpdateReviewItem(selectedId ?? '')
  const batchUpdateMutation = useBatchUpdateReviewItems(selectedId ?? '')

  // 切回「全部」筛选后，待条目加载完再定位第一条待审
  useEffect(() => {
    if (!awaitingJump) return
    if (itemsLoading) return
    const target = (items ?? []).find((i) => i.status === 'pending')
    setAwaitingJump(false)
    if (target) setJumpTargetId(target.id)
    else toast('没有待审条目', 'default')
  }, [awaitingJump, items, itemsLoading])

  // 定位到目标条目：渲染出后再滚动；加载完成仍找不到时放弃（避免残留目标反复触发）
  useEffect(() => {
    if (!jumpTargetId) return
    if (scrollToReviewItem(jumpTargetId)) setJumpTargetId(null)
    else if (!itemsLoading) setJumpTargetId(null)
  }, [jumpTargetId, items, itemsLoading])

  async function handleDelete() {
    if (!confirmDelete) return
    try {
      await deleteMutation.mutateAsync(confirmDelete.id)
      if (selectedId === confirmDelete.id) onSelectSession(null)
      toast('已删除审阅会话', 'success')
    } catch (e) {
      toast(toApiError(e).message, 'error')
    } finally {
      setConfirmDelete(null)
    }
  }

  async function handleRescan() {
    if (!currentSession) return
    try {
      const result = await rescanMutation.mutateAsync(currentSession.id)
      toast(
        result.added || result.removed
          ? `扫描完成：新增 ${result.added}，移除 ${result.removed}，共 ${result.total} 个`
          : `扫描完成，共 ${result.total} 个文件，无变化`,
        'success',
      )
    } catch (e) {
      toast(toApiError(e).message, 'error')
    }
  }

  function handleStatusChange(itemId: string, status: ReviewStatus) {
    updateItemMutation.mutate({ itemId, payload: { status } })
  }

  function handleFeedbackChange(itemId: string, feedback: string) {
    updateItemMutation.mutate({ itemId, payload: { feedback } })
  }

  function handleNextPending(currentId: string | null = null) {
    // 键盘流从当前焦点之后找下一条待审（到尾回绕）；按钮无当前条目，从头找
    const list = items ?? []
    const start = currentId ? list.findIndex((i) => i.id === currentId) : -1
    const target =
      list.slice(start + 1).find((i) => i.status === 'pending') ??
      list.slice(0, start + 1).find((i) => i.status === 'pending')
    if (target) {
      setJumpTargetId(target.id)
      return
    }
    // 当前筛选下没有待审条目：切回「全部」后再找
    if (statusFilter !== 'all') {
      setStatusFilter('all')
      setAwaitingJump(true)
      return
    }
    toast('没有待审条目', 'default')
  }

  function handleBatchApproveAll() {
    if (!items || items.length === 0) return
    const pending = items.filter((i) => i.status === 'pending')
    if (pending.length === 0) {
      toast('没有待审条目', 'default')
      return
    }
    batchUpdateMutation.mutate(
      pending.map((i) => ({ id: i.id, status: 'approved' as ReviewStatus })),
      {
        onSuccess: (res) =>
          toast(`已批量通过 ${res.updated} 个条目`, 'success'),
        // 失败提示由 hook 的 onError 统一发（R-2），此处不再重复 toast
      },
    )
  }

  // R-1 键盘连续审阅流：j/k 移动、n 下一条待审、Enter/o 预览、? 说明；
  // Lightbox 打开时停用（其 ←/→ 步进接管），删除确认/说明弹窗另有 DOM 守卫
  useReviewHotkeys({
    enabled: currentSession != null && openItem == null && !showShortcutHelp,
    itemIds: (items ?? []).map((i) => i.id),
    onFocusItem: setJumpTargetId,
    onNextPending: handleNextPending,
    onOpenItem: (id) => {
      const target = (items ?? []).find((i) => i.id === id)
      if (target) setOpenItem(target)
    },
    onShowHelp: () => setShowShortcutHelp(true),
  })

  // R-1：把当前筛选列表作为画廊传入，启用 Lightbox 既有 ←/→ 步进
  const lightboxGallery = useMemo(() => {
    if (!openItem) return null
    const list = items ?? []
    const index = list.findIndex((i) => i.id === openItem.id)
    if (index === -1) return null
    return { items: list.map(toLightboxItem), index }
  }, [items, openItem])

  return (
    <>
      <div className="flex gap-6">
        {/* 左侧：会话列表 */}
        <div className="w-72 shrink-0">
          <SessionListPanel
            items={listItems}
            isLoading={sessionsLoading}
            selectedId={selectedId}
            onSelect={onSelectSession}
            emptyIcon={ClipboardCheck}
            emptyTitle="暂无审阅会话"
            emptyHint="点击「新建审阅」开始"
          />
        </div>

        {/* 右侧：条目列表 */}
        <div className="min-w-0 flex-1">
          {!currentSession ? (
            <div className="flex h-72 items-center justify-center rounded-card border border-dashed border-border text-center">
              <div>
                <ClipboardCheck className="mx-auto mb-2 h-8 w-8 text-fg-muted" />
                <p className="text-sm font-medium text-fg-secondary">
                  选择左侧会话或新建审阅
                </p>
              </div>
            </div>
          ) : (
            <div>
              {/* 会话工具栏 */}
              <SessionToolbar
                title={currentSession.title}
                path={currentSession.folder_path}
                completed={currentSession.status === 'completed'}
                rescanPending={rescanMutation.isPending}
                onRescan={handleRescan}
                onToggleStatus={() =>
                  updateSessionMutation.mutate({
                    sessionId: currentSession.id,
                    payload: { status: currentSession.status === 'completed' ? 'in_review' : 'completed' },
                  })
                }
                onDelete={() => setConfirmDelete(currentSession)}
              >
                {currentSession.summary && (
                  <>
                    <SummaryDot icon={Clock} label="待审" count={currentSession.summary.pending ?? 0} className="text-fg-secondary" />
                    <SummaryDot icon={CheckCircle2} label="通过" count={currentSession.summary.approved ?? 0} className="text-success" />
                    <SummaryDot icon={AlertTriangle} label="需修改" count={currentSession.summary.needs_revision ?? 0} className="text-warning" />
                    <SummaryDot icon={XCircle} label="驳回" count={currentSession.summary.rejected ?? 0} className="text-error" />
                    <ReviewProgress
                      reviewed={(currentSession.summary.total ?? currentSession.item_count) - (currentSession.summary.pending ?? 0)}
                      total={currentSession.summary.total ?? currentSession.item_count}
                      onNextPending={handleNextPending}
                    />
                  </>
                )}
              </SessionToolbar>

              {/* 状态筛选 + 批量操作 */}
              <div className="mb-4 flex flex-wrap items-center gap-2">
                {STATUS_FILTERS.map((f) => {
                  const count =
                    f.key === 'all'
                      ? currentSession.summary?.total ?? 0
                      : currentSession.summary?.[f.key] ?? 0
                  return (
                    <FilterPill
                      key={f.key}
                      icon={f.icon}
                      label={f.label}
                      count={count}
                      active={statusFilter === f.key}
                      onClick={() => setStatusFilter(f.key)}
                    />
                  )
                })}
                <div className="ml-auto flex items-center gap-2">
                  <ReviewShortcutHelpButton onClick={() => setShowShortcutHelp(true)} />
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleBatchApproveAll}
                    disabled={batchUpdateMutation.isPending}
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    全部通过待审
                  </Button>
                </div>
              </div>

              {/* 条目列表 */}
              {itemsLoading ? (
                <div className="flex items-center gap-2 py-12 text-sm text-fg-muted">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  加载中…
                </div>
              ) : items && items.length > 0 ? (
                <div className="space-y-2.5">
                  {items.map((item, idx) => (
                    <ReviewItemCard
                      key={item.id}
                      id={reviewItemDomId(item.id)}
                      item={item}
                      index={idx}
                      onStatusChange={(status) => handleStatusChange(item.id, status)}
                      onFeedbackChange={(feedback) => handleFeedbackChange(item.id, feedback)}
                      onOpen={() => setOpenItem(item)}
                    />
                  ))}
                </div>
              ) : (
                <div className="flex h-40 items-center justify-center rounded-card border border-dashed border-border text-center">
                  <p className="text-sm text-fg-muted">
                    {statusFilter === 'all' ? '该文件夹中暂无可审阅文件' : `没有「${STATUS_META[statusFilter as ReviewStatus]?.label}」状态的条目`}
                  </p>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* 预览：当前筛选列表作画廊，←/→ 在条目间步进 */}
      <ImageLightbox
        open={openItem != null}
        onClose={() => setOpenItem(null)}
        gallery={lightboxGallery}
        item={openItem && !lightboxGallery ? toLightboxItem(openItem) : null}
      />

      <ReviewShortcutHelp open={showShortcutHelp} onOpenChange={setShowShortcutHelp} />

      {/* 删除确认 */}
      <Dialog
        open={confirmDelete != null}
        onOpenChange={(o) => !o && setConfirmDelete(null)}
        title="确认删除"
        description={`将删除审阅会话「${confirmDelete?.title ?? ''}」及其所有审阅记录，此操作不可恢复。`}
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmDelete(null)}>
              取消
            </Button>
            <Button variant="danger" onClick={handleDelete}>
              删除
            </Button>
          </>
        }
      >
        <p className="py-2 text-sm text-fg-secondary">外部文件夹中的原始文件不会被删除。</p>
      </Dialog>
    </>
  )
}
