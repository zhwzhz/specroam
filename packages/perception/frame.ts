import { createHash } from 'node:crypto';
import { PNG } from 'pngjs';
import { requireRule } from '../compiler';
import { Frame } from './types';

export function captureFrame(png: Buffer, platform: Frame['platform'], role: Frame['role']): Frame {
  requireRule(
    png.length > 24 &&
      png.length <= 8 * 1024 * 1024 &&
      png.subarray(0, 8).toString('hex') === '89504e470d0a1a0a',
    'VISION_FRAME',
  );
  const width = png.readUInt32BE(16),
    height = png.readUInt32BE(20);
  requireRule(width > 0 && height > 0 && width * height <= 16_000_000, 'VISION_FRAME');
  const id = createHash('sha256')
    .update(platform + '/' + role + '/')
    .update(png)
    .digest('hex');
  return Object.freeze({ id, png: Buffer.from(png), width, height, platform, role });
}

export function checkFresh(before: Frame, now: Buffer) {
  const fresh = captureFrame(now, before.platform, before.role);
  if (fresh.id === before.id) return;
  requireRule(before.width === fresh.width && before.height === fresh.height, 'VISION_STALE_FRAME');
  // The emulator clock may have rolled over. Only the top system bar is dynamic.
  const start = before.platform === 'android' ? Math.floor(before.height * 0.04) * before.width * 4 : 0;
  const pixels = (data: Buffer) => PNG.sync.read(data).data.subarray(start);
  requireRule(pixels(before.png).equals(pixels(fresh.png)), 'VISION_STALE_FRAME');
}
