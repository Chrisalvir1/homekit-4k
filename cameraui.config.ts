import type { CameraUiBuildOptions } from '@camera.ui/cli';
const config: CameraUiBuildOptions = { input: ['dist/index.js'], mode: 'production',
  additionalFiles: [{ source: 'docs', target: 'docs' }] };
export default config;
