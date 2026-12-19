import * as path from 'node:path';

/**
 * Resolves the application root directory (containing `dist/`, `build/`, `package.json`)
 * whether running from `electron/` directly (Vitest) or compiled `dist-electron/electron/`.
 */
export function resolveAppRoot(fromDir: string): string {
  return path.basename(path.dirname(fromDir)) === 'dist-electron'
    ? path.resolve(fromDir, '..', '..')
    : path.resolve(fromDir, '..');
}
