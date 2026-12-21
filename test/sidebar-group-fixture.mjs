import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const svg = readFileSync(join(ROOT, 'assets', 'cg-sidebar.svg'))
const icon = `data:image/svg+xml;base64,${svg.toString('base64')}`

export const SIDEBAR_ICON = icon
export const SIDEBAR_GROUP = Object.freeze({
  id: 'capitalGeneration',
  label: 'Capital Generation',
  order: 11,
  icon,
})
