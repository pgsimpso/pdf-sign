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
import { resolveReleaseTrack } from '../scripts/resolve-release-track.mjs';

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
      track: 'stable',
      channel: 'latest',
      releaseType: 'release',
      isPrerelease: false,
    });
  });

  it('resolves beta versions to beta track and GitHub prerelease', () => {
    expect(resolveReleaseTrack({ version: '1.2.0-beta.1', tag: 'v1.2.0-beta.1', requestedTrack: 'auto' })).toEqual({
      version: '1.2.0-beta.1',
      track: 'beta',
      channel: 'beta',
      releaseType: 'prerelease',
      isPrerelease: true,
    });
  });

  it('allows manual workflow_dispatch beta override on a non-tagged build', () => {
    expect(resolveReleaseTrack({ version: '1.2.0', requestedTrack: 'beta' })).toEqual({
      version: '1.2.0',
      track: 'beta',
      channel: 'beta',
      releaseType: 'prerelease',
      isPrerelease: true,
    });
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
