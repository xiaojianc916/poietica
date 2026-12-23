import { Text, type TextStyle, token, View } from 'nsh'
import { type AnsiColor, type AnsiRun, parseAnsi } from './ansi-text'

const BASIC_TOKENS = [
  'terminal-ansi-black',
  'terminal-ansi-red',
  'terminal-ansi-green',
  'terminal-ansi-yellow',
  'terminal-ansi-blue',
  'terminal-ansi-magenta',
  'terminal-ansi-cyan',
  'terminal-ansi-white',
  'terminal-ansi-bright-black',
  'terminal-ansi-bright-red',
  'terminal-ansi-bright-green',
  'terminal-ansi-bright-yellow',
  'terminal-ansi-bright-blue',
  'terminal-ansi-bright-magenta',
  'terminal-ansi-bright-cyan',
  'terminal-ansi-bright-white',
] as const

function colorOf(color: AnsiColor | null): string | null {
  if (color === null) return null
  if (color.kind === 'rgb') return color.css
  const name = BASIC_TOKENS[color.index]
  return name === undefined ? null : token(name)
}

function runStyle(run: AnsiRun): TextStyle {
  const color = colorOf(run.color)
  const style: TextStyle = {}
  if (color !== null) style.color = color
  if (run.bold) style.fontWeight = 'bold'
  if (run.dim) style.opacity = 0.65
  if (run.italic) style.fontStyle = 'italic'
  if (run.underline) style.textDecorationLine = 'underline'
  return style
}

export function AnsiOutput(props: { readonly text: string; readonly testID?: string }) {
  const lines = () => parseAnsi(props.text)
  return (
    <View testID={props.testID} style={{ flexDirection: 'column' }}>
      {lines().map((line) => (
        <Text
          style={{
            fontFamily: token('font-mono'),
            fontSize: 12,
            lineHeight: 18,
            color: token('terminal-foreground'),
          }}
        >
          {line.runs.length === 0 ? ' ' : line.runs.map((run) => <Text style={runStyle(run)}>{run.text}</Text>)}
        </Text>
      ))}
    </View>
  )
}
