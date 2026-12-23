import { describe, expect, test } from 'bun:test'
import { TOOL_GLYPH_ICON_NAMES, type ToolGlyph, toolGlyphOf, toolGlyphOfRow } from '../tool-glyph'

const BY_GLYPH: Readonly<Record<ToolGlyph, readonly string[]>> = {
  bug: ['debug', 'security_scan'],
  clock: ['wait'],
  code: ['ida', 'lsp'],
  computer: ['browser', 'computer', 'puppeteer'],
  delegate: ['hub', 'task', 'vibe_kill', 'vibe_list', 'vibe_send', 'vibe_spawn', 'vibe_wait'],
  device: ['propose', 'reject', 'report_issue', 'report_tool_issue', 'resolve'],
  execute: ['bash', 'eval', 'js', 'notebook', 'python'],
  fetch: ['fetch', 'web_search'],
  github: ['checkpoint', 'github', 'rewind'],
  goal: ['goal'],
  image: ['generate_image'],
  learning: ['learn'],
  memory: ['memory_edit', 'recall', 'reflect', 'retain'],
  other: ['context_notes', 'new_context', 'think'],
  plugin: ['mcp__github__search', 'unknown_tool'],
  question: ['ask'],
  read: ['read'],
  search: ['ast_grep', 'find', 'glob', 'grep', 'search'],
  skill: ['manage_skill'],
  speech: ['tts'],
  todo: ['todo'],
  wand: ['intelligent_ui', 'intelligent_ui_guide', 'intelligent_ui_preview'],
  write: ['apply_patch', 'ast_edit', 'edit', 'write'],
  yield: ['yield'],
}

describe('工具字形对应', () => {
  test('每个工具名按原版字形分发，大小写不敏感，认不出的名字归 plugin', () => {
    for (const glyph of Object.keys(BY_GLYPH) as ToolGlyph[]) {
      for (const name of BY_GLYPH[glyph]) {
        expect(toolGlyphOf(name)).toBe(glyph)
        expect(toolGlyphOf(name.toUpperCase())).toBe(glyph)
      }
    }
  })

  test('字形 → 图标的表覆盖除 github 外的全部字形，intelligent_ui_guide 画 WandSparkles', () => {
    const glyphs: readonly Exclude<ToolGlyph, 'github'>[] = [
      'bug',
      'clock',
      'code',
      'computer',
      'delegate',
      'device',
      'execute',
      'fetch',
      'goal',
      'image',
      'learning',
      'memory',
      'other',
      'plugin',
      'question',
      'read',
      'search',
      'skill',
      'speech',
      'todo',
      'wand',
      'write',
      'yield',
    ]
    for (const glyph of glyphs) {
      expect(TOOL_GLYPH_ICON_NAMES[glyph]).toBeString()
    }
    expect(toolGlyphOf('intelligent_ui_guide')).toBe('wand')
    expect(TOOL_GLYPH_ICON_NAMES.wand).toBe('WandSparkles')
    expect(TOOL_GLYPH_ICON_NAMES.goal).toBe('Target')
    expect(TOOL_GLYPH_ICON_NAMES.plugin).toBe('Unplug')
  })

  test('只有 read / write 按地址 scheme 换字形；资源 scheme 仍按名字，表外 scheme 退回名字', () => {
    expect(toolGlyphOf('read', 'skill')).toBe('skill')
    expect(toolGlyphOf('read', 'memory')).toBe('memory')
    expect(toolGlyphOf('read', 'https')).toBe('fetch')
    expect(toolGlyphOf('read', 'agent')).toBe('delegate')
    expect(toolGlyphOf('read', 'mcp')).toBe('plugin')
    expect(toolGlyphOf('read', 'proc')).toBe('execute')
    expect(toolGlyphOf('read', 'security')).toBe('bug')
    expect(toolGlyphOf('read', 'xd')).toBe('device')
    expect(toolGlyphOf('write', 'pr')).toBe('github')
    expect(toolGlyphOf('write', 'issue')).toBe('github')
    expect(toolGlyphOf('write', 'conflict')).toBe('write')
    expect(toolGlyphOf('write', 'unknown')).toBe('write')
    expect(toolGlyphOf('read', 'unknown')).toBe('read')
    expect(toolGlyphOf('read', 'local')).toBe('read')
    expect(toolGlyphOf('write', 'artifact')).toBe('write')
    expect(toolGlyphOf('write', 'vault')).toBe('write')
    expect(toolGlyphOf('bash', 'skill')).toBe('execute')
    expect(toolGlyphOf('edit', 'skill')).toBe('write')
  })

  test('工具行从入参 path 取 scheme，产出 details.meta.source 为 internal 时优先，缺失时退回 resolvedPath', () => {
    expect(toolGlyphOfRow({ name: 'read', input: { path: 'skill://ponytail' } })).toBe('skill')
    expect(
      toolGlyphOfRow({
        name: 'read',
        input: { path: 'src/a.ts' },
        output: { details: { meta: { source: { type: 'internal', value: 'skill://ponytail' } } } },
      }),
    ).toBe('skill')
    expect(
      toolGlyphOfRow({
        name: 'write',
        input: { path: 'skill://ponytail' },
        output: { details: { meta: { source: { type: 'report', value: 'skill://other' } } } },
      }),
    ).toBe('skill')
    expect(
      toolGlyphOfRow({
        name: 'write',
        input: {},
        output: { content: [], details: { resolvedPath: 'memory://notes' } },
      }),
    ).toBe('memory')
    expect(toolGlyphOfRow({ name: 'edit', input: { path: 'skill://ponytail' } })).toBe('write')
    expect(toolGlyphOfRow(undefined)).toBe('plugin')
  })
})
