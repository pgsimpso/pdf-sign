export const clamp = (v: number, min: number, max: number) => (v < min ? min : v > max ? max : v);

export function buildIntegralImage(values: Float32Array, w: number, h: number): Float64Array {
  const s = w + 1;
  const out = new Float64Array((h + 1) * s);
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += values[y * w + x];
      out[(y + 1) * s + x + 1] = out[y * s + x + 1] + row;
    }
  }
  return out;
}

export function queryBoxSum(int: Float64Array, w: number, h: number, x0: number, y0: number, x1: number, y1: number) {
  const s = w + 1;
  const [ax, ay, bx, by] = [clamp(x0, 0, w), clamp(y0, 0, h), clamp(x1, 0, w), clamp(y1, 0, h)];
  return int[by * s + bx] - int[ay * s + bx] - int[by * s + ax] + int[ay * s + ax];
}
