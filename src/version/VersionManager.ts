export interface BuildInfo {
  packageVersion: string;
  buildVersion: string;
  gitCommit: string | null;
  releaseChannel: 'stable' | 'beta';
}

export interface GitHubUpdateInfo {
  updateAvailable: boolean;
  currentVersion: string;
  latestVersion?: string;
  latestTag?: string;
  checkedAt?: string;
  releaseUrl?: string;
  error?: string;
}

export function compareSemver(a: string, b: string): number {
  const parse = (v: string) => v.replace(/^v/, '').split('.').map(n => parseInt(n, 10) || 0);
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < 3; i++) {
    const na = pa[i] ?? 0;
    const nb = pb[i] ?? 0;
    if (na > nb) return 1;
    if (na < nb) return -1;
  }
  return 0;
}

export class VersionManager {
  readonly info: Readonly<BuildInfo>;
  private lastUpdateCheck?: GitHubUpdateInfo;

  constructor(info: BuildInfo) {
    if (!/^\d+\.\d+\.\d+(?:-beta\.\d+)?$/.test(info.packageVersion) || !info.buildVersion ||
      !['stable', 'beta'].includes(info.releaseChannel)) throw new Error('Invalid version metadata');
    if (info.packageVersion.includes('-beta.') && info.releaseChannel !== 'beta') throw new Error('Beta version requires beta channel');
    this.info = Object.freeze({ ...info });
  }

  snapshot() {
    return {
      ...this.info,
      updateStatus: 'NOT_CONFIGURED' as const,
      gitHubUpdate: this.lastUpdateCheck ?? {
        updateAvailable: false,
        currentVersion: this.info.packageVersion,
      },
    };
  }

  async checkForGitHubUpdate(fetchImpl: typeof fetch = globalThis.fetch): Promise<GitHubUpdateInfo> {
    try {
      const response = await fetchImpl('https://api.github.com/repos/Chrisalvir1/homekit-4k/tags', {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'camera.ui-homekit-4k',
        },
        signal: AbortSignal.timeout(5_000),
      });
      if (!response.ok) {
        throw new Error(`GitHub API returned HTTP ${response.status}`);
      }
      const tags = (await response.json()) as Array<{ name: string }>;
      const validTags = tags
        .map(t => ({ raw: t.name, clean: t.name.replace(/^v/, '') }))
        .filter(t => /^\d+\.\d+\.\d+$/.test(t.clean));
      if (!validTags.length) {
        throw new Error('No valid semver tags found in repository');
      }
      validTags.sort((a, b) => compareSemver(b.clean, a.clean));
      const latest = validTags[0]!;
      const isNewer = compareSemver(latest.clean, this.info.packageVersion) > 0;
      const result: GitHubUpdateInfo = {
        updateAvailable: isNewer,
        currentVersion: this.info.packageVersion,
        latestVersion: latest.clean,
        latestTag: latest.raw,
        checkedAt: new Date().toISOString(),
        releaseUrl: `https://github.com/Chrisalvir1/homekit-4k/releases/tag/${latest.raw}`,
      };
      this.lastUpdateCheck = result;
      return result;
    } catch (error) {
      const err = error instanceof Error ? error.message : String(error);
      const result: GitHubUpdateInfo = {
        updateAvailable: false,
        currentVersion: this.info.packageVersion,
        checkedAt: new Date().toISOString(),
        error: err,
      };
      this.lastUpdateCheck = result;
      return result;
    }
  }

  async applyUpdateFromGitHub(): Promise<{ success: boolean; message: string; targetVersion?: string }> {
    const status = await this.checkForGitHubUpdate();
    if (!status.latestVersion) {
      throw new Error(`No se pudo verificar la versión en GitHub: ${status.error ?? 'Error desconocido'}`);
    }
    const targetTag = status.latestTag ?? `v${status.latestVersion}`;
    const repoPath = '/Users/chrisalvir/Desktop/GITHUB PROJECT/HOMEKIT 4K PLUGIN CUI';
    const deployPath = '/Users/chrisalvir/Library/Application Support/camera.ui/camera.ui/plugins/@chrisalvir/camera-ui-homekit-4k';
    const { execSync } = await import('node:child_process');
    try {
      execSync('git fetch --tags origin && git pull origin main', { cwd: repoPath, stdio: 'pipe' });
      execSync('npm run build', { cwd: repoPath, stdio: 'pipe' });
      execSync(`rsync -av dist/ "${deployPath}/dist/" && cp package.json "${deployPath}/package.json"`, { cwd: repoPath, stdio: 'pipe' });
      setTimeout(() => { process.exit(0); }, 1500);
      return {
        success: true,
        targetVersion: status.latestVersion,
        message: `Plugin actualizado exitosamente a ${targetTag}. Reiniciando worker...`,
      };
    } catch (err) {
      throw new Error(`Fallo en la actualización: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}
