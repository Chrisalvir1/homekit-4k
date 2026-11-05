import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const manifest = JSON.parse(await readFile(new URL('../bundle/package.json', import.meta.url), 'utf8'));
const packageName = manifest.name;
const version = manifest.version;
const metadataUrl = `https://registry.npmjs.org/${encodeURIComponent(packageName)}`;
const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
const attempts = 30;

for (let attempt = 1; attempt <= attempts; attempt += 1) {
  try {
    const metadataResponse = await fetch(metadataUrl, { signal: AbortSignal.timeout(20_000) });
    if (!metadataResponse.ok) throw new Error(`npm metadata returned HTTP ${metadataResponse.status}`);
    const metadata = await metadataResponse.json();
    const published = metadata.versions?.[version];
    if (!published) throw new Error(`version ${version} is not visible in npm metadata yet`);
    if (metadata['dist-tags']?.latest !== version) {
      throw new Error(`npm latest points to ${metadata['dist-tags']?.latest ?? 'no version'}, expected ${version}`);
    }

    const tarballUrl = published.dist?.tarball;
    const expectedIntegrity = published.dist?.integrity;
    if (!tarballUrl || !expectedIntegrity) throw new Error('npm metadata is missing tarball URL or integrity');
    const tarballResponse = await fetch(tarballUrl, { signal: AbortSignal.timeout(60_000) });
    if (!tarballResponse.ok) throw new Error(`npm tarball returned HTTP ${tarballResponse.status}`);
    const tarball = Buffer.from(await tarballResponse.arrayBuffer());
    const actualIntegrity = `sha512-${createHash('sha512').update(tarball).digest('base64')}`;
    if (actualIntegrity !== expectedIntegrity) throw new Error('downloaded tarball integrity does not match npm metadata');

    console.log(`Verified ${packageName}@${version}: latest tag, tarball HTTP ${tarballResponse.status}, sha512 integrity OK (${tarball.length} bytes).`);
    process.exit(0);
  } catch (error) {
    if (attempt === attempts) {
      console.error(`npm did not serve a verified tarball for ${packageName}@${version} after ${attempts} attempts.`);
      throw error;
    }
    console.log(`npm propagation check ${attempt}/${attempts} not ready: ${error.message}`);
    await wait(10_000);
  }
}
