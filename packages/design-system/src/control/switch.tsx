import { Switch as BaseSwitch } from '@base-ui/react/switch'
import type { ComponentProps } from 'react'
import { cn } from '../class-names'

export type SwitchSize = 'sm' | 'md'

export type SwitchProps = ComponentProps<typeof BaseSwitch.Root> & {
  /** sm 用于设置页这类密集列表，md 为默认尺寸。 */
  readonly size?: SwitchSize
}

/*
 * 轨道与滑块必须成对定义：行程 = 轨道宽 - 滑块宽 - 两侧留白。
 *
 * 拆开写、或者由使用方用 CSS 只压轨道，滑块就会停在轨道外面。所以尺寸只有这一张表，使用方
 * 通过 size 选择，不通过样式覆盖。
 */
const ROOT_SIZE: Record<SwitchSize, string> = {
  sm: 'h-[18px] w-[32px]',
  md: 'h-[24px] w-[42px]',
}

const THUMB_SIZE: Record<SwitchSize, string> = {
  sm: 'size-[14px] data-[unchecked]:translate-x-[2px] data-[checked]:translate-x-[16px]',
  md: 'size-[18px] data-[unchecked]:translate-x-[3px] data-[checked]:translate-x-[21px]',
}

/**
 * Poietica compact switch.
 *
 * Base UI owns interaction semantics and keyboard behavior.
 * The design system owns sizing, motion, focus and visual states.
 */
export function Switch({ className, children, size = 'md', ...props }: SwitchProps) {
  return (
    <BaseSwitch.Root
      className={cn(
        'group relative inline-flex',
        'shrink-0',
        ROOT_SIZE[size],
        'cursor-pointer items-center',
        'rounded-full',
        /* 不画描边：轨道是半透明的 --ui-input，全局那条 `* { border-color: --ui-divider }` 会在它
         * 外面压出一圈比轨道本身还亮的 1px 轮廓，读成胶囊套了第二个框。开与关都只该是实心胶囊。 */
        'bg-input/70',
        'outline-none',
        'transition-colors',
        'duration-[var(--ui-duration-fast)]',
        'ease-[var(--ui-ease-standard)]',

        'after:absolute',
        'after:-inset-[10px]',
        'after:content-[""]',

        'hover:bg-input',
        'focus-visible:ring-2',
        'focus-visible:ring-ring/40',

        'disabled:cursor-not-allowed',
        'disabled:opacity-45',

        /* 开启态这支亮蓝与主色（更深、偏紫）不是一支，只服务开关（tokens/light.css 的
         * --ui-switch-checked，两套主题同值）。 */
        'data-[checked]:bg-[var(--ui-switch-checked)]',
        'data-[unchecked]:bg-input/70',

        'motion-reduce:transition-none',
        className,
      )}
      {...props}
    >
      <BaseSwitch.Thumb
        className={cn(
          'pointer-events-none block',
          THUMB_SIZE[size],
          'rounded-full',
          /*
           * 滑块不跟主题走，两色主题都是白的：深色下 --ui-background 是近黑，读它会缩成轨道里的
           * 一个洞。
           */
          'bg-white',

          'transition-transform',
          'duration-[var(--ui-duration-fast)]',
          'ease-[var(--ui-ease-emphasized)]',

          'motion-reduce:transition-none',
        )}
      />

      {children}
    </BaseSwitch.Root>
  )
}
