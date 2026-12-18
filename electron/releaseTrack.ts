export type UpdateChannel = 'stable' | 'beta';

export interface ElectronUpdaterChannelConfig {
  channel: 'latest' | 'beta';
  allowPrerelease: boolean;
  allowDowngrade: boolean;
}

interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

const SEMVER_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;
const NUMERIC_ID_RE = /^\d+$/;

function parseSemver(raw: string): ParsedSemver | null {
  const match = SEMVER_RE.exec(raw.trim());
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split('.') : [],
  };
}

export function isPrereleaseVersion(version: string): boolean {
  const parsed = parseSemver(version);
  return parsed ? parsed.prerelease.length > 0 : false;
}

export function getPrereleaseIdentifier(version: string): string | null {
  const parsed = parseSemver(version);
  return parsed && parsed.prerelease.length > 0 ? parsed.prerelease[0] : null;
}

export function defaultUpdateChannelForVersion(currentVersion?: string): UpdateChannel {
  if (currentVersion && isPrereleaseVersion(currentVersion)) {
    return 'beta';
  }
  return 'stable';
}

export function normalizeUpdateChannel(value: unknown, currentVersion?: string): UpdateChannel {
  if (value === 'stable' || value === 'beta') {
    return value;
  }
  return defaultUpdateChannelForVersion(currentVersion);
}

export function resolveUpdaterChannelConfig(
  track: UpdateChannel,
  currentVersion: string,
): ElectronUpdaterChannelConfig {
  if (track === 'beta') {
    return {
      channel: 'beta',
      allowPrerelease: true,
      allowDowngrade: false,
    };
  }
  return {
    channel: 'latest',
    allowPrerelease: false,
    // Allow users who opted into a beta build to cleanly return to the latest stable release.
    allowDowngrade: isPrereleaseVersion(currentVersion),
  };
}

export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return 0;

  if (pa.major !== pb.major) return pa.major < pb.major ? -1 : 1;
  if (pa.minor !== pb.minor) return pa.minor < pb.minor ? -1 : 1;
  if (pa.patch !== pb.patch) return pa.patch < pb.patch ? -1 : 1;

  const aPre = pa.prerelease;
  const bPre = pb.prerelease;
  if (aPre.length === 0 && bPre.length === 0) return 0;
  if (aPre.length === 0) return 1;
  if (bPre.length === 0) return -1;

  const len = Math.max(aPre.length, bPre.length);
  for (let i = 0; i < len; i++) {
    const ai = aPre[i];
    const bi = bPre[i];
    if (ai === undefined) return -1;
    if (bi === undefined) return 1;
    if (ai === bi) continue;

    const aNum = NUMERIC_ID_RE.test(ai);
    const bNum = NUMERIC_ID_RE.test(bi);
    if (aNum && bNum) {
      return Number(ai) < Number(bi) ? -1 : 1;
    }
    if (aNum !== bNum) {
      return aNum ? -1 : 1;
    }
    return ai < bi ? -1 : 1;
  }

  return 0;
}
