/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Heebo', 'Segoe UI', 'Arial', 'sans-serif'],
      },
      colors: {
        ink: '#162E45',
        'ink-secondary': '#586C81',
        header: '#112539',
        paper: '#F5F7FA',
        surface: '#FFFFFF',
        line: '#DCE4EB',
        brand: {
          DEFAULT: '#08766E',
          dark: '#056D61',
          soft: '#E8F4F3',
        },
        success: { DEFAULT: '#056D61', soft: '#D1FAE5' },
        warning: { DEFAULT: '#885609', soft: '#FEF3C7' },
        danger: { DEFAULT: '#AE3C36', soft: '#FEE2E2' },
      },
    },
  },
  plugins: [],
}
