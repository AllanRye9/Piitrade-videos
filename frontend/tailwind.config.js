/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        // Matches piitrade.com's own theme colour (#F55906) so the
        // video companion reads as the same product as the
        // marketplace it refers viewers to.
        brand: {
          orange: '#F55906',
          amber: '#FFB347',
        },
        // Consumer-app surface scale (warm charcoal, deliberately not
        // neutral grey: it sits next to the brand orange and reads as
        // one family). `stage` is pure black and is used ONLY behind
        // video so letterbox bars are true black.
        stage: '#000000',
        canvas: '#14110E',
        raised: '#1E1A16',
        sheet: '#26211C',
        hover: '#312B25',
        fg: {
          DEFAULT: '#FBF6F0',
          muted: 'rgba(251,246,240,0.66)',
          faint: 'rgba(251,246,240,0.62)',
        },
        line: 'rgba(255,240,225,0.10)',
        like: '#FF3B5C',
        ok: '#3DDC97',
      },
      borderRadius: {
        tile: '10px',
        card: '16px',
        sheet: '24px',
      },
      boxShadow: {
        float: '0 18px 48px -12px rgba(0,0,0,0.65)',
      },
      keyframes: {
        'heart-pop': {
          '0%': { transform: 'scale(1)' },
          '40%': { transform: 'scale(1.3)' },
          '100%': { transform: 'scale(1)' },
        },
      },
      animation: {
        'heart-pop': 'heart-pop 0.32s cubic-bezier(0.16, 1, 0.3, 1)',
      },
      // Loaded via index.html's Google Fonts link — previously declared
      // as the intended brand typeface but never actually wired up
      // anywhere, so every screen was silently rendering in each
      // browser's plain default system font instead. Tailwind's base
      // layer applies this to `html` automatically (see @tailwind base
      // in styles/index.css), so this one change applies everywhere at
      // once with no per-component work needed. Fallback stack keeps
      // the app looking reasonable for the moment before the webfont
      // loads (display=swap) or if it fails to load at all.
      fontFamily: {
        sans: ['Manrope', 'ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'sans-serif'],
      },
    },
  },
  plugins: [],
};
