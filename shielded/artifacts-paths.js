import { fileURLToPath } from 'node:url';

export const artifacts = {
  wasm: fileURLToPath(new URL('./artifacts/spend_js/spend.wasm', import.meta.url)),
  zkey: fileURLToPath(new URL('./artifacts/spend.zkey', import.meta.url)),
};
