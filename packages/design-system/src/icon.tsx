import type { TextStyle } from 'nsh'
import { Icon as NshIcon } from 'nsh-icon'
import { ICONS, type IconName } from './icons'

export type { IconName }

function tintStyle(color: string): TextStyle {
  return { color }
}

export function Icon(props: { name: IconName; color: string; size?: number }) {
  return <NshIcon icon={ICONS[props.name]} size={props.size} style={tintStyle(props.color)} />
}
