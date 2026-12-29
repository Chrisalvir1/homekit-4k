import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import {
  Accessory, Characteristic, DataStreamConnectionEvent, HAPConnection, HDSStatus,
  RecordingManagement, Service, uuid,
} from '@homebridge/hap-nodejs';
import type { CameraRecordingDelegate } from '@homebridge/hap-nodejs';

type Message = { streamId: number; endOfStream?: boolean; reason?: number };
type Route = { eventHandler: Record<string, (message: Message) => void> };
type Transport = { attemptId: number; origin: string; initSent: boolean; mediaFragmentsSent: number; eosSent: boolean };

class RecordingConnection extends EventEmitter {
  remoteAddress = '127.0.0.1';
  route?: Route;
  messages: Array<{ topic: string; message: Message }> = [];
  addProtocolHandler(_protocol: string, route: Route): boolean { this.route = route; return true; }
  removeProtocolHandler(): void { this.route = undefined; }
  sendResponse(_protocol: string, _topic: string, _id: number, status: HDSStatus): void { assert.equal(status, HDSStatus.SUCCESS); }
  sendEvent(_protocol: string, topic: string, message: Message): boolean { this.messages.push({ topic, message }); return true; }
  isConsideredClosed(): boolean { return false; }
}

test('HAP waits for recording EOS and accepts an ACK after 12 seconds', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const ended: Transport[] = [];
  const acknowledged: number[] = [];
  const delegate: CameraRecordingDelegate & { recordingTransportClosed(details: Transport): void } = {
    updateRecordingActive() {},
    updateRecordingConfiguration() {},
    closeRecordingStream() {},
    acknowledgeStream(streamId) { acknowledged.push(streamId); },
    recordingTransportClosed(details) { ended.push(details); },
    async *handleRecordingStreamRequest() {
      yield { data: Buffer.from('init'), isLast: false };
      yield { data: Buffer.from('media'), isLast: true };
    },
  };
  const manager = new RecordingManagement(undefined, delegate, new Set());
  const connection = new RecordingConnection();
  const testOpen = (manager as unknown as {
    handleDataSendOpen(connection: RecordingConnection, id: number, message: Record<string, unknown>): void;
  }).handleDataSendOpen.bind(manager);
  const open = (streamId: number) => testOpen(connection, streamId, { streamId, type: 'ipcamera.recording', target: 'controller' });
  const flush = () => new Promise<void>(resolve => setImmediate(resolve));
  try {
    manager.recordingManagementService.updateCharacteristic(Characteristic.Active, true);
    open(1);
    connection.route!.eventHandler.ack!({ streamId: 1, endOfStream: true });
    await flush();
    assert.equal(connection.messages.at(-1)?.message.endOfStream, true);
    connection.route!.eventHandler.ack!({ streamId: 1, endOfStream: false });
    context.mock.timers.tick(13_000);
    assert.equal(ended.length, 0);
    connection.route!.eventHandler.ack!({ streamId: 1, endOfStream: true });
    assert.deepEqual(acknowledged, [1]);
    assert.deepEqual(ended.map(({ origin, initSent, mediaFragmentsSent, eosSent }) =>
      ({ origin, initSent, mediaFragmentsSent, eosSent })), [
      { origin: 'hub-ack', initSent: true, mediaFragmentsSent: 1, eosSent: true },
    ]);

    open(1);
    await flush();
    context.mock.timers.tick(29_999);
    assert.equal(ended.length, 1);
    context.mock.timers.tick(1);
    assert.equal(ended[1]?.origin, 'ack-timeout');
    assert.notEqual(ended[1]?.attemptId, ended[0]?.attemptId);
  } finally {
    connection.emit(DataStreamConnectionEvent.CLOSED);
    manager.destroy();
  }
});

test('motion transport records subscribed connections and socket submissions without changing the motion event', async () => {
  const accessory = new Accessory('Motion test', uuid.generate('hk4k-motion-diagnostics-test'));
  const service = accessory.addService(Service.MotionSensor);
  const motion = service.getCharacteristic(Characteristic.MotionDetected);
  type MotionEvent = { state: string; aid: number; iid: number; connectionId: number; active?: boolean };
  const diagnostics: MotionEvent[] = [];
  const events: string[] = [];
  const connection = Object.assign(Object.create(HAPConnection.prototype), {
    registeredEvents: new Set<string>(),
    queuedEvents: [],
    encrypt: (data: Buffer) => data,
    tcpSocket: { write: (data: Buffer) => { events.push(data.toString()); return true; } },
  }) as HAPConnection;
  Object.assign(accessory, { aid: 1, hk4kMotionEventDiagnostic: (event: MotionEvent) => diagnostics.push(event),
    _server: { sendEventNotifications: (aid: number, iid: number, value: number, _origin: unknown, immediate: boolean) => {
      assert.equal(immediate, true);
      connection.sendEvent(aid, iid, value, immediate);
    } } });
  Object.assign(motion, { iid: 77 });
  const testAccessory = accessory as unknown as {
    findServedCharacteristic: () => typeof motion;
    handleCharacteristicWrite: (connection: HAPConnection, data: { aid: number; iid: number; ev: boolean }) => Promise<unknown>;
  };
  testAccessory.findServedCharacteristic = () => motion;

  await testAccessory.handleCharacteristicWrite(connection, { aid: 1, iid: 77, ev: true });
  service.updateCharacteristic(Characteristic.MotionDetected, true);
  service.updateCharacteristic(Characteristic.MotionDetected, true);
  service.updateCharacteristic(Characteristic.MotionDetected, false);
  await testAccessory.handleCharacteristicWrite(connection, { aid: 1, iid: 77, ev: false });
  service.updateCharacteristic(Characteristic.MotionDetected, true);

  assert.equal(events.length, 2);
  for (const [index, value] of [1, 0].entries()) {
    assert.match(events[index]!, /^EVENT\/1.0 200 OK/u);
    assert.deepEqual(JSON.parse(events[index]!.split('\r\n\r\n')[1]!).characteristics, [{ aid: 1, iid: 77, value }]);
  }
  assert.equal(new Set(diagnostics.map(event => event.connectionId)).size, 1);
  assert.deepEqual(diagnostics.map(event => [event.state, event.active]), [
    ['subscribed', undefined], ['socket-write', true], ['socket-write', false], ['unsubscribed', undefined],
  ]);
});
