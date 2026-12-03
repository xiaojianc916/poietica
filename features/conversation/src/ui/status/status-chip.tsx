import { Popover, PopoverContent, PopoverTrigger } from '@poietica/design-system'
import { type ReactNode, useCallback, useRef, useState } from 'react'

/*
 * 胶囊与卡的共同外壳（ZCode 的 StatusCapsule）：触发器就是胶囊本身；卡传送到 body，
 * 挂上 data-assistant-skin 才拿得到 --cp-* 字阶与墨色。children 收到 close，动作办完就收起卡。
 */
export function StatusChipPopover({
  ariaLabel,
  cardClassName,
  chipClassName,
  children,
  trigger,
}: {
  readonly ariaLabel: string
  readonly cardClassName?: string | undefined
  readonly chipClassName?: string | undefined
  readonly children: (close: () => void) => ReactNode
  readonly trigger: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const contentRef = useRef<HTMLDivElement>(null)
  const close = useCallback(() => {
    setOpen(false)
  }, [])

  return (
    <Popover onOpenChange={setOpen} open={open}>
      <PopoverTrigger
        aria-label={ariaLabel}
        className={
          chipClassName === undefined
            ? 'conversation-status-bar__chip'
            : `conversation-status-bar__chip ${chipClassName}`
        }
        type="button"
      >
        {trigger}
      </PopoverTrigger>
      <PopoverContent
        className={
          cardClassName ??
          'ds-menu-card conversation-status-card w-[23rem] max-w-[calc(100vw-2rem)] rounded-xl p-0'
        }
        data-assistant-skin
        initialFocus={contentRef}
        ref={contentRef}
        side="top"
        sideOffset={8}
      >
        {children(close)}
      </PopoverContent>
    </Popover>
  )
}
