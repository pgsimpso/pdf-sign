export interface CandidateFeatures {
  sigCue: number; dateCue: number; negativeCue: number; hasVisualLine: number;
  widthScore: number; whitespaceCleanliness: number; labelBelow: number; labelLeft: number;
  hasXMarker: number; pageY: number; blockContext: number; isAcroForm: number;
  lineQuality: number; labelProximity: number; narrowDateWidth: number; isUnfilled: number;
  initialCue?: number;
}

export interface ClassificationResult {
  predictedClass: 'ignore' | 'signature' | 'initials' | 'date';
  probabilities: { ignore: number; signature: number; initials: number; date: number };
  confidence: number;
}

const W1 = [
  [ 2.8, -1.6, -2.2,  1.2,  0.5,  1.4,  0.5,  0.5,  0.6,  0.3,  0.6,  0.5,  0.4,  0.6, -0.2,  2.2],
  [ 2.2, -1.2, -1.8,  0.6,  0.4,  1.0,  0.3,  0.4,  2.4,  0.2,  0.4,  2.0,  0.2,  0.4, -0.1,  2.0],
  [ 2.4, -1.5, -2.0,  0.3,  0.3,  1.6,  0.3,  0.6,  0.5,  0.5,  1.3,  0.4,  0.1,  0.8, -0.1,  2.2],
  [-1.6,  3.1, -2.4,  1.3, -0.3,  1.4,  0.5,  0.6, -0.8,  0.3,  0.8,  0.6,  0.4,  0.7,  0.9,  2.4],
  [-1.4,  2.6, -2.2,  0.4, -0.2,  1.6,  0.3,  0.7, -0.6,  0.5,  1.4,  0.8,  0.2,  0.8,  1.1,  2.4],
  [-0.8, -0.6,  3.6,  0.0,  0.0,  0.0,  0.0,  0.0, -0.6, -0.2, -0.3, -0.8,  0.0,  0.0,  0.0,  0.0],
  [ 0.0,  0.0,  0.4,  0.0,  0.0, -3.2,  0.0,  0.0,  0.0,  0.0,  0.0, -0.4,  0.0,  0.0,  0.0, -4.4],
  [ 0.8, -1.0, -1.4,  1.4,  0.6,  1.2,  0.2,  0.2,  2.8,  0.6,  0.7,  0.0,  0.5,  0.2, -0.3,  2.0],
  [ 0.8,  0.8, -1.2,  0.0,  0.2,  0.5,  0.0,  0.0,  0.0,  0.1,  0.2,  2.8,  0.0,  0.2,  0.1,  1.4],
  [-2.6, -2.6,  0.8,  0.8,  0.0,  0.0,  0.0,  0.0, -2.2, -0.3, -0.4, -2.0,  0.0, -0.5,  0.0,  0.0],
  [ 1.5, -0.9, -1.2,  1.1,  1.1,  1.0,  0.4,  0.4,  0.7,  0.3,  0.5,  0.3,  0.5,  0.5, -0.5,  1.8],
  [-0.4,  0.5,  1.4, -1.6,  0.0, -0.6, -0.4, -0.2, -0.5, -1.6, -1.5, -1.5, -0.4, -0.2,  0.0, -1.2],
];
const B1 = [-4.0, -3.6, -3.9, -4.2, -4.0, -0.7, 4.4, -4.2, -3.0, 1.5, -3.6, 1.6];
const W2 = [
  [-1.2, -1.0, -1.0, -1.2, -1.0,  2.6,  4.5, -1.0, -1.2,  2.5, -0.9,  2.0],
  [ 1.8,  1.6,  1.5, -1.6, -1.3, -2.2, -4.5,  1.6,  0.9, -1.8,  1.4, -0.8],
  [-1.6, -1.3, -1.3,  1.9,  1.7, -2.4, -4.5, -1.4,  0.8, -1.8, -1.0, -2.2],
];
const B2 = [0.65, -0.55, -0.6];

export function classifyCandidate(f: CandidateFeatures): ClassificationResult {
  const initCue = f.initialCue ?? 0;
  const x = [
    f.sigCue, f.dateCue, f.negativeCue, f.hasVisualLine, f.widthScore, f.whitespaceCleanliness,
    f.labelBelow, f.labelLeft, f.hasXMarker, f.pageY, f.blockContext, f.isAcroForm,
    f.lineQuality, f.labelProximity, f.narrowDateWidth, f.isUnfilled,
  ];
  const hidden = W1.map((row, h) => Math.max(0, row.reduce((s, w, i) => s + w * x[i], B1[h])));
  const baseLogits = W2.map((row, c) => row.reduce((s, w, h) => s + w * hidden[h], B2[c]));

  let initLogit = -12;
  if (initCue > 0.05) {
    const compactness = f.widthScore <= 0.45 ? 1.1 : f.widthScore <= 0.62 ? 0.3 : -1.8;
    initLogit =
      -3.8 +
      5.4 * initCue +
      1.6 * f.hasVisualLine +
      1.6 * f.whitespaceCleanliness +
      2.6 * f.isUnfilled +
      0.9 * f.labelProximity +
      0.9 * compactness +
      0.9 * f.isAcroForm -
      4.5 * f.negativeCue -
      2.6 * f.sigCue -
      (f.isUnfilled < 0.5 ? 5.2 : 0) -
      (f.whitespaceCleanliness < 0.32 ? 3.5 : 0);
    // Keep "Tenant Initial /Date" or "Buyer Initials" from misclassifying as a full signature or standalone date
    baseLogits[1] -= 2.2 * initCue;
    baseLogits[2] -= 2.2 * initCue;
    // Also reduce the MLP's "no sig/date cue" ignore penalty when a strong initial cue is present
    baseLogits[0] -= 2.6 * initCue * f.isUnfilled * (1 - f.negativeCue);
  }

  const logits = [baseLogits[0], baseLogits[1], initLogit, baseLogits[2]];
  const maxL = Math.max(...logits);
  const exps = logits.map((l) => Math.exp(l - maxL));
  const sum = exps[0] + exps[1] + exps[2] + exps[3];
  const [ignore, signature, initials, date] = [exps[0] / sum, exps[1] / sum, exps[2] / sum, exps[3] / sum];
  const probs = { ignore, signature, initials, date };
  const predictedClass = (['ignore', 'signature', 'initials', 'date'] as const).reduce((best, cur) =>
    probs[cur] > probs[best] ? cur : best
  );
  return { predictedClass, probabilities: probs, confidence: probs[predictedClass] };
}
