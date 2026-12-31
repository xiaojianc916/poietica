type Env = Readonly<Record<string, string | undefined>>

function getEnv(env: Env, name: string): string | undefined {
  const upper = name.toUpperCase()
  for (const [k, v] of Object.entries(env)) if (k.toUpperCase() === upper) return v
  return undefined
}

export async function which(name: string, env: Env = process.env): Promise<string | null> {
  const pathValue = (getEnv(env, 'PATH') ?? '')
    .split(';')
    .map((entry) => entry.trim().replace(/^"(.*)"$/, '$1'))
    .filter((entry) => entry.length > 0)
    .join(';')
  return Bun.which(name, { PATH: pathValue })
}
