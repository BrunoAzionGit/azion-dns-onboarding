/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        ink: { 950: '#08080A', 900: '#0E0E10', 800: '#16161A', 700: '#222228', 600: '#2A2A30', 500: '#33333A' },
        brand: { DEFAULT: '#F3652B', soft: '#FF8A5C', tint: '#2A1A12' },
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'monospace'],
      },
    },
  },
  plugins: [],
};
