import { createTailwindConfig } from '../../scripts/tailwind-config.mjs';

/** @type {import('tailwindcss').Config} */
export default createTailwindConfig({
  prefix: 'afp',
  content: ['./src/**/*.{js,ts,html}'],
});
