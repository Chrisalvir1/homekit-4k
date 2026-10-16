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
    { type: 'string', key: 'diagnosticModeSelection', title: 'Diagnostic mode', group: 'DIAGNOSTIC MODE',
      description: 'Select a mode, then apply it. TRACE expires after the selected interval.', store: true,
      enum: ['OFF', 'NORMAL', 'VERBOSE', 'TRACE'], defaultValue: 'NORMAL' },
    { type: 'string', key: 'diagnosticMode', title: 'Active diagnostic mode', group: 'DIAGNOSTIC MODE',
      description: 'Current mode for the selected scope.', store: false, readonly: true,
      enum: ['OFF', 'NORMAL', 'VERBOSE', 'TRACE'], onGet: async () => diagnostics.modes.get(scope()) },
    { type: 'submit', key: 'applyDiagnosticMode', title: 'Apply diagnostic mode', group: 'DIAGNOSTIC MODE',
      description: 'Applies the selected mode and waits for persistent storage to finish.',
      onClick: async (config: Record<string, unknown>) => {
        const cameraId = typeof config.diagnosticCameraId === 'string' && config.diagnosticCameraId.trim()
          ? config.diagnosticCameraId.trim() : undefined;
        if (cameraId && !(await admin.snapshot()).cameras.some(c => c.id === cameraId)) throw new Error('Unknown camera ID');
        const minutes = Number(config.diagnosticMinutes ?? 15);
        const mode = config.diagnosticModeSelection;
        if (![15, 30, 60].includes(minutes)) throw new Error('Expiration must be 15, 30 or 60');
        if (typeof mode !== 'string' || !['OFF', 'NORMAL', 'VERBOSE', 'TRACE'].includes(mode)) throw new Error('Invalid diagnostic mode');
        diagnostics.modes.set(mode as DiagnosticMode, cameraId, minutes as 15 | 30 | 60);
        await diagnostics.persistModes();
        return { toast: { type: 'success', message: `Diagnostic mode ${mode} applied and saved.` } };
      } },
    { type: 'submit', key: 'disableExperimentalFlags', title: 'Persist all experimental flags OFF',
      group: 'FEATURE FLAGS', description: 'Writes OFF for every experimental flag at the selected scope.',
      onClick: async () => {
        const cameraId = scope();
        if (cameraId && !(await admin.snapshot()).cameras.some(c => c.id === cameraId)) throw new Error('Unknown camera ID');
        for (const flag of featureFlags) await flags.set(flag, false, cameraId);
        return { toast: { type: 'success', message: 'All experimental flags are OFF and saved.' } };
      } },
    { type: 'submit', key: 'exportDiagnosticBundle', title: 'Export HomeKit 4K Diagnostic Bundle', group: 'DIAGNOSTICS',
      description: 'Creates a redacted ZIP using the host download service.',
      onClick: async () => {
        await admin.exportBundle();
        return { toast: { type: 'success', message: 'Diagnostic bundle is ready. Refresh the download URL field.' } };
      } },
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
    const handlers = field as JsonSchema & { onClick?: (...args: unknown[]) => unknown; onSet?: (...args: unknown[]) => unknown };
    const callback: 'onClick' | 'onSet' | undefined = handlers.onClick ? 'onClick' : handlers.onSet ? 'onSet' : undefined;
    if (!callback || !handlers[callback]) continue;
    const original = handlers[callback];
    Object.assign(field, { [callback]: async (...args: unknown[]) => {
      try { return await original(...args); }
      catch (cause) {
        const error = new ConfigurationError('Plugin configuration action failed', {
          code: 'ADMIN_ACTION_FAILED', component: 'admin', stage: field.key, cause });
        diagnostics.error(error); throw error;
      }
    } });
  }
  return fields;
}
