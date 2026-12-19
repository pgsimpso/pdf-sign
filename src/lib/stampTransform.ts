import type { NormalizedRect } from '../types';
import { clamp } from './mathUtils';
import { wrapAngle } from './platform';

export function computeMovedRect(
  orig: NormalizedRect,
  dxPx: number,
  dyPx: number,
  pageWidthPx: number,
  pageHeightPx: number
): NormalizedRect {
  if (pageWidthPx <= 0 || pageHeightPx <= 0) return orig;
  return {
    ...orig,
    x: clamp(orig.x + dxPx / pageWidthPx, 0, Math.max(0, 1 - orig.width)),
    y: clamp(orig.y + dyPx / pageHeightPx, 0, Math.max(0, 1 - orig.height)),
  };
}

export function computeResizedRect(
  orig: NormalizedRect,
  origRotationDeg: number,
  dxPx: number,
  dyPx: number,
  pageWidthPx: number,
  pageHeightPx: number
): NormalizedRect {
  if (pageWidthPx <= 0 || pageHeightPx <= 0) return orig;
  const rad = (origRotationDeg * Math.PI) / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);
  const localDxPx = dxPx * cosA + dyPx * sinA;
  const localDyPx = -dxPx * sinA + dyPx * cosA;
  const origWPx = orig.width * pageWidthPx;
  const origHPx = orig.height * pageHeightPx;
  const newWPx = clamp(origWPx + localDxPx, 0.028 * pageWidthPx, pageWidthPx);
  const newHPx = clamp(origHPx + localDyPx, 0.016 * pageHeightPx, pageHeightPx);
  const dW = newWPx - origWPx;
  const dH = newHPx - origHPx;
  const dCxPx = dW * 0.5 * cosA - dH * 0.5 * sinA;
  const dCyPx = dW * 0.5 * sinA + dH * 0.5 * cosA;
  const origCxPx = (orig.x + orig.width * 0.5) * pageWidthPx;
  const origCyPx = (orig.y + orig.height * 0.5) * pageHeightPx;
  const width = newWPx / pageWidthPx;
  const height = newHPx / pageHeightPx;
  return {
    x: clamp((origCxPx + dCxPx - newWPx * 0.5) / pageWidthPx, 0, Math.max(0, 1 - width)),
    y: clamp((origCyPx + dCyPx - newHPx * 0.5) / pageHeightPx, 0, Math.max(0, 1 - height)),
    width,
    height,
  };
}

export function computeRotatedAngle(
  origRotationDeg: number,
  startPointerAngleDeg: number,
  currentPointerAngleDeg: number,
  snapTo15Deg: boolean
): number {
  const wrapped = wrapAngle(origRotationDeg + (currentPointerAngleDeg - startPointerAngleDeg));
  if (snapTo15Deg) return wrapAngle(Math.round(wrapped / 15) * 15);
  return Math.abs(wrapped) < 0.35 ? 0 : wrapped;
}
