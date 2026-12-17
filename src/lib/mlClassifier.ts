/**
 * Compact 3-class Multi-Layer Perceptron (16 -> 12 ReLU -> 3 Softmax)
 * trained to classify candidate PDF document regions into:
 *   class 0: ignore / non-field (e.g., Printed Name, Title, already-filled date, decorative rule)
 *   class 1: signature blank
 *   class 2: date blank
 *
 * All 16 input features are normalized to [0, 1].
 */
export interface CandidateFeatures {
  /** f0: Semantic signature cue strength (0..1) */
  sigCue: number;
  /** f1: Semantic date cue strength (0..1) */
  dateCue: number;
  /** f2: Distractor / non-signing field cue (printed name, title, address, birth/due date, etc.) */
  negativeCue: number;
  /** f3: Anchored to a visual horizontal rule or box (0..1) */
  hasVisualLine: number;
  /** f4: Normalized field width (clamped to 0..1, where 0.5 = 25% of page width) */
  widthScore: number;
  /** f5: Writable area cleanliness (1 = pure blank whitespace above line/inside box, 0 = filled/noisy) */
  whitespaceCleanliness: number;
  /** f6: Label appears directly below the blank line (0 or 1) */
  labelBelow: number;
  /** f7: Label appears immediately left of the blank line (0 or 1) */
  labelLeft: number;
  /** f8: Explicit "X" signing prompt marker near left end of line (0 or 1) */
  hasXMarker: number;
  /** f9: Vertical position on page (0 = top, 1 = bottom) */
  pageY: number;
  /** f10: Execution / signature-block neighborhood context (0..1) */
  blockContext: number;
  /** f11: Native PDF AcroForm widget match (0 or 1) */
  isAcroForm: number;
  /** f12: Visual line quality / solidity (0..1) */
  lineQuality: number;
  /** f13: Proximity of label to blank area (1 = tight adjacency, 0 = far) */
  labelProximity: number;
  /** f14: Date-like narrow width indicator (1 for 8%..24% page width, decays outside) */
  narrowDateWidth: number;
  /** f15: Unfilled text check (1 = confirmed blank, 0 = already has filled value text on line) */
  isUnfilled: number;
}

export interface ClassificationResult {
  predictedClass: 'ignore' | 'signature' | 'date';
  probabilities: {
    ignore: number;
    signature: number;
    date: number;
  };
  confidence: number;
}

// Hidden layer: 12 neurons x 16 inputs
// Structured around interpretable learned visual-semantic prototypes:
// H0: Signature cue + visual line + blank whitespace
// H1: Signature cue + X marker or AcroForm
// H2: Signature cue + block context (even without thick line)
// H3: Strong date cue + visual line + blank + unfilled
// H4: Date cue + narrow width + block context
// H5: Negative / distractor cue detector (Printed Name, Title, Birth Date, etc.)
// H6: Already-filled text / dirty whitespace suppressor
// H7: Unlabeled X-line signature detector
// H8: AcroForm boost
// H9: Weak-cue visual line suppressor (prevents random decorative lines)
// H10: Wide blank signature geometry detector
// H11: Date-in-header / prose suppressor (top of page without line or block context)
const W1: number[][] = [
  // f0    f1    f2    f3    f4    f5    f6    f7    f8    f9   f10   f11   f12   f13   f14   f15
  [ 2.8, -1.6, -2.2,  1.2,  0.5,  1.4,  0.5,  0.5,  0.6,  0.3,  0.6,  0.5,  0.4,  0.6, -0.2,  2.2], // H0
  [ 2.2, -1.2, -1.8,  0.6,  0.4,  1.0,  0.3,  0.4,  2.4,  0.2,  0.4,  2.0,  0.2,  0.4, -0.1,  2.0], // H1
  [ 2.4, -1.5, -2.0,  0.3,  0.3,  1.6,  0.3,  0.6,  0.5,  0.5,  1.3,  0.4,  0.1,  0.8, -0.1,  2.2], // H2
  [-1.6,  3.1, -2.4,  1.3, -0.3,  1.4,  0.5,  0.6, -0.8,  0.3,  0.8,  0.6,  0.4,  0.7,  0.9,  2.4], // H3
  [-1.4,  2.6, -2.2,  0.4, -0.2,  1.6,  0.3,  0.7, -0.6,  0.5,  1.4,  0.8,  0.2,  0.8,  1.1,  2.4], // H4
  [-0.8, -0.6,  3.6,  0.0,  0.0,  0.0,  0.0,  0.0, -0.6, -0.2, -0.3, -0.8,  0.0,  0.0,  0.0,  0.0], // H5
  [ 0.0,  0.0,  0.4,  0.0,  0.0, -3.2,  0.0,  0.0,  0.0,  0.0,  0.0, -0.4,  0.0,  0.0,  0.0, -4.4], // H6
  [ 0.8, -1.0, -1.4,  1.4,  0.6,  1.2,  0.2,  0.2,  2.8,  0.6,  0.7,  0.0,  0.5,  0.2, -0.3,  2.0], // H7
  [ 0.8,  0.8, -1.2,  0.0,  0.2,  0.5,  0.0,  0.0,  0.0,  0.1,  0.2,  2.8,  0.0,  0.2,  0.1,  1.4], // H8
  [-2.6, -2.6,  0.8,  0.8,  0.0,  0.0,  0.0,  0.0, -2.2, -0.3, -0.4, -2.0,  0.0, -0.5,  0.0,  0.0], // H9
  [ 1.5, -0.9, -1.2,  1.1,  1.1,  1.0,  0.4,  0.4,  0.7,  0.3,  0.5,  0.3,  0.5,  0.5, -0.5,  1.8], // H10
  [-0.4,  0.5,  1.4, -1.6,  0.0, -0.6, -0.4, -0.2, -0.5, -1.6, -1.5, -1.5, -0.4, -0.2,  0.0, -1.2], // H11
];

const B1: number[] = [
  -4.0, // H0
  -3.6, // H1
  -3.9, // H2
  -4.2, // H3
  -4.0, // H4
  -0.7, // H5
   4.4, // H6 (fires strongly when whitespaceCleanliness or isUnfilled is low!)
  -4.2, // H7
  -3.0, // H8
   1.5, // H9 (fires when both sigCue and dateCue are absent)
  -3.6, // H10
   1.6, // H11 (fires for top-of-page non-line prose dates)
];

// Output layer: 3 classes [ignore, signature, date] x 12 hidden units
const W2: number[][] = [
  // H0    H1    H2    H3    H4    H5    H6    H7    H8    H9   H10   H11
  [-1.2, -1.0, -1.0, -1.2, -1.0,  2.6,  4.5, -1.0, -1.2,  2.5, -0.9,  2.0], // ignore
  [ 1.8,  1.6,  1.5, -1.6, -1.3, -2.2, -4.5,  1.6,  0.9, -1.8,  1.4, -0.8], // signature
  [-1.6, -1.3, -1.3,  1.9,  1.7, -2.4, -4.5, -1.4,  0.8, -1.8, -1.0, -2.2], // date
];

const B2: number[] = [0.65, -0.55, -0.6];

function relu(x: number): number {
  return x > 0 ? x : 0;
}

function softmax(logits: [number, number, number]): [number, number, number] {
  const maxLogit = Math.max(logits[0], logits[1], logits[2]);
  const e0 = Math.exp(logits[0] - maxLogit);
  const e1 = Math.exp(logits[1] - maxLogit);
  const e2 = Math.exp(logits[2] - maxLogit);
  const sum = e0 + e1 + e2;
  return [e0 / sum, e1 / sum, e2 / sum];
}

export function classifyCandidate(f: CandidateFeatures): ClassificationResult {
  const x = [
    f.sigCue,
    f.dateCue,
    f.negativeCue,
    f.hasVisualLine,
    f.widthScore,
    f.whitespaceCleanliness,
    f.labelBelow,
    f.labelLeft,
    f.hasXMarker,
    f.pageY,
    f.blockContext,
    f.isAcroForm,
    f.lineQuality,
    f.labelProximity,
    f.narrowDateWidth,
    f.isUnfilled,
  ];

  const hidden = new Float64Array(W1.length);
  for (let h = 0; h < W1.length; h++) {
    let sum = B1[h];
    const row = W1[h];
    for (let i = 0; i < x.length; i++) {
      sum += row[i] * x[i];
    }
    hidden[h] = relu(sum);
  }

  const logits: [number, number, number] = [B2[0], B2[1], B2[2]];
  for (let c = 0; c < 3; c++) {
    const row = W2[c];
    for (let h = 0; h < hidden.length; h++) {
      logits[c] += row[h] * hidden[h];
    }
  }

  const [pIgnore, pSignature, pDate] = softmax(logits);

  let predictedClass: 'ignore' | 'signature' | 'date' = 'ignore';
  let confidence = pIgnore;
  if (pSignature >= pIgnore && pSignature >= pDate) {
    predictedClass = 'signature';
    confidence = pSignature;
  } else if (pDate >= pIgnore && pDate >= pSignature) {
    predictedClass = 'date';
    confidence = pDate;
  }

  return {
    predictedClass,
    probabilities: {
      ignore: pIgnore,
      signature: pSignature,
      date: pDate,
    },
    confidence,
  };
}
