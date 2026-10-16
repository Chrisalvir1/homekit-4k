import type { DeviceStorage, JsonSchema } from '@camera.ui/sdk';
import type { AdminController } from '../admin/AdminController.ts';
import type { Diagnostics } from '../diagnostics/Diagnostics.ts';
import { featureFlags } from '../config/FeatureFlagStore.ts';
import type { FeatureFlagStore } from '../config/FeatureFlagStore.ts';
import type { DiagnosticMode } from '../types/diagnostics.ts';
import { SecretRedactor } from '../diagnostics/SecretRedactor.ts';
import { ConfigurationError } from '../errors/errors.ts';
export function adminSchema(admin: AdminController, diagnostics: Diagnostics, flags: FeatureFlagStore,
  storage: DeviceStorage): JsonSchema[] {
  const redactor = new SecretRedactor();
  const scope = (): string | undefined => {
    const value: unknown = storage.values.diagnosticCameraId;
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
  };
  const sections = ['overview', 'cameras', 'sessions', 'diagnostics', 'versions', 'featureFlags'] as const;
  const fields: JsonSchema[] = sections.map(section => ({ type: 'string', key: `admin.${section}`,
    title: section.toUpperCase(), group: 'HOMEKIT 4K ADMIN', description: 'Metadata only; refresh the form to update.',
    format: 'textarea', readonly: true, store: false,
    onGet: async () => JSON.stringify(redactor.redact((await admin.snapshot())[section]), null, 2) }));
  fields.push(
    { type: 'string', key: 'diagnosticCameraId', title: 'Diagnostic camera ID', group: 'DIAGNOSTIC MODE',
      description: 'Prefer a camera ID from CAMERAS. Empty means global.', store: true, defaultValue: '' },
    { type: 'number', key: 'diagnosticMinutes', title: 'Expiration (minutes)', group: 'DIAGNOSTIC MODE',
      description: 'Allowed: 15, 30 or 60.', defaultValue: 15, store: true, minimum: 15, maximum: 60 },
    { type: 'string', key: 'diagnosticMode', title: 'Diagnostic mode', group: 'DIAGNOSTIC MODE',
      description: 'Temporary mode for selected scope. Returns to previous level on expiration.', store: false,
      enum: ['OFF', 'NORMAL', 'VERBOSE', 'TRACE'], onGet: async () => diagnostics.modes.get(scope()),
      onSet: async (value: unknown) => {
        const cameraId = scope();
        if (cameraId && !(await admin.snapshot()).cameras.some(c => c.id === cameraId)) throw new Error('Unknown camera ID');
        const minutes: unknown = storage.values.diagnosticMinutes ?? 15;
        if (![15, 30, 60].includes(Number(minutes))) throw new Error('Expiration must be 15, 30 or 60');
        if (typeof value !== 'string' || !['OFF', 'NORMAL', 'VERBOSE', 'TRACE'].includes(value)) throw new Error('Invalid diagnostic mode');
        diagnostics.modes.set(value as DiagnosticMode, cameraId, Number(minutes) as 15 | 30 | 60);
        await diagnostics.persistModes();
      } },
    { type: 'button', key: 'exportDiagnosticBundle', title: 'Export HomeKit 4K Diagnostic Bundle', group: 'DIAGNOSTICS',
      description: 'Creates a redacted ZIP using the host download service. Refresh download field afterwards.',
      onSet: async () => { await admin.exportBundle(); } },
    { type: 'string', key: 'diagnosticDownload', title: 'Diagnostic download URL', group: 'DIAGNOSTICS',
      description: 'Temporary bearer URL from Camera.UI (10 minutes). Keep private.', readonly: true, store: false,
      onGet: async () => admin.getDownloadUrl() },
  );
  for (const flag of featureFlags) fields.push({ type: 'boolean', key: `feature.${flag}`, title: flag,
    group: 'FEATURE FLAGS', description: 'Experimental; keep OFF. Uses selected camera scope. No audiovisual implementation.', store: false,
    onGet: async () => flags.enabled(flag, scope()), onSet: async (value: unknown) => {
      if (typeof value !== 'boolean') throw new Error('Boolean required');
      const cameraId = scope();
      if (cameraId && !(await admin.snapshot()).cameras.some(c => c.id === cameraId)) throw new Error('Unknown camera ID');
      await flags.set(flag, value, cameraId);
    } });
  for (const field of fields) {
    if (!('onSet' in field) || !field.onSet) continue;
    const original = field.onSet as (...args: unknown[]) => unknown;
    field.onSet = async (...args: unknown[]) => {
      try { await original(...args); }
      catch (cause) {
        const error = new ConfigurationError('Plugin configuration action failed', {
          code: 'ADMIN_ACTION_FAILED', component: 'admin', stage: field.key, cause });
        diagnostics.error(error); throw error;
      }
    };
  }
  return fields;
}
