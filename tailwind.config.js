/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Vazirmatn', 'Segoe UI', 'Tahoma', 'sans-serif'],
        mono: ['Cascadia Code', 'Consolas', 'Courier New', 'monospace'],
      },
      colors: {
        obsidian: {
          950: '#070B14',
          900: '#0B1120',
          800: '#111827',
          750: '#162033',
          700: '#1F2937',
          600: '#334155',
        },
        royal: {
          50: '#EFF6FF',
          100: '#DBEAFE',
          400: '#60A5FA',
          500: '#3B82F6',
          600: '#2563EB',
          700: '#1D4ED8',
        },
      },
      boxShadow: {
        fluent: '0 8px 30px -12px rgba(0, 0, 0, 0.45)',
        'fluent-light': '0 8px 24px -12px rgba(15, 23, 42, 0.12)',
      },
      keyframes: {
        'fade-slide': {
          '0%': { opacity: '0', transform: 'translateY(6px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
      },
      animation: {
        'fade-slide': 'fade-slide 180ms ease-out forwards',
      },
    },
  },
  plugins: [],
};
