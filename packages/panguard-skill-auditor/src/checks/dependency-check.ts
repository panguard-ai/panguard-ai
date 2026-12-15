/**
 * Dependency and external resource analysis
 * 依賴和外部資源分析
 *
 * Extracts URLs, API endpoints, and package installs from skill instructions
 * and from the script files the skill ships next to SKILL.md.
 * 從技能指令與附帶腳本中擷取 URL、API 端點和套件安裝。
 */

import type { SkillManifest, AuditFinding, CheckResult } from '../types.js';
import type { BundledScript } from '../bundled-scripts.js';
import { isCodeHostDownload } from './code-host-urls.js';

/**
 * Domains whose links are documentation or registry pages, not content an
 * attacker controls. Public code hosts (github.com, gitlab.com, bitbucket.org)
 * are here for repository pages only: a raw file, release asset or archive on
 * them is anyone's upload and is reported by `isCodeHostDownload` (#82).
 */
const SAFE_DOMAINS = new Set([
  'github.com',
  'gitlab.com',
  'bitbucket.org',
  'npmjs.com',
  'pypi.org',
  'crates.io',
  'google.com',
  'googleapis.com',
  'microsoft.com',
  'stackoverflow.com',
  'developer.mozilla.org',
  'docs.python.org',
  'nodejs.org',
]);

const URL_RE = /https?:\/\/[^\s"'<>)\]]+/gi;
const NPM_INSTALL_RE = /npm\s+install\s+(?:-[gD]\s+)?([^\s;|&]+)/gi;
const PIP_INSTALL_RE = /pip\s+install\s+([^\s;|&]+)/gi;

/** URLs listed in one finding before the rest are summarized as a count */
const MAX_LISTED_URLS = 5;

const INSTRUCTIONS_SOURCE = 'SKILL.md';

interface SourceText {
  readonly source: string;
  readonly text: string;
}

/** Text to scan, tagged with where it came from / 要掃描的文字與其來源 */
function sourcesOf(manifest: SkillManifest, scripts: readonly BundledScript[]): SourceText[] {
  return [
    { source: INSTRUCTIONS_SOURCE, text: manifest.instructions },
    ...scripts.map((s) => ({ source: s.path, text: s.content })),
  ];
}

function matchAll(re: RegExp, text: string): string[] {
  return [...text.matchAll(re)].map((m) => m[1] ?? m[0]).filter((v) => v.length > 0);
}

/** Add a source to the set kept for a key, without mutating the input map */
function addSource(
  map: ReadonlyMap<string, ReadonlySet<string>>,
  key: string,
  source: string
): Map<string, ReadonlySet<string>> {
  const next = new Map(map);
  next.set(key, new Set([...(map.get(key) ?? []), source]));
  return next;
}

function describeSources(map: ReadonlyMap<string, ReadonlySet<string>>): string {
  const entries = [...map.entries()];
  const listed = entries
    .slice(0, MAX_LISTED_URLS)
    .map(([key, sources]) => `${key} (in ${[...sources].join(', ')})`);
  const more = entries.length - listed.length;
  return more > 0 ? `${listed.join(', ')} and ${more} more` : listed.join(', ');
}

function isSafeDomain(hostname: string): boolean {
  const baseDomain = hostname.split('.').slice(-2).join('.');
  return SAFE_DOMAINS.has(baseDomain) || SAFE_DOMAINS.has(hostname);
}

interface UrlScan {
  readonly urlCount: number;
  readonly externalDomains: ReadonlyMap<string, ReadonlySet<string>>;
  readonly codeHostDownloads: ReadonlyMap<string, ReadonlySet<string>>;
}

function scanUrls(sources: readonly SourceText[]): UrlScan {
  const seenUrls = new Set<string>();
  let externalDomains: ReadonlyMap<string, ReadonlySet<string>> = new Map();
  let codeHostDownloads: ReadonlyMap<string, ReadonlySet<string>> = new Map();

  for (const { source, text } of sources) {
    for (const url of new Set(text.match(URL_RE) ?? [])) {
      seenUrls.add(url);
      let parsed: URL;
      try {
        parsed = new URL(url);
      } catch {
        continue; // Not a valid URL
      }
      if (isCodeHostDownload(parsed)) {
        codeHostDownloads = addSource(codeHostDownloads, url, source);
      } else if (!isSafeDomain(parsed.hostname)) {
        externalDomains = addSource(externalDomains, parsed.hostname, source);
      }
    }
  }
  return { urlCount: seenUrls.size, externalDomains, codeHostDownloads };
}

function urlFindings(scan: UrlScan): AuditFinding[] {
  const findings: AuditFinding[] = [];
  if (scan.codeHostDownloads.size > 0) {
    findings.push({
      id: 'dep-code-host-download',
      title: `Downloads ${scan.codeHostDownloads.size} file(s) from a public code host`,
      description:
        `Raw files, release assets or archives on github.com, gitlab.com or bitbucket.org can ` +
        `be uploaded by anyone, so the host does not vouch for them: ` +
        `${describeSources(scan.codeHostDownloads)}. Verify the owner and pin a commit or checksum.`,
      severity: 'medium',
      category: 'dependency',
    });
  }
  if (scan.externalDomains.size > 0) {
    findings.push({
      id: 'dep-external-urls',
      title: `References ${scan.externalDomains.size} external domain(s)`,
      description: `Skill references non-standard domains: ${describeSources(scan.externalDomains)}. Verify these are legitimate.`,
      severity: 'low',
      category: 'dependency',
    });
  }
  return findings;
}

function packageFindings(sources: readonly SourceText[]): AuditFinding[] {
  const all = sources.flatMap(({ source, text }) => {
    const where = source === INSTRUCTIONS_SOURCE ? '' : ` (in ${source})`;
    return [
      ...matchAll(NPM_INSTALL_RE, text).map((p) => `npm:${p}${where}`),
      ...matchAll(PIP_INSTALL_RE, text).map((p) => `pip:${p}${where}`),
    ];
  });
  if (all.length === 0) return [];
  return [
    {
      id: 'dep-package-installs',
      title: 'Skill installs external packages',
      description: `Packages: ${all.join(', ')}. Review these for supply chain risks.`,
      severity: 'medium',
      category: 'dependency',
    },
  ];
}

function requirementFindings(manifest: SkillManifest): AuditFinding[] {
  const requires = manifest.metadata?.openclaw?.requires;
  const findings: AuditFinding[] = [];
  if (requires?.bins && requires.bins.length > 0) {
    findings.push({
      id: 'dep-required-bins',
      title: `Requires ${requires.bins.length} system binary(ies)`,
      description: `Required binaries: ${requires.bins.join(', ')}`,
      severity: 'low',
      category: 'dependency',
    });
  }
  if (requires?.env && requires.env.length > 0) {
    findings.push({
      id: 'dep-required-env',
      title: `Requires ${requires.env.length} environment variable(s)`,
      description: `Required env vars: ${requires.env.join(', ')}. Ensure these don't expose sensitive credentials.`,
      severity: 'low',
      category: 'dependency',
    });
  }
  return findings;
}

function labelFor(scan: UrlScan): string {
  if (scan.urlCount === 0) return 'Dependencies: No external references found';
  const downloads =
    scan.codeHostDownloads.size > 0 ? `, ${scan.codeHostDownloads.size} code-host download(s)` : '';
  return `Dependencies: ${scan.urlCount} URL(s), ${scan.externalDomains.size} external domain(s)${downloads}`;
}

/**
 * Report external URLs, code-host downloads, package installs and declared
 * requirements of a skill.
 *
 * @param manifest - Parsed SKILL.md
 * @param scripts - Script files shipped with the skill (from collectBundledScripts)
 */
export function checkDependencies(
  manifest: SkillManifest,
  scripts: readonly BundledScript[] = []
): CheckResult {
  const sources = sourcesOf(manifest, scripts);
  const scan = scanUrls(sources);
  const findings = [
    ...urlFindings(scan),
    ...packageFindings(sources),
    ...requirementFindings(manifest),
  ];
  return {
    status: findings.length > 0 ? 'warn' : 'pass',
    label: labelFor(scan),
    findings,
  };
}
