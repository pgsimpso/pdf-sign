import { describe, it, expect } from 'vitest';
import {
  compareSemver,
  defaultUpdateChannelForVersion,
  getPrereleaseIdentifier,
  isPrereleaseVersion,
  normalizeUpdateChannel,
  resolveUpdaterChannelConfig,
} from '../electron/releaseTrack';
// @ts-expect-error ESM .mjs helper script without separate .d.ts
import { computeAutoBetaVersion, resolveReleaseTrack } from '../scripts/resolve-release-track.mjs';
// @ts-expect-error ESM .mjs helper script without separate .d.ts
import { isBetaReleaseTag, pruneBetaReleases, selectBetaReleasesToPrune } from '../scripts/prune-beta-releases.mjs';

describe('releaseTrack helpers', () => {
  it('detects prerelease versions accurately', () => {
    expect(isPrereleaseVersion('1.1.0')).toBe(false);
    expect(isPrereleaseVersion('v1.2.0')).toBe(false);
    expect(isPrereleaseVersion('1.2.0+build.5')).toBe(false);
    expect(isPrereleaseVersion('1.2.0-beta.1')).toBe(true);
    expect(isPrereleaseVersion('v1.2.0-beta.12')).toBe(true);
    expect(getPrereleaseIdentifier('1.2.0-beta.1')).toBe('beta');
    expect(getPrereleaseIdentifier('1.2.0')).toBeNull();
  });

  it('defaults to stable for normal builds and beta for manually installed prerelease builds', () => {
    expect(defaultUpdateChannelForVersion('1.1.0')).toBe('stable');
    expect(defaultUpdateChannelForVersion('1.2.0-beta.1')).toBe('beta');
    expect(normalizeUpdateChannel(undefined, '1.1.0')).toBe('stable');
    expect(normalizeUpdateChannel(undefined, '1.2.0-beta.1')).toBe('beta');
    expect(normalizeUpdateChannel('stable', '1.2.0-beta.1')).toBe('stable');
    expect(normalizeUpdateChannel('beta', '1.1.0')).toBe('beta');
    expect(normalizeUpdateChannel('invalid', '1.1.0')).toBe('stable');
  });

  it('resolves electron-updater channel, prerelease, and downgrade settings per track', () => {
    // Stable user on stable build: never pulls prereleases, never downgrades
    expect(resolveUpdaterChannelConfig('stable', '1.1.0')).toEqual({
      channel: 'latest',
      allowPrerelease: false,
      allowDowngrade: false,
    });

    // User opting into beta from stable: checks beta + prereleases, no downgrade
    expect(resolveUpdaterChannelConfig('beta', '1.1.0')).toEqual({
      channel: 'beta',
      allowPrerelease: true,
      allowDowngrade: false,
    });

    // User on beta build staying on beta: checks beta + prereleases, no downgrade
    expect(resolveUpdaterChannelConfig('beta', '1.2.0-beta.1')).toEqual({
      channel: 'beta',
      allowPrerelease: true,
      allowDowngrade: false,
    });

    // User on beta build opting back out to stable: allows switching back to latest stable
    expect(resolveUpdaterChannelConfig('stable', '1.2.0-beta.1')).toEqual({
      channel: 'latest',
      allowPrerelease: false,
      allowDowngrade: true,
    });
  });

  it('compares semver versions including beta prereleases', () => {
    expect(compareSemver('1.1.0', '1.1.0')).toBe(0);
    expect(compareSemver('1.2.0-beta.1', '1.1.0')).toBe(1);
    expect(compareSemver('1.1.0', '1.2.0-beta.1')).toBe(-1);
    expect(compareSemver('1.2.0-beta.2', '1.2.0-beta.10')).toBe(-1);
    expect(compareSemver('1.2.0', '1.2.0-beta.10')).toBe(1);
    expect(compareSemver('v1.2.0-beta.1', '1.2.0-beta.1')).toBe(0);
  });
});

describe('CI resolve-release-track script', () => {
  it('resolves stable versions to stable track and GitHub release', () => {
    expect(resolveReleaseTrack({ version: '1.2.0', tag: 'v1.2.0', requestedTrack: 'auto' })).toEqual({
      version: '1.2.0',
      tag: 'v1.2.0',
      track: 'stable',
      channel: 'latest',
      releaseType: 'release',
      isPrerelease: false,
    });
  });

  it('resolves beta versions to beta track and GitHub prerelease', () => {
    expect(resolveReleaseTrack({ version: '1.2.0-beta.1', tag: 'v1.2.0-beta.1', requestedTrack: 'auto' })).toEqual({
      version: '1.2.0-beta.1',
      tag: 'v1.2.0-beta.1',
      track: 'beta',
      channel: 'beta',
      releaseType: 'prerelease',
      isPrerelease: true,
    });
  });

  it('allows manual workflow_dispatch beta override on a non-tagged build', () => {
    expect(resolveReleaseTrack({ version: '1.2.0', requestedTrack: 'beta' })).toEqual({
      version: '1.2.0',
      tag: 'v1.2.0',
      track: 'beta',
      channel: 'beta',
      releaseType: 'prerelease',
      isPrerelease: true,
    });
  });

  it('computes monotonically increasing auto-beta versions for master pushes', () => {
    const first = computeAutoBetaVersion('1.2.2', 42);
    const second = computeAutoBetaVersion('1.2.2', 43);
    expect(first).toBe('1.2.3-beta.42');
    expect(second).toBe('1.2.3-beta.43');
    // Strictly newer than current stable 1.2.2, strictly increasing across runs, strictly older than stable 1.2.3
    expect(compareSemver(first, '1.2.2')).toBe(1);
    expect(compareSemver(second, first)).toBe(1);
    expect(compareSemver('1.2.3', second)).toBe(1);

    // Works when package.json already holds a beta prerelease version
    const nestedFirst = computeAutoBetaVersion('1.3.0-beta.1', 42);
    const nestedSecond = computeAutoBetaVersion('1.3.0-beta.1', 43);
    expect(nestedFirst).toBe('1.3.0-beta.1.42');
    expect(nestedSecond).toBe('1.3.0-beta.1.43');
    expect(compareSemver(nestedFirst, '1.3.0-beta.1')).toBe(1);
    expect(compareSemver(nestedSecond, nestedFirst)).toBe(1);
    expect(compareSemver('1.3.0', nestedSecond)).toBe(1);
  });

  it('resolves auto-beta builds from master to beta track and prerelease tag', () => {
    expect(
      resolveReleaseTrack({ version: '1.2.2', requestedTrack: 'beta', autoBeta: true, runNumber: 57 })
    ).toEqual({
      version: '1.2.3-beta.57',
      tag: 'v1.2.3-beta.57',
      track: 'beta',
      channel: 'beta',
      releaseType: 'prerelease',
      isPrerelease: true,
    });
  });

  it('rejects invalid auto-beta combinations and run numbers', () => {
    expect(() => computeAutoBetaVersion('1.2.2', 0)).toThrow(/Invalid runNumber/);
    expect(() =>
      resolveReleaseTrack({ version: '1.2.2', tag: 'v1.2.2', autoBeta: true, runNumber: 12 })
    ).toThrow(/Cannot combine autoBeta/);
  });

  it('rejects publishing a prerelease version to the stable track', () => {
    expect(() =>
      resolveReleaseTrack({ version: '1.2.0-beta.1', requestedTrack: 'stable' })
    ).toThrow(/Cannot publish prerelease version/);
  });

  it('rejects mismatched git tag and package.json version', () => {
    expect(() =>
      resolveReleaseTrack({ version: '1.1.0', tag: 'v1.2.0-beta.1', requestedTrack: 'auto' })
    ).toThrow(/does not match package\.json version/);
  });

  it('rejects unsupported prerelease identifiers so beta users never miss releases', () => {
    expect(() =>
      resolveReleaseTrack({ version: '1.2.0-alpha.1', tag: 'v1.2.0-alpha.1', requestedTrack: 'auto' })
    ).toThrow(/Unsupported prerelease identifier/);
  });
});

describe('CI prune-beta-releases script', () => {
  it('identifies beta release tags accurately', () => {
    expect(isBetaReleaseTag('v1.2.3-beta.42')).toBe(true);
    expect(isBetaReleaseTag('v1.3.0-beta.1.42')).toBe(true);
    expect(isBetaReleaseTag('1.2.3-beta.1')).toBe(true);
    expect(isBetaReleaseTag('v1.2.3')).toBe(false);
    expect(isBetaReleaseTag('v1.2.3-alpha.1')).toBe(false);
    expect(isBetaReleaseTag('nightly')).toBe(false);
  });

  it('keeps the 3 most recent published beta releases and marks the 4th+ oldest for deletion without touching stable or draft releases', () => {
    const releases = [
      { id: 100, tag_name: 'v1.2.2', prerelease: false, draft: false, published_at: '2026-12-18T12:00:00Z' },
      { id: 101, tag_name: 'v1.2.3-beta.40', prerelease: true, draft: false, published_at: '2026-12-18T08:00:00Z' },
      { id: 102, tag_name: 'v1.2.3-beta.41', prerelease: true, draft: false, published_at: '2026-12-18T09:00:00Z' },
      { id: 103, tag_name: 'v1.2.3-beta.42', prerelease: true, draft: false, published_at: '2026-12-18T10:00:00Z' },
      { id: 104, tag_name: 'v1.2.3-beta.43', prerelease: true, draft: false, published_at: '2026-12-18T11:00:00Z' },
      { id: 105, tag_name: 'v1.2.3-beta.44', prerelease: true, draft: false, published_at: '2026-12-18T12:30:00Z' },
      { id: 106, tag_name: 'v1.2.3-beta.99', prerelease: true, draft: true, published_at: null, created_at: '2026-12-18T13:00:00Z' },
      { id: 107, tag_name: 'v1.2.3-rc.1', prerelease: true, draft: false, published_at: '2026-12-18T07:00:00Z' },
    ];

    const { kept, toDelete } = selectBetaReleasesToPrune(releases, {
      keepCount: 3,
      protectTag: 'v1.2.3-beta.44',
    });

    expect(kept.map((r: { tag_name: string }) => r.tag_name)).toEqual([
      'v1.2.3-beta.44',
      'v1.2.3-beta.43',
      'v1.2.3-beta.42',
    ]);
    expect(toDelete.map((r: { tag_name: string }) => r.tag_name)).toEqual([
      'v1.2.3-beta.41',
      'v1.2.3-beta.40',
    ]);
  });

  it('prunes older beta releases and their git tags via GitHub API and respects dryRun', async () => {
    const requests: Array<{ method: string; url: string }> = [];
    const mockReleases = [
      { id: 10, tag_name: 'v1.2.2', prerelease: false, draft: false, published_at: '2026-12-18T06:00:00Z' },
      { id: 14, tag_name: 'v1.2.3-beta.4', prerelease: true, draft: false, published_at: '2026-12-18T10:00:00Z' },
      { id: 13, tag_name: 'v1.2.3-beta.3', prerelease: true, draft: false, published_at: '2026-12-18T09:00:00Z' },
      { id: 12, tag_name: 'v1.2.3-beta.2', prerelease: true, draft: false, published_at: '2026-12-18T08:00:00Z' },
      { id: 11, tag_name: 'v1.2.3-beta.1', prerelease: true, draft: false, published_at: '2026-12-18T07:00:00Z' },
    ];

    const mockFetch = async (url: string, init?: { method?: string }) => {
      const method = init?.method || 'GET';
      requests.push({ method, url });
      if (method === 'GET') {
        return { ok: true, status: 200, json: async () => mockReleases, text: async () => '' };
      }
      return { ok: true, status: 204, json: async () => null, text: async () => '' };
    };

    const dryResult = await pruneBetaReleases({
      owner: 'pgsimpso',
      repo: 'pdf-sign',
      token: 'test-token',
      keepCount: 3,
      protectTag: 'v1.2.3-beta.4',
      dryRun: true,
      fetchImpl: mockFetch,
    });
    expect(dryResult.deleted.map((r: { tag_name: string }) => r.tag_name)).toEqual(['v1.2.3-beta.1']);
    expect(requests.filter((r) => r.method === 'DELETE')).toHaveLength(0);

    requests.length = 0;
    const liveResult = await pruneBetaReleases({
      owner: 'pgsimpso',
      repo: 'pdf-sign',
      token: 'test-token',
      keepCount: 3,
      protectTag: 'v1.2.3-beta.4',
      dryRun: false,
      fetchImpl: mockFetch,
    });

    expect(liveResult.kept.map((r: { tag_name: string }) => r.tag_name)).toEqual([
      'v1.2.3-beta.4',
      'v1.2.3-beta.3',
      'v1.2.3-beta.2',
    ]);
    expect(liveResult.deleted.map((r: { tag_name: string }) => r.tag_name)).toEqual(['v1.2.3-beta.1']);
    expect(requests).toEqual([
      { method: 'GET', url: 'https://api.github.com/repos/pgsimpso/pdf-sign/releases?per_page=100&page=1' },
      { method: 'DELETE', url: 'https://api.github.com/repos/pgsimpso/pdf-sign/releases/11' },
      { method: 'DELETE', url: 'https://api.github.com/repos/pgsimpso/pdf-sign/git/refs/tags/v1.2.3-beta.1' },
    ]);
  });
});
