import type { CameraUiBuildOptions } from '@camera.ui/cli';
const config: CameraUiBuildOptions = { input: ['dist/index.js'], mode: 'production',
  external: ['@homebridge/hap-nodejs'],
  additionalFiles: [
    { source: 'docs', target: 'docs' },
    // Kept inside the bundle so Camera.UI can install without fetching npm
    // dependencies before it extracts bundle.zip.
    { source: '.bundle-assets/hap-nodejs', target: 'node_modules/@homebridge/hap-nodejs' },
  ] };
export default config;
