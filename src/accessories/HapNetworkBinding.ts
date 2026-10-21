import { networkInterfaces, type NetworkInterfaceInfo } from 'node:os';

type NetworkInterfaceMap = NodeJS.Dict<NetworkInterfaceInfo[]>;

function isPrivateIpv4(address: string): boolean {
  return address.startsWith('10.') || address.startsWith('192.168.') ||
    /^172\.(?:1[6-9]|2\d|3[01])\./u.test(address);
}

/**
 * Give HAP-NodeJS LAN interfaces rather than letting its mDNS advertiser
 * select loopback inside Camera.UI's plugin worker. Interface names allow
 * Ciao to follow DHCP address changes and Ethernet/Wi-Fi transitions.
 */
export function resolveHomeKitBindInterfaces(interfaces: NetworkInterfaceMap = networkInterfaces()): string[] {
  const result: string[] = [];
  for (const [name, records] of Object.entries(interfaces)) {
    if (!name) continue;
    if ((records ?? []).some(record => record.family === 'IPv4' && !record.internal &&
      !record.address.startsWith('169.254.') && isPrivateIpv4(record.address))) {
      result.push(name);
    }
  }
  return result;
}

