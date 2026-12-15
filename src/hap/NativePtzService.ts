import type { CameraDevice, SensorLike } from '@camera.ui/sdk';
import type { Accessory, Characteristic, Service } from '@homebridge/hap-nodejs';
import type { HapRuntimeModule } from './HapAdapter.ts';

export const cameraControl = '00000111-0000-1000-8000-0026BB765291';
const axes = ['tilt', 'pan', 'zoom'] as const;
type Axis = typeof axes[number];
type Position = Record<Axis, number>;
type Calibration = Partial<Record<Axis, [number, number]>> & { sensorId: string; feedback: true; optical?: boolean };
type Log = (stage: string, details: Record<string, unknown>) => void;

export function selectPtz(camera: CameraDevice | undefined, sensors: SensorLike[]) {
  const assignment = camera?.assignments?.ptz;
  const matches = sensors.filter(s => s.type === 'ptz' && (!assignment ||
    (s.pluginId === assignment.id && (!assignment.sensorId || assignment.sensorId === s.id))));
  return matches.length === 1 ? matches[0] : undefined;
}

export function calibration(raw: string): Calibration {
  const c = JSON.parse(raw) as Calibration;
  if (!c || typeof c.sensorId !== 'string' || !c.sensorId || c.feedback !== true ||
    !axes.some(a => c[a] !== undefined)) throw Error('Specify sensorId, feedback and measured PTZ ranges');
  for (const a of axes) {
    const range = c[a];
    if (range === undefined) continue;
    if (!Array.isArray(range) || range.length !== 2 || range[0] === range[1] ||
      range.some(n => !Number.isFinite(n) || (a === 'zoom' ? c.optical !== true || n < 1 || !Number.isInteger(n * 10)
        : !Number.isInteger(n) || Math.abs(n) > 90))) throw Error('Invalid calibrated PTZ range');
  }
  return c;
}

function position(sensor: SensorLike) {
  const p = sensor.getValue('position') as Position | undefined;
  if (!p || axes.some(a => !Number.isFinite(p[a]) || p[a] < (a === 'zoom' ? 0 : -1) || p[a] > 1)) {
    throw Error('PTZ feedback unavailable');
  }
  return p;
}

export function supported(sensor: SensorLike, c: Calibration) {
  if (!sensor.connected || sensor.id !== c.sensorId || !sensor.capabilities.includes('absolutePosition')) return [];
  try {
    if (typeof sensor.getValue('moving') !== 'boolean') return [];
    position(sensor);
  } catch { return []; }
  return axes.filter(a => c[a] && sensor.capabilities.includes(a));
}

export class NativePtzService {
  readonly service: Service;
  readonly axisKey: string;
  private readonly bindings = new Map<Axis, { current: Characteristic; target: Characteristic }>();
  private readonly subscriptions: { dispose(): void }[] = [];
  private pending = new Map<Axis, number>();
  private flight?: Promise<void>;
  private closed = false;
  private moving = false;
  private sawMotion = false;
  private positionEvent = false;
  private uncertain = false;
  private generation = 0;
  get busy() { return !!this.flight; }

  constructor(private readonly accessory: Accessory, hap: HapRuntimeModule,
    readonly sensor: SensorLike, private readonly c: Calibration,
    private readonly selected: () => boolean, private readonly enabled: () => boolean,
    private readonly dispatch: (p: Position, claim: () => void) => Promise<void>, private readonly log: Log,
    private readonly timeout = 3500) {
    const available = supported(sensor, c);
    this.axisKey = available.join(',');
    if (!available.length) throw Error('No calibrated absolute PTZ axis');
    const C = hap.Characteristic;
    this.service = new hap.Service(undefined, cameraControl, 'hk4k-native-ptz');
    // Camera.UI owns the disabled state. Never route power writes into HKSV.
    const on = this.service.addCharacteristic(C.On);
    on.updateValue(enabled()).onGet(enabled).onSet(value => {
      if (value !== enabled()) throw new hap.HapStatusError(hap.HAPStatus.READ_ONLY_CHARACTERISTIC);
    });
    const definitions = { tilt: [C.CurrentVerticalTiltAngle, C.TargetVerticalTiltAngle],
      pan: [C.CurrentHorizontalTiltAngle, C.TargetHorizontalTiltAngle], zoom: [C.OpticalZoom, C.OpticalZoom] } as const;
    for (const a of available) {
      const [read, write] = definitions[a];
      const current = this.service.addCharacteristic(read);
      const target = a === 'zoom' ? current : this.service.addCharacteristic(write);
      this.bindings.set(a, { current, target });
      const range = c[a]!;
      for (const ch of new Set([current, target])) {
        ch.setProps({ minValue: Math.min(...range), maxValue: Math.max(...range) });
        ch.onGet(() => {
          const start = Date.now();
          try {
            const value = this.read(a);
            this.report('HAP_PTZ_READ', a, ch, start);
            return value;
          } catch {
            this.report('HAP_PTZ_READ', a, ch, start, 'unavailable');
            throw new hap.HapStatusError(hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE);
          }
        });
      }
      target.onSet(async value => {
        const start = Date.now();
        this.report('HAP_PTZ_WRITE', a, target, start, 'requested');
        try {
          if (this.closed || !enabled() || !selected() || typeof value !== 'number' || !Number.isFinite(value) ||
            value < Math.min(...range) || value > Math.max(...range)) throw Error('Unavailable');
          this.pending.set(a, value);
          this.flight ??= this.drain().finally(() => { this.flight = undefined; });
          await this.flight;
        } catch {
          this.report('PTZ_COMMAND_FAILED', a, target, start, 'rejected');
          throw new hap.HapStatusError(hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE);
        } finally {
          // HAP caches each SET after its promise settles, including superseded writes.
          setImmediate(() => this.refresh());
        }
      });
    }
    this.refresh();
    this.subscriptions.push(sensor.onPropertyChanged.subscribe(e => {
      if (this.moving) {
        if (e.property === 'moving' && e.value === true) this.sawMotion = true;
        if (e.property === 'position' && this.sawMotion) this.positionEvent = true;
      } else if (e.property === 'position' && this.sensor.getValue('moving') === false) {
        this.uncertain = false;
      }
      if (e.property === 'position' || e.property === 'moving') this.refresh();
    }));
    this.subscriptions.push(sensor.onConnectedChanged.subscribe(connected => {
      if (!connected) this.cancel();
      else this.refresh();
    }));
    accessory.addService(this.service);
    if (this.service.iid) this.report('HAP_PTZ_SERVICE_PUBLISHED');
    else {
      const timer = setTimeout(() => {
        if (!this.closed) this.report('HAP_PTZ_SERVICE_PUBLISHED', undefined, undefined, Date.now(), this.service.iid ? 'ok' : 'iid-pending');
      }, 1500);
      timer.unref();
      this.subscriptions.push({ dispose: () => clearTimeout(timer) });
    }
    this.report('APPLE_HOME_NATIVE_UI_UNVERIFIED', undefined, undefined, Date.now(), 'unverified');
  }

  private report(stage: string, axis?: Axis, ch?: Characteristic, start = Date.now(), result = 'ok') {
    this.log(stage, { uuid: ch?.UUID ?? cameraControl, iid: ch?.iid ?? this.service.iid, axis, result, latencyMs: Date.now() - start });
  }

  private read(a: Axis) {
    if (this.uncertain || this.moving || this.closed || !this.selected() || !supported(this.sensor, this.c).includes(a)) throw Error('Unavailable');
    return this.measured(a);
  }

  private measured(a: Axis) {
    const [lo, hi] = this.c[a]!;
    const n = position(this.sensor)[a];
    const scale = a === 'zoom' ? 10 : 1;
    return Math.round((lo + (hi - lo) * (a === 'zoom' ? n : (n + 1) / 2)) * scale) / scale;
  }

  refresh() {
    if (this.closed) return;
    this.service.getCharacteristic('On')?.updateValue(this.enabled());
    for (const [a, { current, target }] of this.bindings) {
      try {
        const value = this.read(a);
        current.updateValue(value);
        if (target !== current && !this.busy) target.updateValue(value);
      } catch { /* An unavailable provider must not synthesize zero. GET reports the error. */ }
    }
  }

  private async drain() {
    const generation = this.generation;
    const start = Date.now();
    const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
    const check = () => {
      if (generation !== this.generation || this.closed || !this.enabled() || !this.selected() ||
        !this.sensor.connected || Date.now() - start >= this.timeout) throw Error('PTZ interrupted');
    };
    try {
      while (this.pending.size) {
        await wait(150);
        check();
        const batch = this.pending;
        this.pending = new Map();
        const p = { ...position(this.sensor) };
        for (const [a, value] of batch) {
          this.read(a);
          const [lo, hi] = this.c[a]!;
          const ratio = (value - lo) / (hi - lo);
          p[a] = a === 'zoom' ? ratio : 2 * ratio - 1;
        }
        if (this.sensor.getValue('moving') !== false) throw Error('Motor busy or unknown');
        if ([...batch].every(([a, v]) => this.read(a) === v)) continue;
        this.sawMotion = false;
        this.positionEvent = false;

        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          await Promise.race([this.dispatch(p, () => {
            check();
            if (this.sensor.getValue('moving') !== false || !this.sensor.capabilities.includes('absolutePosition')) {
              throw Error('Motor state changed');
            }
            const latest = position(this.sensor);
            for (const axis of axes) {
              if (!batch.has(axis)) p[axis] = latest[axis];
              else if (!this.sensor.capabilities.includes(axis)) throw Error('Axis unavailable');
            }
            this.moving = true;
          }), new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(Error('PTZ timeout')), this.timeout - (Date.now() - start));
          })]);
        } finally { clearTimeout(timer); }
        for (const [a] of batch) this.report('PTZ_COMMAND_DISPATCHED', a, this.bindings.get(a)?.target, start);
        do {
          await wait(60);
          check();
        } while (!this.sawMotion || !this.positionEvent || this.sensor.getValue('moving') !== false ||
          [...batch].some(([a, v]) => !supported(this.sensor, this.c).includes(a) || this.measured(a) !== v));
        this.moving = false;
        for (const [a] of batch) this.report('PTZ_POSITION_CONFIRMED', a, this.bindings.get(a)?.current, start);
      }
    } catch (error) {
      this.cancel();
      throw error;
    }
  }

  cancel() {
    this.generation++;
    this.pending.clear();
    if (this.moving) this.uncertain = true;
    if (this.moving && this.sensor.capabilities.includes('velocityControl')) {
      void Promise.resolve().then(() => this.sensor.updateValue('velocity', { panSpeed: 0, tiltSpeed: 0, zoomSpeed: 0 }))
        .catch(() => this.report('PTZ_COMMAND_FAILED', undefined, undefined, Date.now(), 'stop-failed'));
    }
    this.moving = false;
  }

  close() {
    this.closed = true;
    this.cancel();
    for (const sub of this.subscriptions) sub.dispose();
    this.accessory.removeService(this.service);
  }
}
