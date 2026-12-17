export interface LineSplitterOptions {
  readonly maxLineLength?: number
  readonly onOverflow?: (head: string) => void
}

const OVERFLOW_SAMPLE_CHARS = 200

export class LineSplitter {
  private pending: string[] = []
  private pendingLength = 0
  private discarding = false

  constructor(
    private readonly onLine: (line: string) => void,
    private readonly options: LineSplitterOptions = {},
  ) {}

  push(chunk: string): void {
    let start = 0
    let nl = chunk.indexOf('\n')
    while (nl !== -1) {
      this.endLine(chunk.slice(start, nl))
      start = nl + 1
      nl = chunk.indexOf('\n', start)
    }
    if (start >= chunk.length || this.discarding) return
    const rest = start === 0 ? chunk : chunk.slice(start)
    if (this.exceeds(this.pendingLength + rest.length)) {
      this.overflow(rest)
      return
    }
    this.pending.push(rest)
    this.pendingLength += rest.length
  }

  flush(): void {
    const discarding = this.discarding
    const rest = this.pending.join('')
    this.pending = []
    this.pendingLength = 0
    this.discarding = false
    if (!discarding && rest.length > 0) this.emit(rest)
  }

  private endLine(piece: string): void {
    if (this.discarding) {
      this.discarding = false
    } else if (this.exceeds(this.pendingLength + piece.length)) {
      this.overflow(piece)
      this.discarding = false
    } else {
      this.emit(this.pending.length === 0 ? piece : this.pending.join('') + piece)
    }
    this.pending = []
    this.pendingLength = 0
  }

  private emit(line: string): void {
    this.onLine(line.endsWith('\r') ? line.slice(0, -1) : line)
  }

  private exceeds(length: number): boolean {
    const max = this.options.maxLineLength
    return max !== undefined && length > max
  }

  private overflow(tail: string): void {
    const head = this.pending.length === 0 ? tail : (this.pending[0] ?? '')
    this.options.onOverflow?.(head.slice(0, OVERFLOW_SAMPLE_CHARS))
    this.pending = []
    this.pendingLength = 0
    this.discarding = true
  }
}
