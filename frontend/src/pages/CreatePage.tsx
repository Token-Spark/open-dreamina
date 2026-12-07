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

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { createTask, getTask, retryTask } from '@/api/tasks'
import { assetFileUrl, getAsset } from '@/api/assets'
import type { Template } from '@/api/templates'
import { listTemplates } from '@/api/templates'
import { getSystemSettings } from '@/api/system'
import { useProviders } from '@/hooks/useProviders'
import { useAssetAudit } from '@/hooks/useAssetAudit'
import { usePersistedState } from '@/hooks/usePersistedState'
import { useTaskStore } from '@/stores/taskStore'
import { useConversationStore, useCurrentTopic, type GenMessage } from '@/stores/conversationStore'
import { toast } from '@/stores/uiStore'
import { toApiError } from '@/api/client'
import { errorDetail } from '@/lib/errorMessages'
import { TopicPanel } from '@/components/TopicPanel'
import { GenMessageCard } from '@/components/GenMessageCard'
import {
  GenerationInputBar,
  effectiveFrameMode,
  frameModeSpec,
  isSeedanceProvider,
  normalizeFrameMode,
  refCapsFor,
  refCapViolation,
  type ReferenceAsset,
} from '@/components/GenerationInputBar'
import { ImageLightbox, type LightboxGallery } from '@/components/ImageLightbox'
import {
  defaultParamsForType,
  deriveTaskType,
  modeOfTaskType,
  modelsForCategory,
  modelSupportsType,
  type ContentMode,
} from '@/lib/generation'

// 旧版只持久化模式/Provider/模型，作为新草稿键的迁移来源保留读取。
const LAST_MODE_KEY = 'dreamina.lastMode'
const LAST_PROVIDER_KEY = 'dreamina.lastProvider'
const LAST_MODEL_KEY = 'dreamina.lastModel'

export function CreatePage() {
  // 创作草稿整体持久化：写提示词 → 去素材库挑参考 → 回来，不丢内容。
  // 灯箱、提交中、滚动定位等临时 UI 状态不入库。
  const [mode, setMode] = usePersistedState<ContentMode>('dreamina.draft.mode', 'image', [LAST_MODE_KEY])
  const [prompt, setPrompt] = usePersistedState('dreamina.draft.prompt', '')
  const [providerSlug, setProviderSlug] = usePersistedState('dreamina.draft.provider', '', [LAST_PROVIDER_KEY])
  const [modelId, setModelId] = usePersistedState('dreamina.draft.model', '', [LAST_MODEL_KEY])
  const [params, setParams] = usePersistedState<Record<string, number | string>>(
    'dreamina.draft.params',
    () => defaultParamsForType('text2img'),
  )
  const [refAssets, setRefAssets] = usePersistedState<ReferenceAsset[]>('dreamina.draft.refAssets', [])
  const [submitting, setSubmitting] = useState(false)

  // Spark Hub Seedance：@ 引用素材库添加的参考素材未经上传流程，缺少审核状态。
  // 此 hook 自动为其提审并轮询，与 GenerationInputBar 内联管理的审核状态合并。
  const { ensureAudited, augmentRefAssets, checkAuditGate } = useAssetAudit(providerSlug)
  const auditedRefAssets = augmentRefAssets(refAssets)
  useEffect(() => {
    ensureAudited(refAssets)
  }, [refAssets, ensureAudited])
  const [lightboxOpen, setLightboxOpen] = useState(false)
  const [lightboxGallery, setLightboxGallery] = useState<LightboxGallery | null>(null)

  const { data: providers } = useProviders()
  const { data: templates } = useQuery({
    queryKey: ['templates'],
    queryFn: listTemplates,
  })
  // 并发上限来自后端 max_concurrent_tasks（/system/settings），允许在前一个任务运行时继续提交，
  // 直到在途任务数达到上限才禁用生成按钮。
  const { data: systemSettings } = useQuery({
    queryKey: ['system', 'settings'],
    queryFn: getSystemSettings,
    staleTime: 60_000,
  })
  const maxConcurrent = systemSettings?.max_concurrent_tasks ?? 2

  const currentTopic = useCurrentTopic()
  const currentTopicId = useConversationStore((s) => s.currentTopicId)
  const messages = useConversationStore((s) => s.messages)
  const initConversations = useConversationStore((s) => s.init)
  const setCurrentTopic = useConversationStore((s) => s.setCurrentTopic)
  const addMessage = useConversationStore((s) => s.addMessage)
  const updateMessage = useConversationStore((s) => s.updateMessage)
  const addActive = useTaskStore((s) => s.addActive)

  const location = useLocation()
  const navigate = useNavigate()
  const appliedTemplateRef = useRef<string | null>(null)
  const feedRef = useRef<HTMLDivElement>(null)
  // 用户是否贴底：仅在此状态下自动跟随新内容，避免向上查看历史时被拉回底部
  const pinnedToBottomRef = useRef(true)
  // "重新编辑"时复用原任务参数，跳过 mode 变化触发的默认参数重置
  const editParamsRef = useRef<Record<string, number | string> | null>(null)
  // 从 TaskBar 跳转时暂存待滚动定位的任务 id，待消息列表就绪后滚动
  const [pendingScrollTaskId, setPendingScrollTaskId] = useState<string | null>(null)
  // 记录已处理过的导航 taskId，避免 location.state 持续存在导致重复触发
  const processedNavRef = useRef<string | null>(null)

  // 需求4：启动时从后端加载持久化对话
  useEffect(() => {
    initConversations()
  }, [initConversations])

  // 从 TaskBar 点击"进行中"任务跳转：切换到对应对话，并滚动定位到该任务消息
  useEffect(() => {
    const nav = location.state as { conversationId?: string; taskId?: string } | null
    if (!nav?.conversationId || !nav?.taskId) return
    // location.state 在导航后持续存在，用 ref 记录已处理的 taskId 避免重复触发
    if (processedNavRef.current === nav.taskId) return
    processedNavRef.current = nav.taskId
    setPendingScrollTaskId(nav.taskId)
    // 切换对话（若已切换完成则直接进入滚动逻辑）
    if (nav.conversationId !== currentTopicId) {
      void setCurrentTopic(nav.conversationId)
    }
    // 清除 location.state，防止后续其他依赖该 state 的逻辑误触发
    navigate('.', { replace: true })
  }, [location.state, currentTopicId, setCurrentTopic, navigate])

  // Apply a template passed via router state from TemplatesPage ("使用" action).
  useEffect(() => {
    const tpl = (location.state as { template?: Template } | null)?.template
    if (tpl && appliedTemplateRef.current !== tpl.id) {
      appliedTemplateRef.current = tpl.id
      const nextMode = tpl.category === 'image' ? 'image' : 'video'
      setPrompt(tpl.prompt_text)
      if (tpl.params && Object.keys(tpl.params).length) {
        const tplParams = tpl.params as Record<string, number | string>
        // 切模式会触发默认参数重置，把模板参数交给重置 effect 优先采用
        if (nextMode !== mode) editParamsRef.current = tplParams
        else setParams(tplParams)
      }
      setMode(nextMode)
    }
  }, [location.state, mode])

  // Seed a default provider once providers are available.
  // 优先选择当前模式下有可用模型的 active provider，避免默认落到不匹配的 provider
  // （例如视频 provider + 图片模式，会导致模型下拉为空且按钮被禁用）。
  useEffect(() => {
    if (providerSlug || !providers) return
    const active = providers.filter((p) => p.is_active)
    const first =
      active.find((p) => modelsForCategory(p, mode).length > 0) ?? active[0] ?? providers[0]
    if (first) setProviderSlug(first.slug)
  }, [providers, providerSlug, mode])

  // 内容模式变化时重置参数为该模式默认（无参考图）任务类型。
  // 用「上一次 mode」判断，避免首次挂载或 StrictMode 重跑时把刚从
  // localStorage 恢复的草稿参数覆盖掉。
  const lastModeRef = useRef(mode)
  useEffect(() => {
    if (lastModeRef.current === mode) return
    lastModeRef.current = mode
    // "重新编辑"时复用原任务参数，跳过默认重置
    if (editParamsRef.current) {
      setParams(editParamsRef.current)
      editParamsRef.current = null
      return
    }
    setParams(defaultParamsForType(deriveTaskType(mode, false)))
  }, [mode, setParams])

  // 需求2：按内容模式筛选模型；参考图变化时校验当前模型是否仍支持派生类型。
  // 当前 provider 在该模式下无模型时，自动切换到首个有模型的 active provider
  // （例如从图片切到视频，而当前 provider 仅支持图片）。
  useEffect(() => {
    // providers 还在加载时不要清空刚从草稿恢复出来的模型选择
    if (!providers) return
    const provider = providers.find((p) => p.slug === providerSlug && p.is_active)
    const available = modelsForCategory(provider, mode)
    if (available.length === 0) {
      const fallback = (providers ?? [])
        .filter((p) => p.is_active)
        .find((p) => modelsForCategory(p, mode).length > 0)
      if (fallback && fallback.slug !== providerSlug) {
        setProviderSlug(fallback.slug)
        return // provider 切换后会重新触发本 effect
      }
      setModelId('')
      return
    }
    const derivedType = deriveTaskType(mode, refAssets.length > 0)
    const current = available.find((m) => m.id === modelId)
    if (!current || !modelSupportsType(current, derivedType)) {
      const fallback =
        available.find((m) => modelSupportsType(m, derivedType)) ?? available[0]
      setModelId(fallback.id)
    }
  }, [mode, providerSlug, providers, refAssets, modelId])

  // 仅在用户已贴底时自动滚动到最新内容；向上查看历史时不打断。
  // 移除 activeTasks 依赖：进度更新高频变化，不应强制滚动。
  useEffect(() => {
    if (feedRef.current && pinnedToBottomRef.current) {
      feedRef.current.scrollTop = feedRef.current.scrollHeight
    }
  }, [messages.length])

  // 从 TaskBar 跳转后：消息列表就绪时滚动定位到目标任务消息
  useEffect(() => {
    if (!pendingScrollTaskId || messages.length === 0) return
    const el = document.getElementById(`msg-${pendingScrollTaskId}`)
    if (!el) return
    setPendingScrollTaskId(null)
    pinnedToBottomRef.current = false
    el.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }, [messages, pendingScrollTaskId])

  // 统计在途（非终态）任务数，与后端并发上限对比决定是否允许新提交。
  const activeCount = useMemo(
    () =>
      messages.filter(
        (m) => m.status === 'pending' || m.status === 'queued' || m.status === 'running',
      ).length,
    [messages],
  )
  const atConcurrencyLimit = activeCount >= maxConcurrent

  function handleModeChange(next: ContentMode) {
    setMode(next)
  }

  async function submitGeneration(
    requestPrompt: string,
    requestMode: ContentMode,
    requestParams: Record<string, number | string>,
    requestRefAssets: ReferenceAsset[],
    requestModelId: string,
  ) {
    if (!providerSlug) return toast('请先在设置中启用一个服务提供商', 'error')
    // 基于样片出正式片（draft_task_id）第二步复用样片提示词，允许留空
    if (!requestPrompt.trim() && !requestParams.draft_task_id) return toast('请输入提示词', 'error')
    const hasRef = requestRefAssets.length > 0
    const requestType = deriveTaskType(requestMode, hasRef)
    if (!hasRef && (requestType === 'img2img' || requestType === 'img2video')) {
      return toast('请上传参考图', 'error')
    }
    // 参考素材能力按当前模型取值：Seedance 2.5 可带 50 个素材，2.0 系列为 15 个。
    const refCaps = refCapsFor(requestMode, providerSlug, requestModelId)
    // 提交前兜底校验：模型切换（如从 2.5 切回 2.0）后，已加入的素材可能超出新模型上限。
    const capViolation = refCapViolation(requestRefAssets, refCaps)
    if (capViolation) return toast(capViolation, 'error')
    // Seedance 首帧需 1 张、首尾帧需 2 张参考图；不足时阻止提交并提醒。
    // 合并模式（auto）required=0：无图即文生视频，有图即参考图，无需额外校验。
    const frameMode = normalizeFrameMode(requestParams.frame_mode)
    const frameSpec = frameModeSpec(
      requestMode,
      isSeedanceProvider(providerSlug),
      frameMode,
      refCaps,
    )
    if (frameSpec) {
      const imageCount = requestRefAssets.filter((a) => (a.kind ?? 'image') === 'image').length
      if (imageCount < frameSpec.required) {
        return toast(`${frameSpec.label}模式需上传 ${frameSpec.required} 张参考图`, 'error')
      }
    }
    // Spark Hub Seedance：参考素材需先通过审核才能用于视频生成，未通过时阻止提交。
    // 音频参考无需审核，不参与校验。审核状态由 useAssetAudit 统一管理，
    // 覆盖直接上传（GenerationInputBar 内联）与 @ 引用素材库（hook 自动提审）两条路径。
    if (!checkAuditGate(requestRefAssets)) return
    // Seedance 视频生成：引用音频素材累计时长按模型取值（2.0 为 15 秒、2.5 为 30 秒）。
    // 多段参考音频时长累加，超出时阻止提交并提示用户移除或替换过长的音频。
    if (isSeedanceProvider(providerSlug) && requestMode === 'video') {
      const audioAssets = requestRefAssets.filter((a) => (a.kind ?? 'image') === 'audio')
      const totalAudioDuration = audioAssets.reduce((sum, a) => sum + (a.duration ?? 0), 0)
      if (totalAudioDuration > refCaps.audioTotalDuration) {
        return toast(
          `参考音频总时长 ${totalAudioDuration.toFixed(1)} 秒，超过 ${refCaps.audioTotalDuration} 秒上限，请移除或替换较短的音频`,
          'error',
        )
      }
    }
    if (!currentTopicId) return toast('对话未就绪，请稍候', 'error')

    // 合并模式解析为后端接受的 text / reference，其余帧模式原样透传；
    // 仅 Seedance 系列使用 frame_mode，非 Seedance 保持原样提交。
    const sendParams = isSeedanceProvider(providerSlug)
      ? { ...requestParams, frame_mode: effectiveFrameMode(frameMode, hasRef) }
      : requestParams
    const requestRefAssetIds = requestRefAssets.map((a) => a.assetId)

    setSubmitting(true)
    try {
      const { task_id } = await createTask({
        type: requestType,
        provider: providerSlug,
        model_id: requestModelId || undefined,
        prompt: requestPrompt,
        params: sendParams as Record<string, unknown>,
        input_asset_id: requestRefAssetIds[0] ?? undefined,
        input_asset_ids: hasRef ? requestRefAssetIds : undefined,
        conversation_id: currentTopicId,
      })
      const task = await getTask(task_id)
      addActive(task)

      addMessage(currentTopicId, {
        id: task_id,
        prompt: requestPrompt,
        type: requestType,
        status: task.status,
        progress: task.progress,
        error: task.error_msg,
        message: null,
        resultUrl: task.result_url,
        thumbnailUrl: task.thumbnail_url,
        resultUrls: task.result_urls?.length ? task.result_urls : task.result_url ? [task.result_url] : [],
        params: sendParams as Record<string, unknown>,
        provider: providerSlug,
        modelId: requestModelId || null,
        inputAssetIds: requestRefAssetIds,
        inputAssetUrls: requestRefAssets.map((a) => a.previewUrl),
        createdAt: Date.now(),
      })
      // T-3：提交成功后清空提示词框（2026-11-13 Louis 已拍板：清空）。
      // prompt 经 usePersistedState 持久化，setPrompt('') 会连带清掉草稿；
      // 失败路径不清空，以便修改重试。原文可通过生成卡「重新编辑」回填恢复。
      setPrompt('')
    } catch (e) {
      toast(errorDetail(toApiError(e).message), 'error')
    } finally {
      setSubmitting(false)
    }
  }

  function handleGenerate() {
    submitGeneration(prompt, mode, params, auditedRefAssets, modelId)
  }

  // 重试：后端复用同一 task_id 与 conversation_id，本地更新消息状态即可
  const handleRetry = useCallback(async (message: GenMessage) => {
    if (!currentTopicId) return
    // 乐观更新：点击即刻切到 pending 并重置计时基准，避免用户仍看到失败状态
    updateMessage(currentTopicId, message.id, {
      status: 'pending',
      progress: 0,
      error: null,
      message: null,
      resultUrl: null,
      thumbnailUrl: null,
      resultUrls: [],
      createdAt: Date.now(),
    })
    try {
      await retryTask(message.id)
      const task = await getTask(message.id)
      addActive(task)
      updateMessage(currentTopicId, message.id, {
        status: task.status,
        progress: task.progress,
        error: task.error_msg,
        message: null,
        resultUrl: task.result_url,
        thumbnailUrl: task.thumbnail_url,
        resultUrls: task.result_urls?.length ? task.result_urls : task.result_url ? [task.result_url] : [],
      })
    } catch (e) {
      toast(errorDetail(toApiError(e).message), 'error')
      // 重试失败：恢复原有失败状态，让用户可再次重试
      updateMessage(currentTopicId, message.id, {
        status: 'failed',
        error: message.error,
        createdAt: message.createdAt,
      })
    }
  }, [currentTopicId, updateMessage, addActive])

  // 重新编辑：将该消息的输入回填到生成对话框，复用提示词/负向提示/参数/模型
  const handleEdit = useCallback(async (message: GenMessage) => {
    const nextMode = modeOfTaskType(message.type)
    // submit_id 是后端断点续查用的上游任务 ID（仅"重试"同 task_id 时复用），
    // 重新编辑会创建新任务，必须剥离以免新任务跳过 submit 去轮询旧任务。
    const { submit_id: _omit, ...restParams } = message.params as Record<string, unknown>
    const nextParams = restParams as Record<string, number | string>
    // mode 改变会触发默认参数重置，用 ref 暂存待复用的参数
    if (nextMode !== mode) {
      editParamsRef.current = nextParams
      setMode(nextMode)
    } else {
      setParams(nextParams)
    }
    setPrompt(message.prompt)
    if (message.provider) setProviderSlug(message.provider)
    if (message.modelId) setModelId(message.modelId)
    // 复用参考素材：回填 assetId 与预览地址列表；从后端资产记录恢复类型（图片/视频/音频）
    // 与 Seedance 审核状态，查询失败时缺省按图片处理（兼容旧任务）。
    const metas = await Promise.all(
      message.inputAssetIds.map(async (assetId) => {
        try {
          const a = await getAsset(assetId)
          return {
            kind: a.type,
            auditStatus: a.audit_status ?? undefined,
            auditError: a.audit_error,
            duration: (a.type === 'audio' || a.type === 'video') && a.duration != null
              ? a.duration
              : undefined,
          }
        } catch {
          return { kind: 'image' as const, auditStatus: undefined, auditError: null, duration: undefined }
        }
      }),
    )
    setRefAssets(
      message.inputAssetIds.map((assetId, i) => ({
        assetId,
        previewUrl: message.inputAssetUrls[i] ?? assetFileUrl(assetId),
        kind: metas[i].kind,
        auditStatus: metas[i].auditStatus,
        auditError: metas[i].auditError,
        duration: metas[i].duration,
      })),
    )
  }, [mode])

  function applyTemplate(t: {
    prompt_text: string
    negative_prompt: string | null
    params: Record<string, unknown>
    category: 'image' | 'video'
  }) {
    const nextMode = t.category === 'image' ? 'image' : 'video'
    setPrompt(t.prompt_text)
    if (t.params && Object.keys(t.params).length) {
      const tplParams = t.params as Record<string, number | string>
      // 与路由传入模板一致：切模式时暂存参数，避免被默认重置覆盖
      if (nextMode !== mode) editParamsRef.current = tplParams
      else setParams(tplParams)
    }
    setMode(nextMode)
    toast('已应用模板', 'success')
  }

  // 灯箱按整批结果打开：一次生成多张时可左右切换，并定位到用户点击的那张。
  const openLightbox = useCallback((message: GenMessage, index = 0) => {
    const urls = message.resultUrls.length
      ? message.resultUrls
      : message.resultUrl
        ? [message.resultUrl]
        : []
    if (!urls.length) return
    const type = message.type === 'text2img' || message.type === 'img2img' ? 'image' : 'video'
    setLightboxGallery({
      index: Math.min(Math.max(index, 0), urls.length - 1),
      items: urls.map((url) => ({
        url,
        type,
        title: '生成结果',
        meta: message.params,
      })),
    })
    setLightboxOpen(true)
  }, [])

  if (!currentTopic) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-fg-muted">
        <span className="animate-pulse">正在加载对话…</span>
      </div>
    )
  }

  return (
    <div className="flex h-full">
      <TopicPanel />

      <div className="flex flex-1 flex-col">
        {/* Header */}
        <header className="flex h-16 shrink-0 items-center justify-between px-6">
          <div>
            <h1 className="text-base font-semibold leading-tight text-fg-primary">{currentTopic.title}</h1>
            <p className="mt-0.5 text-xs text-fg-muted">
              {currentTopic.message_count} 条生成记录
            </p>
          </div>
          <div className="flex items-center gap-3">
            {templates && templates.length > 0 && (
              <div className="hidden items-center gap-2 md:flex">
                <span className="text-xs font-medium text-fg-muted">模板</span>
                {templates.slice(0, 4).map((t) => (
                  <button
                    key={t.id}
                    onClick={() => applyTemplate(t)}
                    className="rounded-full border border-border bg-bg-secondary px-3 py-1 text-xs font-medium text-fg-secondary transition-all hover:border-fg-muted hover:text-fg-primary active:scale-95"
                  >
                    {t.name}
                  </button>
                ))}
              </div>
            )}
          </div>
        </header>

        {/* Conversation feed */}
        <div
          ref={feedRef}
          onScroll={(e) => {
            const el = e.currentTarget
            pinnedToBottomRef.current =
              el.scrollHeight - el.scrollTop - el.clientHeight < 80
          }}
          className="flex-1 overflow-auto p-6 scrollbar-thin"
        >
          <div className="mx-auto max-w-4xl space-y-8">
            {messages.length === 0 && <EmptyFeed />}
            {messages.map((message) => (
              <GenMessageCard
                key={message.id}
                topicId={currentTopic.id}
                message={message}
                onRetry={handleRetry}
                onOpenLightbox={openLightbox}
                onEdit={handleEdit}
              />
            ))}
          </div>
        </div>

        {/* Bottom generation input */}
        <GenerationInputBar
          mode={mode}
          onModeChange={handleModeChange}
          prompt={prompt}
          onPromptChange={setPrompt}
          providerSlug={providerSlug}
          modelId={modelId}
          onProviderChange={setProviderSlug}
          onModelChange={setModelId}
          params={params}
          onParamsChange={setParams}
          refAssets={auditedRefAssets}
          onRefAssetsChange={setRefAssets}
          onGenerate={handleGenerate}
          submitting={submitting}
          atConcurrencyLimit={atConcurrencyLimit}
          directorDeskUrl={systemSettings?.director_desk_url}
        />
      </div>

      <ImageLightbox
        open={lightboxOpen}
        gallery={lightboxGallery}
        onClose={() => setLightboxOpen(false)}
      />
    </div>
  )
}

function EmptyFeed() {
  return (
    <div className="flex h-full min-h-[40vh] flex-col items-center justify-center rounded-card border border-dashed border-border text-center">
      <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-bg-tertiary">
        <svg className="h-6 w-6 text-fg-muted" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M9.813 15.904 9 18.75l-.813-2.846a4.5 4.5 0 0 0-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 0 0 3.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 0 0 3.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 0 0-3.09 3.09ZM18.259 11.715 18 12l.259.285a3.75 3.75 0 0 0 1.536 1.028l.259.088-.259.088a3.75 3.75 0 0 0-1.536 1.028L18 15l-.259-.285a3.75 3.75 0 0 0-1.536-1.028l-.259-.088.259-.088a3.75 3.75 0 0 0 1.536-1.028L18 12l-.259-.285a3.75 3.75 0 0 0-1.536-1.028l-.259-.088.259-.088a3.75 3.75 0 0 0 1.536-1.028Z" />
        </svg>
      </div>
      <p className="text-sm font-medium text-fg-secondary">从下方输入提示词开始创作</p>
      <p className="mt-1.5 text-xs text-fg-muted">对话与生成记录会自动持久保存</p>
    </div>
  )
}
