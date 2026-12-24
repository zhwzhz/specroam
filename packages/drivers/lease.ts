import { createServer } from 'node:net';
import { once } from 'node:events';
import { Fault } from '../compiler';

// Kernel-held exclusive lease for one local emulator, across SDK subprocesses.
// No network traffic is served. Closing the process releases the reservation.
export async function acquireEmulator(serial: string) {
  const port = Number(serial.slice('emulator-'.length));
  if (!Number.isInteger(port) || port < 5554 || port > 5682) throw new Fault('EMULATOR_REQUIRED');
  const lease = createServer((socket) => socket.destroy());
  try {
    lease.listen({ host: '127.0.0.1', port: 40000 + port, exclusive: true });
    await once(lease, 'listening');
  } catch {
    throw new Fault('DEVICE_BUSY');
  }
  return async () => {
    lease.close();
    await once(lease, 'close');
  };
}
