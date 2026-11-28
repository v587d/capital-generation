// No `@types/node` in this repo (same rule as `node-url.d.ts`): declare only the signatures
// used, one line per need — a whole package would leak out through the `lib/` declarations.
declare module 'node:fs' {
  export function readFileSync(path: string, encoding: 'utf8'): string
  export function existsSync(path: string): boolean
  export interface DirEntry {
    readonly name: string
    isDirectory(): boolean
    isFile(): boolean
  }
  export function readdirSync(path: string, options: { readonly withFileTypes: true }): DirEntry[]
  export function statSync(path: string): { readonly isFile(): boolean; readonly isDirectory(): boolean }
}

declare module 'node:path' {
  export function join(...parts: string[]): string
}
