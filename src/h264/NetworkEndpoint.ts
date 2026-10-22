import { createSocket, type Socket } from 'node:dgram';
import { isIP } from 'node:net';

export async function h264RouteEndpoint(target: string, port: number): Promise<{ socket: Socket; address: string; port: number }> {
  const address = target.startsWith('::ffff:') ? target.slice(7) : target;
  const version = isIP(address.split('%')[0]!);
  if (!version) throw new Error('Invalid HomeKit H264 target IP');
  // A connected UDP socket selects the kernel route without sending a packet.
  // Binding the media sockets to that address avoids stale Ethernet/loopback addresses.
  const probe = createSocket(version === 4 ? 'udp4' : 'udp6');
  let local: string;
  try {
    await new Promise<void>((resolve, reject) => {
      probe.once('error', reject);
      probe.connect(port, address, resolve);
    });
    const endpoint = probe.address();
    if (typeof endpoint === 'string') throw new Error('Invalid H264 route endpoint');
    local = endpoint.address;
  } finally { try { probe.close(); } catch { /* Not bound. */ } }
  const socket = createSocket(version === 4 ? 'udp4' : 'udp6');
  try {
    await new Promise<void>((resolve, reject) => {
      const onError = (reason: Error) => {
        socket.off('listening', onListening);
        try {
          socket.bind(0, () => resolve());
        } catch {
          reject(reason);
        }
      };
      const onListening = () => { socket.off('error', onError); resolve(); };
      socket.once('error', onError); socket.once('listening', onListening);
      try {
        socket.bind(0, local);
      } catch {
        socket.bind(0);
      }
    });
    try { socket.setRecvBufferSize(1024 * 1024); } catch { /* ignore */ }
    try { socket.setSendBufferSize(1024 * 1024); } catch { /* ignore */ }
    const endpoint = socket.address();
    if (typeof endpoint === 'string') throw new Error('Invalid H264 media endpoint');
    return { socket, address: local, port: endpoint.port };
  } catch (error) { try { socket.close(); } catch { /* Not bound. */ } throw error; }
}
