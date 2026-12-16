import type { SensorLike } from '@camera.ui/sdk';
import type { Accessory, Service } from '@homebridge/hap-nodejs';
import type { HapRuntimeModule } from './HapAdapter.ts';
import type { StoredPtzPreset } from '../accessories/AccessoryConfigStore.ts';

interface SwitchSpec {
  subtype: string;
  name: string;
  run: () => Promise<void>;
}

/** Exposes real, momentary Apple Home Switch services for verified PTZ steps and presets. */
export class AppleHomePtzSwitches {
  private readonly services = new Map<string, { service: Service; name: string; run: () => Promise<void> }>();
  private key = '';
  private closed = false;

  get publishedCount(): number {
    return [...this.services.values()].filter(entry => !!entry.service.iid && this.accessory.services.includes(entry.service)).length;
  }

  constructor(
    private readonly accessory: Accessory,
    private readonly hap: HapRuntimeModule,
  ) {}

  sync(options: {
    sensor?: SensorLike;
    ptzEnabled: boolean;
    presets: Array<StoredPtzPreset | null>;
    onStep: (pan: number, tilt: number) => Promise<void>;
    onPreset: (slot: number) => Promise<void>;
  }): void {
    if (this.closed) return;
    const { sensor, ptzEnabled, presets, onStep, onPreset } = options;
    const specs: SwitchSpec[] = [];
    if (sensor && ptzEnabled && sensor.connected !== false) {
      const caps = sensor.capabilities;
      const canStep = caps.includes('relativeMove') || caps.includes('velocityControl');
      if (canStep && caps.includes('pan')) {
        specs.push({ subtype: 'ptz-step-left', name: 'PTZ Izquierda', run: () => onStep(-0.25, 0) });
        specs.push({ subtype: 'ptz-step-right', name: 'PTZ Derecha', run: () => onStep(0.25, 0) });
      }
      if (canStep && caps.includes('tilt')) {
        specs.push({ subtype: 'ptz-step-up', name: 'PTZ Arriba', run: () => onStep(0, 0.25) });
        specs.push({ subtype: 'ptz-step-down', name: 'PTZ Abajo', run: () => onStep(0, -0.25) });
      }
      if (caps.includes('absolutePosition')) {
        presets.forEach((preset, slot) => {
          if (preset) specs.push({ subtype: `ptz-preset-${slot}`, name: `PTZ: ${preset.name}`, run: () => onPreset(slot) });
        });
      }
    }

    const nextKey = JSON.stringify(specs.map(s => [s.subtype, s.name]));
    if (nextKey === this.key) return;
    this.key = nextKey;

    const wanted = new Set(specs.map(s => s.subtype));
    for (const [subtype, entry] of this.services) {
      if (!wanted.has(subtype)) {
        this.accessory.removeService(entry.service);
        this.services.delete(subtype);
      }
    }

    const { Service, Characteristic, HapStatusError, HAPStatus } = this.hap;
    for (const spec of specs) {
      const existing = this.services.get(spec.subtype);
      if (existing) {
        existing.run = spec.run;
        if (existing.name !== spec.name) {
          existing.name = spec.name;
          existing.service.setCharacteristic(Characteristic.Name, spec.name);
        }
        continue;
      }
      const service = this.accessory.services.find(s => s.subtype === spec.subtype)
        ?? this.accessory.addService(Service.Switch, spec.name, spec.subtype);
      service.setCharacteristic(Characteristic.Name, spec.name);
      const on = service.getCharacteristic(Characteristic.On);
      on.updateValue(false);
      on.onGet(() => false);
      on.onSet(async value => {
        if (!value) return;
        const entry = this.services.get(spec.subtype);
        if (!entry || this.closed) throw new HapStatusError(HAPStatus.SERVICE_COMMUNICATION_FAILURE);
        try {
          await entry.run();
        } catch {
          throw new HapStatusError(HAPStatus.SERVICE_COMMUNICATION_FAILURE);
        } finally {
          setImmediate(() => { if (!this.closed) on.updateValue(false); });
        }
      });
      this.services.set(spec.subtype, { service, name: spec.name, run: spec.run });
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const entry of this.services.values()) {
      this.accessory.removeService(entry.service);
    }
    this.services.clear();
  }
}
