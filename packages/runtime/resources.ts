import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { requireRule } from '../compiler';

// Only a developer checkout contains the optional Windows model launcher.
// Never execute a similarly named file from the caller's working directory.
export function modelLauncher() {
  const file = resolve(__dirname, '../../../scripts/live.ps1');
  requireRule(existsSync(file), 'LOCAL_MODEL_SETUP_REQUIRED');
  return file;
}
