import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const BETA_TAG_RE = /^v?(\d+)\.(\d+)\.(\d+)-beta(?:\.([0-9A-Za-z.-]+))?$/;
const NUMERIC_ID_RE = /^\d+$/;

/**
 * Returns true if the given GitHub release tag belongs to the beta prerelease track
 * (e.g. `v1.2.3-beta.42`, `v1.3.0-beta.1`, `1.2.3-beta.1.42`).
 *
 * @param {unknown} tagName
 */
export function isBetaReleaseTag(tagName) {
  if (typeof tagName !== 'string') return false;
  return BETA_TAG_RE.test(tagName.trim());
}

function parseBetaTagSemver(tagName) {
  const match = BETA_TAG_RE.exec(String(tagName || '').trim());
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    tail: match[4] ? match[4].split('.') : [],
  };
}

function compareBetaTagsDesc(aTag, bTag) {
  const pa = parseBetaTagSemver(aTag);
  const pb = parseBetaTagSemver(bTag);
  if (!pa || !pb) return 0;
  if (pa.major !== pb.major) return pb.major - pa.major;
  if (pa.minor !== pb.minor) return pb.minor - pa.minor;
  if (pa.patch !== pb.patch) return pb.patch - pa.patch;

  const len = Math.max(pa.tail.length, pb.tail.length);
  for (let i = 0; i < len; i++) {
    const ai = pa.tail[i];
    const bi = pb.tail[i];
    if (ai === undefined) return 1;
    if (bi === undefined) return -1;
    if (ai === bi) continue;

    const aNum = NUMERIC_ID_RE.test(ai);
    const bNum = NUMERIC_ID_RE.test(bi);
    if (aNum && bNum) return Number(bi) - Number(ai);
    if (aNum !== bNum) return aNum ? 1 : -1;
    return ai < bi ? 1 : -1;
  }
  return 0;
}

function getReleaseTimestamp(release) {
  const raw = release?.published_at || release?.created_at || '';
  const ts = Date.parse(raw);
  return Number.isFinite(ts) ? ts : 0;
}

/**
 * Selects which published beta prereleases to keep and which older ones to delete.
 * Stable releases, draft releases, and non-beta prereleases are never touched.
 *
 * @param {Array<object>} releases - List of GitHub release objects.
 * @param {object} [options]
 * @param {number} [options.keepCount=3] - Number of most recent beta releases to keep.
 * @param {string} [options.protectTag=''] - Optional tag (e.g. the release just published) to always keep.
 */
export function selectBetaReleasesToPrune(releases, { keepCount = 3, protectTag = '' } = {}) {
  if (!Number.isInteger(keepCount) || keepCount < 1) {
    throw new Error(`Invalid keepCount "${keepCount}". Expected an integer >= 1.`);
  }

  const normalizedProtect = String(protectTag || '').trim();
  const betaReleases = (Array.isArray(releases) ? releases : []).filter(
    (r) => r && !r.draft && Boolean(r.prerelease) && isBetaReleaseTag(r.tag_name)
  );

  const sorted = [...betaReleases].sort((a, b) => {
    if (normalizedProtect) {
      const aProtected = a.tag_name === normalizedProtect;
      const bProtected = b.tag_name === normalizedProtect;
      if (aProtected !== bProtected) return aProtected ? -1 : 1;
    }

    const timeDiff = getReleaseTimestamp(b) - getReleaseTimestamp(a);
    if (timeDiff !== 0) return timeDiff;

    const semverDiff = compareBetaTagsDesc(a.tag_name, b.tag_name);
    if (semverDiff !== 0) return semverDiff;

    return Number(b.id || 0) - Number(a.id || 0);
  });

  return {
    kept: sorted.slice(0, keepCount),
    toDelete: sorted.slice(keepCount),
  };
}

/**
 * Fetches all GitHub Releases for `owner/repo` and deletes published beta prereleases
 * (and their corresponding git tags) beyond the `keepCount` most recent beta releases.
 */
export async function pruneBetaReleases({
  owner,
  repo,
  token,
  keepCount = 3,
  protectTag = '',
  dryRun = false,
  apiBaseUrl = 'https://api.github.com',
  fetchImpl = globalThis.fetch,
}) {
  if (!owner || !repo) {
    throw new Error('Both owner and repo are required to prune beta releases.');
  }
  if (!token) {
    throw new Error('A GitHub token (GH_TOKEN or GITHUB_TOKEN) is required to prune beta releases.');
  }
  if (typeof fetchImpl !== 'function') {
    throw new Error('A fetch implementation is required.');
  }

  const headers = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'yellowtab-beta-pruner',
  };

  const base = apiBaseUrl.replace(/\/+$/, '');
  const allReleases = [];

  for (let page = 1; ; page++) {
    const url = `${base}/repos/${owner}/${repo}/releases?per_page=100&page=${page}`;
    const res = await fetchImpl(url, { method: 'GET', headers });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Failed to list GitHub releases (HTTP ${res.status}): ${body}`);
    }
    const items = await res.json();
    if (!Array.isArray(items) || items.length === 0) break;
    allReleases.push(...items);
    if (items.length < 100) break;
  }

  const { kept, toDelete } = selectBetaReleasesToPrune(allReleases, { keepCount, protectTag });

  if (!dryRun) {
    for (const release of toDelete) {
      const delReleaseUrl = `${base}/repos/${owner}/${repo}/releases/${release.id}`;
      const delReleaseRes = await fetchImpl(delReleaseUrl, { method: 'DELETE', headers });
      if (!delReleaseRes.ok && delReleaseRes.status !== 404) {
        const body = await delReleaseRes.text().catch(() => '');
        throw new Error(
          `Failed to delete beta release "${release.tag_name}" (id=${release.id}, HTTP ${delReleaseRes.status}): ${body}`
        );
      }

      if (release.tag_name) {
        const encodedTag = encodeURIComponent(release.tag_name);
        const delTagUrl = `${base}/repos/${owner}/${repo}/git/refs/tags/${encodedTag}`;
        const delTagRes = await fetchImpl(delTagUrl, { method: 'DELETE', headers });
        // 404 / 422 means the git tag reference was already removed.
        if (!delTagRes.ok && delTagRes.status !== 404 && delTagRes.status !== 422) {
          const body = await delTagRes.text().catch(() => '');
          throw new Error(
            `Failed to delete beta tag "${release.tag_name}" (HTTP ${delTagRes.status}): ${body}`
          );
        }
      }
    }
  }

  return { kept, deleted: toDelete, dryRun };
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
  const fullRepo = args.repo || process.env.GITHUB_REPOSITORY || '';
  const [owner, repo] = fullRepo.split('/');
  const keepCount = args.keep !== undefined ? Number.parseInt(args.keep, 10) : 3;
  const protectTag = args['protect-tag'] || '';
  const dryRun = args['dry-run'] === 'true';
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN || '';

  pruneBetaReleases({ owner, repo, token, keepCount, protectTag, dryRun })
    .then(({ kept, deleted }) => {
      console.log(
        `Beta release retention (keep=${keepCount}${dryRun ? ', dry-run' : ''}): kept [${kept
          .map((r) => r.tag_name)
          .join(', ')}]`
      );
      if (deleted.length === 0) {
        console.log('No older beta releases needed pruning.');
      } else {
        console.log(
          `${dryRun ? 'Would prune' : 'Pruned'} ${deleted.length} older beta release(s): [${deleted
            .map((r) => r.tag_name)
            .join(', ')}]`
        );
      }
    })
    .catch((err) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    });
}
