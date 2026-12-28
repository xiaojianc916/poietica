import { describe, expect, test } from 'bun:test'
import { workspacesContract } from '@poietica/feature-workspaces/contract'
import { tempDir, waitFor } from '@poietica/test-kit'
import { conversationContract } from '../../contract'
import { harness } from './helpers'

const openedOf = (engine: unknown): readonly { posture?: string; thinking?: string | null }[] =>
  (engine as { opened: readonly { posture?: string; thinking?: string | null }[] }).opened

async function addWorkspace(h: Awaited<ReturnType<typeof harness>>['h']) {
  const dir = await tempDir('conv-draft-')
  const workspace = await h.client(workspacesContract).call('workspaces.add', { path: dir.path })
  return { workspace, dir }
}

describe('CV-13 草稿控件表', () => {
  test('controls.draft 不开会话，默认姿态是 auto-edit', async () => {
    const { h, engine } = await harness()
    const api = h.client(conversationContract)
    const openedBefore = openedOf(engine).length

    const controls = await api.call('controls.draft', { model: null, thinking: null, posture: null })

    expect(openedOf(engine).length).toBe(openedBefore)
    expect(controls.posture).toBe('auto-edit')
    expect(controls.planMode).toBe(false)
    expect(controls.goal).toBeNull()
    expect(controls.context).toBeNull()

    await h.dispose()
  })

  test('草稿给的三格原样回显（入口页改了什么，读回来就是什么）', async () => {
    const { h } = await harness()
    const api = h.client(conversationContract)

    const controls = await api.call('controls.draft', {
      model: { provider: 'fake', id: 'first' },
      posture: 'full-access',
      thinking: 'low',
    })

    expect(controls.posture).toBe('full-access')
    expect(controls.thinking.current).toBe('low')
    expect(controls.model.current).toEqual({ provider: 'fake', id: 'first' })

    await h.dispose()
  })

  test('hidden 从 RPC 透传给引擎：只影响兜底，空表仍按目录第一条', async () => {
    const { h, engine } = await harness()
    const api = h.client(conversationContract)
    const seen: Array<readonly string[] | undefined> = []
    const draftControls = engine.draftControls.bind(engine)
    engine.draftControls = async (init) => {
      seen.push(init?.hidden)
      return draftControls(init)
    }

    await api.call('controls.draft', {
      model: null,
      thinking: null,
      posture: null,
      hidden: ['fake/first'],
    })
    await api.call('controls.draft', { model: null, thinking: null, posture: null })

    expect(seen).toEqual([['fake/first'], undefined])

    await h.dispose()
  })
})

describe('CV-14 入口页选好再发送', () => {
  test('选中值带进 threads.create（posture / thinking）', async () => {
    const { h, engine } = await harness()
    const api = h.client(conversationContract)
    const { workspace, dir } = await addWorkspace(h)

    const thread = await api.call('threads.create', {
      workspaceId: workspace.id,
      posture: 'full-access',
      thinking: 'low',
    })

    expect(thread.posture).toBe('full-access')

    await api.call('threads.open', { threadId: thread.id })
    const opened = openedOf(engine).at(-1)
    expect(opened?.posture).toBe('full-access')
    expect(opened?.thinking).toBe('low')

    await h.dispose()
    await dir.dispose()
  })
})

describe('CV-15 入口页写穿新对话默认意图', () => {
  test('controls.setDraft 写进引擎默认意图；controls.draft 不带草稿时读回它', async () => {
    const { h, engine } = await harness()
    const api = h.client(conversationContract)

    await api.call('controls.setDraft', { model: { provider: 'fake', id: 'second' }, thinking: 'high' })
    expect(await engine.models.defaultSelection()).toEqual({
      model: { provider: 'fake', id: 'second' },
      thinking: 'high',
    })
    const draft = await api.call('controls.draft', { model: null, thinking: null, posture: null })
    expect(draft.model.current).toEqual({ provider: 'fake', id: 'second' })
    expect(draft.thinking.current).toBe('high')

    await api.call('controls.setDraft', { model: null, thinking: 'low' })
    expect(await engine.models.defaultSelection()).toEqual({
      model: { provider: 'fake', id: 'second' },
      thinking: 'low',
    })
    await api.call('controls.setDraft', { model: { provider: 'fake', id: 'first' } })
    expect((await engine.models.defaultSelection()).thinking).toBe('low')

    await h.dispose()
  })

  test('没有可显示的模型时只改档位如实报错，不编一条', async () => {
    const { h, engine } = await harness()
    const api = h.client(conversationContract)
    const before = await engine.models.defaultSelection()
    const changedBefore = h.notifications(conversationContract, 'controls.draftChanged').length
    const error = await api.call('controls.setDraft', { model: null, thinking: 'low' }).catch((e: unknown) => e)
    expect((error as { code?: string }).code).toBe('kernel.invalid_params')
    expect(await engine.models.defaultSelection()).toEqual(before)
    expect(h.notifications(conversationContract, 'controls.draftChanged').length).toBe(changedBefore)
    await h.dispose()
  })

  test('默认值变更只发 controls.draftChanged，空闲会话不被换代；目录变更照旧换代', async () => {
    const { h, engine } = await harness()
    const api = h.client(conversationContract)
    const { workspace } = await addWorkspace(h)
    const thread = await api.call('threads.create', { workspaceId: workspace.id })
    await api.call('threads.open', { threadId: thread.id })
    const openedAfterOpen = openedOf(engine).length
    const draftChanges = () => h.notifications(conversationContract, 'controls.draftChanged').length
    const changedBefore = draftChanges()

    await api.call('controls.setDraft', { model: { provider: 'fake', id: 'second' }, thinking: 'high' })
    await waitFor(() => draftChanges() === changedBefore + 1)
    expect(draftChanges()).toBe(changedBefore + 1)
    await api.call('threads.open', { threadId: thread.id })
    expect(openedOf(engine).length).toBe(openedAfterOpen)

    await engine.models.setModelEnabled({ provider: 'fake', id: 'second' }, false)
    await api.call('threads.open', { threadId: thread.id })
    expect(openedOf(engine).length).toBe(openedAfterOpen + 1)

    await h.dispose()
  })
})
