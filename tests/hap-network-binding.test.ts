import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveHomeKitBindInterfaces } from '../src/accessories/HapNetworkBinding.ts';

test('HomeKit binds only to routable private IPv4 interfaces and follows interface names', () => {
  const result = resolveHomeKitBindInterfaces({
    lo0: [{ address: '127.0.0.1', netmask: '255.0.0.0', family: 'IPv4', mac: '00:00:00:00:00:00', internal: true, cidr: '127.0.0.1/8' }],
    en0: [{ address: '192.168.110.204', netmask: '255.255.255.0', family: 'IPv4', mac: '02:00:00:00:00:01', internal: false, cidr: '192.168.110.204/24' }],
    en1: [{ address: '169.254.4.8', netmask: '255.255.0.0', family: 'IPv4', mac: '02:00:00:00:00:02', internal: false, cidr: '169.254.4.8/16' }],
    utun4: [{ address: '172.20.1.2', netmask: '255.255.0.0', family: 'IPv4', mac: '', internal: false, cidr: '172.20.1.2/16' }],
    en7: [{ address: '8.8.8.8', netmask: '255.255.255.0', family: 'IPv4', mac: '02:00:00:00:00:07', internal: false, cidr: '8.8.8.8/24' }],
  });
  assert.deepEqual(result, ['en0', 'utun4']);
});

test('HomeKit falls back when no routable private IPv4 interfaces are available', () => {
  assert.deepEqual(resolveHomeKitBindInterfaces({ lo0: [
    { address: '127.0.0.1', netmask: '255.0.0.0', family: 'IPv4', mac: '00:00:00:00:00:00', internal: true, cidr: '127.0.0.1/8' },
  ] }), []);
});
