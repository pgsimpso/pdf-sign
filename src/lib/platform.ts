import type React from 'react';

export const IS_MAC =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);

export const MOD_KEY_LABEL = IS_MAC ? '⌘' : 'Ctrl+';
export const PASTE_SHORTCUT = IS_MAC ? '⌘V' : 'Ctrl+V';

export function handleKeyboardActivate(e: React.KeyboardEvent, action: () => void): void {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    action();
  }
}

export function wrapAngle(deg: number): number {
  const next = (((deg + 180) % 360) + 360) % 360 - 180;
  if (Math.abs(next) < 0.05) return 0;
  const rounded = Number(next.toFixed(1));
  return rounded <= -180 || rounded >= 180 ? 180 : rounded;
}
