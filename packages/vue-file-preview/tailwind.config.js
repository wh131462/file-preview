import { createTailwindConfig } from '../../scripts/tailwind-config.mjs';

/** @type {import('tailwindcss').Config} */
export default createTailwindConfig({
  prefix: 'vfp',
  content: ['./src/**/*.{js,ts,vue}'],
});
