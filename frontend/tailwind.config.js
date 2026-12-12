/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        midnight: {
          DEFAULT: '#071118',
          50: '#132735',
          100: '#0C1A24',
          900: '#040A0F',
        },
        lavender: {
          DEFAULT: '#E8C57B',
          soft: '#F6E2B3',
          deep: '#9A6B16',
          glow: 'rgba(232, 197, 123, 0.20)',
        },
        'soft-white': '#F1F7FC',
        'muted-grey': '#8EA6BC',
        champagne: {
          DEFAULT: '#E8C57B',
          soft: '#F6E2B3',
          deep: '#9A6B16',
        },
        evergreen: {
          DEFAULT: '#1D4D3E',
          soft: '#2B6E59',
          mist: '#7ED4B4',
        },
        frost: {
          DEFAULT: '#BAE6FD',
          soft: '#E0F2FE',
          ice: '#7DD3FC',
        },
        holly: {
          DEFAULT: '#C94A5A',
          soft: '#E47280',
        },
      },
      fontFamily: {
        display: ['"Fraunces"', 'Georgia', 'serif'],
        sans: ['"Plus Jakarta Sans"', 'system-ui', '-apple-system', 'sans-serif'],
      },
      borderRadius: {
        '2xl': '1.25rem',
        '3xl': '1.75rem',
      },
      boxShadow: {
        'glow-sm': '0 0 24px -6px rgba(232, 197, 123, 0.28)',
        'glow-md': '0 0 48px -12px rgba(29, 77, 62, 0.42)',
        'winter-glow': '0 0 36px -10px rgba(232, 197, 123, 0.32)',
      },
    },
  },
  plugins: [],
};
