/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./app/**/*.{js,jsx,ts,tsx}', './src/**/*.{js,jsx,ts,tsx}'],
  darkMode: 'class',
  presets: [require('nativewind/preset')],
  theme: {
    extend: {
      // Weights above 700 fall back to very heavy system fonts that blur the peso sign.
      fontWeight: { extrabold: '700', black: '700' },
      boxShadow: {
        sm: '0 1px 2px rgba(21, 33, 26, 0.05)',
        lg: '0 6px 14px rgba(21, 33, 26, 0.08)',
        xl: '0 10px 22px rgba(21, 33, 26, 0.10)',
        '2xl': '0 14px 30px rgba(21, 33, 26, 0.12)',
      },
      colors: {
        // Clean UI palette (see design mockup): one calm green accent on warm-grey neutrals.
        brand: {
          50: '#E4F0E7',
          100: '#D3E7D9',
          200: '#A9CFB4',
          300: '#7DB591',
          500: '#2E7D55',
          600: '#256A48',
          700: '#1E5B3F',
          800: '#15402C',
          900: '#0F2E20',
        },
        slate: {
          50: '#F4F6F3',
          100: '#EEF1ED',
          200: '#E3E8E2',
          300: '#D5DDD4',
          400: '#7A857D',
          500: '#56625A',
          600: '#3F4A43',
          700: '#2C352F',
          800: '#1C2620',
          900: '#15211A',
          950: '#0E1711',
        },
        earth: '#3F4A43',
        ink: '#15211A',
      },
    },
  },
  plugins: [],
};
