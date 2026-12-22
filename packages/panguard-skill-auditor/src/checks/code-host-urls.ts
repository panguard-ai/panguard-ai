/**
 * Recognize download URLs on public code hosts.
 * 辨識公開程式碼託管平台上的下載網址。
 *
 * A repository page on github.com, gitlab.com or bitbucket.org is a link to
 * read. A raw file, release asset, archive or gist raw URL is content that
 * anyone with an account can upload, and fetching it is an external download
 * the same as any other domain (#82).
 *
 * @module @panguard-ai/panguard-skill-auditor/checks/code-host-urls
 */

/** Hosts that serve only user-uploaded content / 只提供使用者上傳內容的主機 */
const USER_CONTENT_HOSTS: ReadonlySet<string> = new Set([
  'raw.githubusercontent.com',
  'gist.githubusercontent.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'codeload.github.com',
  'bbuseruploads.s3.amazonaws.com',
]);

/** Path patterns of downloads, per code host / 各平台的下載路徑樣式 */
const DOWNLOAD_PATHS: ReadonlyMap<string, readonly RegExp[]> = new Map([
  [
    'github.com',
    [
      /^\/[^/]+\/[^/]+\/raw\//,
      /^\/[^/]+\/[^/]+\/releases\/(?:latest\/)?download\//,
      /^\/[^/]+\/[^/]+\/archive\//,
      /^\/[^/]+\/[^/]+\/zipball(\/|$)/,
      /^\/[^/]+\/[^/]+\/tarball(\/|$)/,
      /^\/[^/]+\/[^/]+\/blob\/[^?#]*[?&]raw=true/,
    ],
  ],
  ['gist.github.com', [/^\/[^/]+\/[^/]+\/raw(\/|$)/, /^\/[^/]+\/[^/]+\/archive\//]],
  [
    'gitlab.com',
    [
      /^\/.+\/-\/raw\//,
      /^\/.+\/-\/archive\//,
      /^\/.+\/-\/releases\/[^/]+\/downloads\//,
      /^\/.+\/-\/jobs\/\d+\/artifacts\//,
      /^\/.+\/uploads\/[0-9a-f]{32}\//,
      /^\/api\/v4\/projects\/[^/]+\/(repository\/(files\/[^/]+\/raw|archive)|packages\/)/,
    ],
  ],
  [
    'bitbucket.org',
    [/^\/[^/]+\/[^/]+\/raw\//, /^\/[^/]+\/[^/]+\/downloads(\/|$)/, /^\/[^/]+\/[^/]+\/get\//],
  ],
]);

/** Path plus query, so `?raw=true` counts / 路徑加查詢字串 */
function pathOf(url: URL): string {
  return `${url.pathname}${url.search}`;
}

/**
 * Whether a URL downloads a file from a public code host rather than linking
 * to a repository page.
 */
export function isCodeHostDownload(url: URL): boolean {
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  if (USER_CONTENT_HOSTS.has(host)) return true;
  const patterns = DOWNLOAD_PATHS.get(host);
  if (!patterns) return false;
  const path = pathOf(url);
  return patterns.some((re) => re.test(path));
}
