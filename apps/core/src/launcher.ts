const mode = process.argv[2]
if (mode === 'runtime') {
  process.argv.splice(2, 1)
  await import('./runtime-entry')
} else if (mode === 'serve') {
  await import('./main')
} else {
  await import('./runtime-entry')
}
