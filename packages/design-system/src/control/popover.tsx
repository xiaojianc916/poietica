import { Popover as BasePopover } from '@base-ui/react/popover'
import type { ComponentProps } from 'react'
import { cn } from '../class-names'
import { useOverlayRef } from '../overlay-presence'
import { popupPositionerClassName, popupSurfaceClassName } from './popup-surface'

/*
 * 锚定浮层（ZCode 的 Popover）：贴着触发器开的一张任意内容的卡，不是菜单 —— 行不必是 menuitem，
 * 里面可以放列表、链接、输入与嵌套浮层。定位、传送门与离场动画与菜单共用 popup-surface 那一份；
 * 卡面几何与内边距交给调用点（菜单有菜单的 4px 内边距，状态卡有状态卡的 16px）。
 */

export const Popover = BasePopover.Root

export function PopoverTrigger({ className, ...props }: ComponentProps<typeof BasePopover.Trigger>) {
  return <BasePopover.Trigger className={cn('outline-none', className)} {...props} />
}

type PopoverContentProps = ComponentProps<typeof BasePopover.Popup> & {
  readonly align?: ComponentProps<typeof BasePopover.Positioner>['align']
  readonly side?: ComponentProps<typeof BasePopover.Positioner>['side']
  readonly sideOffset?: number
}

export function PopoverContent({
  align = 'center',
  className,
  ref,
  side = 'top',
  sideOffset = 8,
  ...props
}: PopoverContentProps) {
  /* 原生视图只认登记，不认 z-index：与菜单、对话框同一条规矩。 */
  const overlayRef = useOverlayRef('anchored', ref)

  return (
    <BasePopover.Portal>
      <BasePopover.Positioner align={align} className={popupPositionerClassName} side={side} sideOffset={sideOffset}>
        <BasePopover.Popup className={cn(popupSurfaceClassName, className)} ref={overlayRef} {...props} />
      </BasePopover.Positioner>
    </BasePopover.Portal>
  )
}
