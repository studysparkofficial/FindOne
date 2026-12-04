/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        midnight: {
          DEFAULT: '#10111A',
          50: '#1C1E2E',
          100: '#161826',
          900: '#0A0B12',
        },
        lavender: {
          DEFAULT: '#B9A4FA',
          soft: '#D5C9FC',
          deep: '#8E73F5',
          glow: 'rgba(185, 164, 250, 0.16)',
        },
        'soft-white': '#F4EFFF',
        'muted-grey': '#85869C',
      },
      fontFamily: {
        sans: ['"Plus Jakarta Sans"', 'Inter', 'system-ui', '-apple-system', 'sans-serif'],
      },
      borderRadius: {
        '2xl': '1.25rem',
        '3xl': '1.75rem',
      },
      boxShadow: {
        'glow-sm': '0 0 24px -6px rgba(185, 164, 250, 0.25)',
        'glow-md': '0 0 48px -12px rgba(185, 164, 250, 0.35)',
      },
    },
  },
  plugins: [],
};
