import { AppError } from '@poietica/foundation'
import { extensionsErrors } from './errors'

export type SettingsSchema = Readonly<Record<string, unknown>>

export type SettingsFieldKind = 'text' | 'number' | 'switch' | 'select'

export interface SettingsFieldOption {
  readonly value: string
  readonly label: string
}

export interface SettingsField {
  readonly key: string
  readonly label: string
  readonly kind: SettingsFieldKind
  readonly required: boolean
  readonly description: string | null
  readonly options: readonly SettingsFieldOption[]
}

interface PropertySpec {
  readonly type: string | null
  readonly enumValues: readonly string[] | null
  readonly title: string | null
  readonly description: string | null
}

function objectOf(raw: unknown): Readonly<Record<string, unknown>> {
  return raw !== null && typeof raw === 'object' && !Array.isArray(raw)
    ? (raw as Readonly<Record<string, unknown>>)
    : {}
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

function specOf(raw: unknown): PropertySpec {
  const spec = objectOf(raw)
  const type = stringOrNull(spec.type)
  const enumValues = Array.isArray(spec.enum)
    ? spec.enum.filter((entry): entry is string => typeof entry === 'string')
    : null
  return {
    type,
    enumValues: enumValues === null || enumValues.length === 0 ? null : enumValues,
    title: stringOrNull(spec.title),
    description: stringOrNull(spec.description),
  }
}

function requiredKeysOf(schema: SettingsSchema): readonly string[] {
  const required = schema.required
  return Array.isArray(required) ? required.filter((entry): entry is string => typeof entry === 'string') : []
}

export function settingsFieldsOf(schema: SettingsSchema | null): SettingsField[] {
  if (schema === null) return []
  const properties = objectOf(schema.properties)
  const required = requiredKeysOf(schema)
  const fields: SettingsField[] = []
  for (const [key, raw] of Object.entries(properties)) {
    const spec = specOf(raw)
    const kind: SettingsFieldKind =
      spec.type === 'boolean'
        ? 'switch'
        : spec.enumValues !== null
          ? 'select'
          : spec.type === 'number' || spec.type === 'integer'
            ? 'number'
            : 'text'
    fields.push({
      key,
      label: spec.title ?? key,
      kind,
      required: required.includes(key),
      description: spec.description,
      options: (spec.enumValues ?? []).map((value) => ({ value, label: value })),
    })
  }
  return fields
}

function matchesType(type: string | null, value: unknown): boolean {
  if (type === null) return true
  if (type === 'string') return typeof value === 'string'
  if (type === 'number') return typeof value === 'number' && Number.isFinite(value)
  if (type === 'integer') return typeof value === 'number' && Number.isInteger(value)
  if (type === 'boolean') return typeof value === 'boolean'
  if (type === 'array') return Array.isArray(value)
  if (type === 'object') return value !== null && typeof value === 'object' && !Array.isArray(value)
  return true
}

function invalid(detail: string): never {
  throw new AppError(extensionsErrors.host_plugin_invalid_settings, detail)
}

export function normalizeSettings(
  schema: SettingsSchema | null,
  input: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  if (schema === null) return { ...input }
  const properties = objectOf(schema.properties)
  const required = requiredKeysOf(schema)
  const normalized: Record<string, unknown> = {}
  for (const [key, raw] of Object.entries(properties)) {
    const spec = specOf(raw)
    const value = input[key]
    if (value === undefined) {
      if (required.includes(key)) invalid(`缺少必填项：${key}`)
      continue
    }
    if (!matchesType(spec.type, value)) invalid(`${key} 需要 ${spec.type ?? '声明类型的值'}`)
    if (spec.enumValues !== null && !spec.enumValues.includes(value as string)) {
      invalid(`${key} 只能是 ${spec.enumValues.join(' / ')}`)
    }
    normalized[key] = value
  }
  return normalized
}
