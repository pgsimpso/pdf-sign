/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        sign: {
          gold: '#F5B800',
          goldHover: '#E0A600',
          amber: '#FEF3C7',
          navy: '#1B2A4A',
          ink: '#172B4D',
        },
      },
      boxShadow: {
        page: '0 4px 24px rgba(15, 23, 42, 0.10), 0 1px 4px rgba(15, 23, 42, 0.06)',
        hotspot: '0 4px 14px rgba(245, 184, 0, 0.35)',
        floating: '0 10px 30px rgba(15, 23, 42, 0.14)',
      },
    },
  },
  plugins: [],
};
