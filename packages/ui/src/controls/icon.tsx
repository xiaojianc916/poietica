import { LineIcon } from 'kubai-icons-nsh/line'
import { ICONS, type IconName } from './icons'

export type { IconName }

const ICON_SIZE = 16

export function Icon(props: { name: IconName; color: string; size?: number }) {
  return <LineIcon icon={ICONS[props.name]} size={props.size ?? ICON_SIZE} color={props.color} hover={false} />
}
