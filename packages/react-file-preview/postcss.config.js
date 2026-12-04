import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPostcssConfig } from '../../scripts/postcss-config.mjs';

export default createPostcssConfig({
  prefix: 'rfp',
  fromDir: dirname(fileURLToPath(import.meta.url)),
});
