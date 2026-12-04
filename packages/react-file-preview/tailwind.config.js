import { createTailwindConfig } from '../../scripts/tailwind-config.mjs';

/** @type {import('tailwindcss').Config} */
export default createTailwindConfig({
  prefix: 'rfp',
  content: ['./src/**/*.{js,ts,jsx,tsx}'],
});
