import { readFile, mkdir, writeFile, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
let gitCommit = process.env.GIT_COMMIT || null;
if (!gitCommit) { try { gitCommit = execFileSync('git', ['rev-parse', 'HEAD'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { /* Workspace may have no Git. */ } }
if (gitCommit && !/^[a-f0-9]{40,64}$/i.test(gitCommit)) throw new Error('Invalid GIT_COMMIT');
const releaseChannel = process.env.RELEASE_CHANNEL || pkg.homekit4k.releaseChannel;
if (!['stable', 'beta'].includes(releaseChannel)) throw new Error('Invalid release channel');
const buildInfo = { packageVersion: pkg.version, buildVersion: process.env.BUILD_VERSION || pkg.version, gitCommit, releaseChannel };
const fixtureManifestBytes = await readFile(new URL('../docs/fixtures-manifest.json', import.meta.url));
const fixtureManifestSha256 = createHash('sha256').update(fixtureManifestBytes).digest('hex');
const fixtureManifestGitBlobId = createHash('sha1').update(Buffer.from(`blob ${fixtureManifestBytes.byteLength}\0`)).update(fixtureManifestBytes).digest('hex');
const fixtureManifestBase64 = fixtureManifestBytes.toString('base64').match(/.{1,100}/gu) ?? [];
await mkdir(new URL('../src/generated/', import.meta.url), { recursive: true });
await writeFile(new URL('../src/generated/build-info.ts', import.meta.url), `// Generated from package metadata; do not edit.\nexport const buildInfo = ${JSON.stringify(buildInfo, null, 2)} as const;\nexport const fixtureBuildInfo = ${JSON.stringify({ fixtureManifestSha256, fixtureManifestGitBlobId }, null, 2)} as const;\nexport const fixtureManifestBase64: string = [\n${fixtureManifestBase64.map(part => `  ${JSON.stringify(part)}`).join(',\n')}\n].join('');\n`);
await rm(new URL('../dist/', import.meta.url), { recursive: true, force: true });
execFileSync(process.execPath, ['node_modules/typescript/bin/tsc'], { stdio: 'inherit' });
console.log('Built HOMEKIT 4K', JSON.stringify(buildInfo));
