/** @type {import('tailwindcss').Config} */
// Cores, fontes e raios do Azion Community Kit v1 (https://community.azion.app/components), tema escuro.
// Só os tokens visuais: o app não carrega o CSS nem o script do kit.
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        // Superfícies do kit: ground #0a0a0a, section #141414, hover #1c1c1c, border #2a2a2a.
        ink: { 950: '#050505', 900: '#0A0A0A', 800: '#141414', 700: '#1C1C1C', 600: '#2A2A2A', 500: '#3E3E3E' },
        brand: { DEFAULT: '#F3652B', soft: '#FF8A5C', hover: '#E0541C', tint: 'rgb(243 101 43 / 0.12)' },
        header: { DEFAULT: '#111111', border: '#3E3E3E' },
        // Status do kit. success é o verde dos valores que vêm da Azion (client ID, nome da conta, Host Header).
        success: '#22C55E',
        danger: '#F87171',
        warning: '#FB923C',
        info: '#60A5FA',
      },
      fontFamily: {
        sans: ['Sora', 'system-ui', '-apple-system', '"Segoe UI"', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      borderRadius: { sm: '4px', md: '6px', lg: '6px', xl: '12px' },
    },
  },
  plugins: [],
};
