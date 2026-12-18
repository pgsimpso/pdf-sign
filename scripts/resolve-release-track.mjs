import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;

/**
 * Computes a monotonically increasing semver prerelease version for an automatic
 * beta build triggered from `master` (or a manual beta publish without a tag).
 *
 * - Stable base `1.2.2` + run 42       -> `1.2.3-beta.42` (strictly > `1.2.2` and < `1.2.3`)
 * - Beta base   `1.3.0-beta.1` + run 42 -> `1.3.0-beta.1.42` (strictly > `1.3.0-beta.1` and < `1.3.0`)
 *
 * @param {string} baseVersion
 * @param {number | string} runNumber
 */
export function computeAutoBetaVersion(baseVersion, runNumber) {
  const cleanVersion = String(baseVersion || '').trim();
  const match = SEMVER_RE.exec(cleanVersion);
  if (!match) {
    throw new Error(`Invalid package.json version "${cleanVersion}". Expected X.Y.Z or X.Y.Z-beta.N.`);
  }

  const parsedRun = Number.parseInt(String(runNumber ?? '').trim(), 10);
  if (!Number.isInteger(parsedRun) || parsedRun < 1) {
    throw new Error(`Invalid runNumber "${runNumber}". Expected a positive integer for auto-beta versioning.`);
  }

  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  const prerelease = match[4] ?? null;

  if (!prerelease) {
    return `${major}.${minor}.${patch + 1}-beta.${parsedRun}`;
  }

  const prereleaseId = prerelease.split('.')[0];
  if (prereleaseId !== 'beta') {
    throw new Error(
      `Unsupported prerelease identifier "${prereleaseId}" in version "${cleanVersion}". Use "-beta.N" (e.g. "1.2.0-beta.1") for the beta track.`
    );
  }

  return `${major}.${minor}.${patch}-${prerelease}.${parsedRun}`;
}

/**
 * Resolves and validates the release track (`stable` or `beta`) for a build/release.
 *
 * @param {object} options
 * @param {string} options.version - Package version from package.json (e.g. "1.2.0" or "1.2.0-beta.1").
 * @param {string} [options.tag] - Optional git tag (e.g. "v1.2.0-beta.1"). When set, must match `v${version}`.
 * @param {'auto' | 'stable' | 'beta'} [options.requestedTrack='auto'] - Optional track override from workflow_dispatch.
 * @param {boolean} [options.autoBeta=false] - When true, computes the next semver `-beta.<runNumber>` build version.
 * @param {number | string} [options.runNumber] - Monotonically increasing CI run number (required when autoBeta is true).
 */
export function resolveReleaseTrack({
  version,
  tag = '',
  requestedTrack = 'auto',
  autoBeta = false,
  runNumber,
}) {
  const cleanTag = String(tag || '').trim();
  if (autoBeta && cleanTag) {
    throw new Error(`Cannot combine autoBeta with an explicit git tag "${cleanTag}".`);
  }

  const cleanVersion = autoBeta
    ? computeAutoBetaVersion(version, runNumber)
    : String(version || '').trim();

  const match = SEMVER_RE.exec(cleanVersion);
  if (!match) {
    throw new Error(`Invalid package.json version "${cleanVersion}". Expected X.Y.Z or X.Y.Z-beta.N.`);
  }

  const prerelease = match[4] ?? null;
  const prereleaseId = prerelease ? prerelease.split('.')[0] : null;

  if (prereleaseId && prereleaseId !== 'beta') {
    throw new Error(
      `Unsupported prerelease identifier "${prereleaseId}" in version "${cleanVersion}". Use "-beta.N" (e.g. "1.2.0-beta.1") for the beta track.`
    );
  }

  if (cleanTag) {
    const expectedTag = `v${cleanVersion}`;
    if (cleanTag !== expectedTag) {
      throw new Error(
        `Git tag "${cleanTag}" does not match package.json version "${cleanVersion}" (expected "${expectedTag}").`
      );
    }
  }

  const normalizedRequested = String(requestedTrack || 'auto').trim().toLowerCase();
  if (!['auto', 'stable', 'beta'].includes(normalizedRequested)) {
    throw new Error(`Invalid release track "${requestedTrack}". Expected "auto", "stable", or "beta".`);
  }

  if (prereleaseId === 'beta' && normalizedRequested === 'stable') {
    throw new Error(
      `Cannot publish prerelease version "${cleanVersion}" to the stable release track.`
    );
  }

  const isBeta = autoBeta || prereleaseId === 'beta' || normalizedRequested === 'beta';
  const track = isBeta ? 'beta' : 'stable';

  return {
    version: cleanVersion,
    tag: `v${cleanVersion}`,
    track,
    channel: isBeta ? 'beta' : 'latest',
    releaseType: isBeta ? 'prerelease' : 'release',
    isPrerelease: isBeta,
  };
}

function parseCliArgs(argv) {
  const args = {};
  for (const raw of argv) {
    if (!raw.startsWith('--')) continue;
    const eq = raw.indexOf('=');
    if (eq === -1) {
      args[raw.slice(2)] = 'true';
    } else {
      args[raw.slice(2, eq)] = raw.slice(eq + 1);
    }
  }
  return args;
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  const args = parseCliArgs(process.argv.slice(2));
  const pkgPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));

  const resolved = resolveReleaseTrack({
    version: args.version || pkg.version,
    tag: args.tag || '',
    requestedTrack: args.track || 'auto',
    autoBeta: args['auto-beta'] === 'true',
    runNumber: args['run-number'],
  });

  if (process.env.GITHUB_OUTPUT) {
    const lines = [
      `version=${resolved.version}`,
      `tag=${resolved.tag}`,
      `track=${resolved.track}`,
      `channel=${resolved.channel}`,
      `release_type=${resolved.releaseType}`,
      `is_prerelease=${resolved.isPrerelease ? 'true' : 'false'}`,
    ];
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `${lines.join('\n')}\n`, 'utf-8');
  }

  console.log(
    `Resolved release track: version=${resolved.version} tag=${resolved.tag} track=${resolved.track} channel=${resolved.channel} releaseType=${resolved.releaseType}`
  );
}
