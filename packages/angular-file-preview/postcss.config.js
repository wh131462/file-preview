import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPostcssConfig } from '../../scripts/postcss-config.mjs';

export default createPostcssConfig({
  prefix: 'afp',
  fromDir: dirname(fileURLToPath(import.meta.url)),
});
