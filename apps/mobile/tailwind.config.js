const GREEN = {
  50: '#E3EDE2',
  100: '#D3E2D3',
  200: '#AFC9B4',
  300: '#86AC90',
  400: '#4C7A64',
  500: '#2A6B4B',
  600: '#1B7048',
  700: '#123B2A',
  800: '#0C2C1F',
  900: '#082116',
};

/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./app/**/*.{js,jsx,ts,tsx}', './src/**/*.{js,jsx,ts,tsx}'],
  darkMode: 'class',
  presets: [require('nativewind/preset')],
  theme: {
    // Weight classes pick a font file instead: Android ignores fontWeight on bundled fonts.
    fontWeight: {},
    fontFamily: {
      normal: ['HankenGrotesk'],
      medium: ['HankenGrotesk-Medium'],
      semibold: ['HankenGrotesk-SemiBold'],
      bold: ['HankenGrotesk-SemiBold'],
      extrabold: ['HankenGrotesk-Bold'],
      black: ['HankenGrotesk-Bold'],
      mono: ['monospace'],
    },
    extend: {
      fontSize: {
        xs: ['13px', '18px'],
        sm: ['15px', '21px'],
        base: ['16px', '23px'],
        lg: ['19px', '26px'],
        xl: ['21px', '28px'],
        '2xl': ['26px', '32px'],
      },
      borderRadius: { xl: '12px', '2xl': '14px', '3xl': '20px' },
      boxShadow: {
        sm: '0 1px 2px rgba(21, 33, 26, 0.05)',
        lg: '0 6px 14px rgba(21, 33, 26, 0.08)',
        xl: '0 10px 22px rgba(21, 33, 26, 0.10)',
        '2xl': '0 14px 30px rgba(21, 33, 26, 0.12)',
      },
      colors: {
        // Forest look: deep green on soft sage, with lime kept for the main action on green.
        lime: '#D9F27A',
        brand: GREEN,
        emerald: GREEN,
        // Status tints stay calm: only amber (check this) and red (problem) stand out.
        blue: { 50: '#E6EBE4', 100: '#DDE3DC', 500: '#53655B', 700: '#40524A', 800: '#2B3D34' },
        purple: { 50: '#E6EBE4', 100: '#DDE3DC', 700: '#40524A', 800: '#2B3D34' },
        slate: {
          50: '#EEF1EC',
          100: '#E6EBE4',
          200: '#DDE3DC',
          300: '#CBD4CA',
          400: '#65756B',
          500: '#53655B',
          600: '#40524A',
          700: '#2B3D34',
          800: '#1B3026',
          900: '#10261C',
          950: '#0A1A13',
        },
        earth: '#40524A',
        ink: '#10261C',
      },
    },
  },
  plugins: [],
};
