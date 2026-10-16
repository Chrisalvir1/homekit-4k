import type { CameraUiBuildOptions } from '@camera.ui/cli';
const config: CameraUiBuildOptions = { input: ['dist/index.js'], mode: 'production',
  external: ['@homebridge/hap-nodejs'],
  additionalFiles: [{ source: 'docs', target: 'docs' }] };
export default config;
