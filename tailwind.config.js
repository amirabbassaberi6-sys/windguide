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
          900: '#0A0F1A',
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
        fluent: '0 10px 30px -14px rgba(0, 0, 0, 0.55)',
        'fluent-light': '0 10px 28px -14px rgba(15, 23, 42, 0.12), 0 1px 3px rgba(15, 23, 42, 0.04)',
        'orb-ready': '0 18px 42px -12px rgba(37, 99, 235, 0.48), inset 0 1px 0 rgba(255, 255, 255, 0.25)',
        'orb-connected': '0 18px 44px -12px rgba(16, 185, 129, 0.48), inset 0 1px 0 rgba(255, 255, 255, 0.28)',
        'orb-busy': '0 18px 42px -12px rgba(245, 158, 11, 0.42), inset 0 1px 0 rgba(255, 255, 255, 0.22)',
      },
      keyframes: {
        'fade-slide': {
          '0%': { opacity: '0', transform: 'translateY(6px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        'orb-breathe': {
          '0%, 100%': { transform: 'scale(1)', opacity: '0.45' },
          '50%': { transform: 'scale(1.07)', opacity: '0.2' },
        },
        'orb-spin': {
          '0%': { transform: 'rotate(0deg)' },
          '100%': { transform: 'rotate(360deg)' },
        },
      },
      animation: {
        'fade-slide': 'fade-slide 220ms cubic-bezier(0.16, 1, 0.3, 1) forwards',
        'orb-breathe': 'orb-breathe 3.2s ease-in-out infinite',
        'orb-spin': 'orb-spin 1.8s linear infinite',
      },
    },
  },
  plugins: [],
};
