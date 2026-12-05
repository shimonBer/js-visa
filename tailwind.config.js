/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Heebo', 'Segoe UI', 'Arial', 'sans-serif'],
      },
      colors: {
        ink: '#122033',
        paper: '#f4f6f8',
        line: '#e6e9ef',
        brand: {
          DEFAULT: '#0f6e6b',
          dark: '#0c5754',
          soft: '#e7f3f2',
        },
      },
    },
  },
  plugins: [],
}
