export function skipMarkupProlog(text: string): string {
  if (text.startsWith('<?')) {
    const end = text.indexOf('?>', 2)
    return end < 0 ? '' : text.slice(end + 2)
  }
  if (text.startsWith('<!--')) {
    const end = text.indexOf('-->', 4)
    return end < 0 ? '' : text.slice(end + 3)
  }
  if (text.slice(0, 9).toLowerCase() === '<!doctype') {
    const end = text.indexOf('>', 9)
    return end < 0 ? '' : text.slice(end + 1)
  }
  return text
}
