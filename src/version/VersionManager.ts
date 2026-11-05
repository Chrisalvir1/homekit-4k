export interface BuildInfo {
  packageVersion: string;
  buildVersion: string;
  gitCommit: string | null;
  releaseChannel: 'stable' | 'beta';
}

/** Exposes immutable build metadata. Camera.UI owns plugin update discovery and installation. */
export class VersionManager {
  readonly info: Readonly<BuildInfo>;

  constructor(info: BuildInfo) {
    if (!/^\d+\.\d+\.\d+(?:-beta\.\d+)?$/.test(info.packageVersion) || !info.buildVersion ||
      !['stable', 'beta'].includes(info.releaseChannel)) throw new Error('Invalid version metadata');
    if (info.packageVersion.includes('-beta.') && info.releaseChannel !== 'beta') throw new Error('Beta version requires beta channel');
    this.info = Object.freeze({ ...info });
  }

  snapshot(): Readonly<BuildInfo> {
    return this.info;
  }
}
