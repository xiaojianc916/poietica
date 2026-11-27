import './permission-picker.css'

import type { SessionConfigControl } from '@poietica/conversation-kit/model'
import { permissionControlOf, permissionPosturesOf } from '@poietica/conversation-kit/model'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuRadioItemIndicator,
  DropdownMenuTrigger,
} from '@poietica/design-system'
import { Check, Hand, type LucideIcon, ShieldAlert, ShieldCheck } from 'lucide-react'
import { memo, useState } from 'react'

/*
 * 屏幕上的值只有一个来源：调用方给的那一格（会话是 agent 报的控件表，自动化是任务草稿的 posture），没有第二份状态 ——
 * 点一下就是发一次改动，值由答复换掉。唯一例外是 plan 期间：胶囊显示 posture-memory.ts 记下的挂起档位，那是只读记忆。
 * 档位是产品封闭取值域与调用方可选值的交集。
 */

/* 字形按产品自己的档位取，不按 agent 的 id 取。 */
const GLYPH: Readonly<Record<string, LucideIcon>> = {
  auto: ShieldAlert,
  manual: Hand,
  yolo: ShieldCheck,
}

function glyphOf(value: string): LucideIcon {
  return GLYPH[value] ?? Hand
}

/** 弹层里的一档：字形、名、说明、是否提醒全由调用方给，组件自己不认业务取值。 */
export interface PostureOption {
  readonly value: string
  readonly title: string
  /** 胶囊上的短名。 */
  readonly pill: string
  readonly detail: string
  /** 需要提醒的那一档；样式表按它上色。 */
  readonly alert: boolean
  readonly icon: LucideIcon
}

export interface PosturePickerProps {
  readonly options: readonly PostureOption[]
  readonly value: string
  readonly onSelect: (value: string) => void
  /**
   * 这张表还没被 agent 确认过（开窗时从盘上读回来的那一份）：画法不变，只是点不动。拦在 onOpenChange 里而不是用 disabled：DropdownMenuTrigger 自带 disabled:opacity-50。
   */
  readonly pending?: boolean | undefined
  /**
   * 只画字形，不画档位名：辅助对话那一栏最窄只有 320，一行里还要放模型名与草稿。字形仍按档位取色（完全访问那一档是橙的），档位名在弹层里逐档写全。
   */
  readonly iconOnly?: boolean | undefined
  /** 弹层从哪一侧开：对话输入框贴着屏幕底边向上开，自动化页在正文里向下开。 */
  readonly side?: 'top' | 'bottom' | undefined
  readonly ariaLabel?: string | undefined
}

/* 批准方式的胶囊与弹层。会话与自动化共用这一副观感，档位取值与文案各由调用方给。 */
export const PosturePicker = memo(function PosturePicker({
  ariaLabel = '批准方式',
  iconOnly,
  onSelect,
  options,
  pending,
  side = 'top',
  value,
}: PosturePickerProps) {
  const [open, setOpen] = useState(false)
  const current = options.find((option) => option.value === value)

  if (current === undefined) {
    return null
  }

  const Mark = current.icon

  return (
    <DropdownMenu
      onOpenChange={(nextOpen) => {
        /* 未确认时开不动，但外观不变：不摆出一副「这格坏了」的样子。 */
        if (pending) {
          return
        }

        setOpen(nextOpen)
      }}
      open={open}
    >
      <DropdownMenuTrigger
        aria-busy={pending ? true : undefined}
        aria-disabled={pending ? true : undefined}
        aria-label={ariaLabel}
        className="assistant-posture"
        data-alert={current.alert ? 'true' : undefined}
        data-icon-only={iconOnly ? 'true' : undefined}
      >
        <Mark aria-hidden="true" />

        {iconOnly ? null : <span className="assistant-posture__label">{current.pill}</span>}
      </DropdownMenuTrigger>

      <DropdownMenuContent
        align="start"
        className="assistant-posture-menu"
        data-assistant-skin
        side={side}
        sideOffset={6}
      >
        <DropdownMenuRadioGroup
          onValueChange={(next) => {
            if (next === value) {
              return
            }
            onSelect(next)
            setOpen(false)
          }}
          value={value}
        >
          {options.map((option) => {
            const Row = option.icon

            return (
              <DropdownMenuRadioItem
                className="assistant-posture-menu__item"
                data-alert={option.alert ? 'true' : undefined}
                key={option.value}
                layout="custom"
                value={option.value}
              >
                <Row aria-hidden="true" className="assistant-posture-menu__glyph" />

                <span className="assistant-posture-menu__name">{option.title}</span>

                <span className="assistant-posture-menu__detail">{option.detail}</span>

                <DropdownMenuRadioItemIndicator className="assistant-posture-menu__tick">
                  <Check aria-hidden="true" />
                </DropdownMenuRadioItemIndicator>
              </DropdownMenuRadioItem>
            )
          })}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
})

export interface PermissionPickerProps {
  readonly controls: readonly SessionConfigControl[]
  readonly onSelect: (controlId: string, value: string) => void
  /** 还没确认的控件表照样画、点不动，见 PosturePicker 的同名一格。 */
  readonly pending?: boolean | undefined
  readonly iconOnly?: boolean | undefined
}

/* 会话那一侧：把 agent 报的控件表映成档位，表现归 PosturePicker。 */
export const PermissionPicker = memo(function PermissionPicker({
  controls,
  iconOnly,
  onSelect,
  pending,
}: PermissionPickerProps) {
  const control = permissionControlOf(controls)

  if (control === undefined) {
    return null
  }

  const options = permissionPosturesOf(control).map((posture) => ({
    value: posture.value,
    title: posture.title,
    pill: posture.pill,
    detail: posture.detail,
    alert: posture.alerts,
    icon: glyphOf(posture.value),
  }))

  if (options.length === 0) {
    return null
  }

  /* Plan 期间批准方式只是被挂起：胶囊必须常显，互斥隐藏会让人看不见自己此刻授了多大的权。 */
  return (
    <PosturePicker
      iconOnly={iconOnly}
      onSelect={(next) => {
        onSelect(control.id, next)
      }}
      options={options}
      pending={pending}
      value={control.current}
    />
  )
})
