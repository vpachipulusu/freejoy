import type { Config } from 'tailwindcss';
import tailwindcssAnimate from 'tailwindcss-animate';

const config: Config = {
  darkMode: ['class'],
  content: [
    './src/pages/**/*.{ts,tsx}',
    './src/components/**/*.{ts,tsx}',
    './src/app/**/*.{ts,tsx}',
  ],
  theme: {
    container: {
      center: true,
      padding: '2rem',
      screens: {
        // 1314px content width plus the 24px gutters of the 1440 artboard
        '2xl': '1362px',
      },
    },
    extend: {
      fontFamily: {
        display: ['var(--font-display)', 'system-ui', 'sans-serif'],
        body: ['var(--font-body)', 'system-ui', 'sans-serif'],
        sans: ['var(--font-body)', 'system-ui', 'sans-serif'],
      },
      colors: {
        border: 'hsl(var(--border))',
        input: 'hsl(var(--input))',
        ring: 'hsl(var(--ring))',
        background: 'hsl(var(--background))',
        foreground: 'hsl(var(--foreground))',
        primary: {
          DEFAULT: 'hsl(var(--primary))',
          foreground: 'hsl(var(--primary-foreground))',
        },
        secondary: {
          DEFAULT: 'hsl(var(--secondary))',
          foreground: 'hsl(var(--secondary-foreground))',
        },
        destructive: {
          DEFAULT: 'hsl(var(--destructive))',
          foreground: 'hsl(var(--destructive-foreground))',
        },
        muted: {
          DEFAULT: 'hsl(var(--muted))',
          foreground: 'hsl(var(--muted-foreground))',
        },
        accent: {
          DEFAULT: 'hsl(var(--accent))',
          foreground: 'hsl(var(--accent-foreground))',
        },
        card: {
          DEFAULT: 'hsl(var(--card))',
          foreground: 'hsl(var(--card-foreground))',
        },
        popover: {
          DEFAULT: 'hsl(var(--popover))',
          foreground: 'hsl(var(--popover-foreground))',
        },
        cta: {
          DEFAULT: 'hsl(var(--cta))',
          foreground: 'hsl(var(--cta-foreground))',
          hover: 'hsl(var(--cta-hover))',
        },
        'accent-ink': 'hsl(var(--accent-ink))',
        feature: 'hsl(var(--feature))',
        // Status: DEFAULT is the tint (bg-good), foreground is the text (text-good-foreground).
        good: {
          DEFAULT: 'hsl(var(--good-bg))',
          foreground: 'hsl(var(--good-fg))',
        },
        warn: {
          DEFAULT: 'hsl(var(--warn-bg))',
          foreground: 'hsl(var(--warn-fg))',
        },
        crit: {
          DEFAULT: 'hsl(var(--crit-bg))',
          foreground: 'hsl(var(--crit-fg))',
        },
        info: {
          DEFAULT: 'hsl(var(--info-bg))',
          foreground: 'hsl(var(--info-fg))',
        },
        'theme-accent': {
          DEFAULT: 'hsl(var(--theme-accent))',
          light: 'hsl(var(--theme-accent-light))',
          dark: 'hsl(var(--theme-accent-dark))',
        },
        'theme-surface': {
          DEFAULT: 'hsl(var(--theme-surface))',
          light: 'hsl(var(--theme-surface-light))',
        },
      },
      borderRadius: {
        lg: 'var(--radius)',
        md: 'calc(var(--radius) - 2px)',
        sm: 'calc(var(--radius) - 4px)',
        // Freejoy radii (design_tokens.json): inputs 12, cards 16, editorial panels 24, pills 999
        input: '0.75rem',
        card: '1rem',
        editorial: '1.5rem',
        pill: '999px',
      },
      maxWidth: {
        // 1314px content width on the 1440 artboard
        content: '82.125rem',
      },
      boxShadow: {
        card: '0 1px 2px hsl(var(--foreground) / 0.04), 0 4px 12px -2px hsl(var(--foreground) / 0.05)',
        'card-hover':
          '0 4px 12px -2px hsl(var(--foreground) / 0.07), 0 14px 28px -8px hsl(var(--foreground) / 0.09)',
        editorial:
          '0 2px 6px hsl(var(--foreground) / 0.04), 0 18px 40px -16px hsl(var(--foreground) / 0.1)',
        pill: '0 2px 8px -2px hsl(var(--foreground) / 0.08)',
      },
      keyframes: {
        'accordion-down': {
          from: { height: '0' },
          to: { height: 'var(--radix-accordion-content-height)' },
        },
        'accordion-up': {
          from: { height: 'var(--radix-accordion-content-height)' },
          to: { height: '0' },
        },
        'reveal-up': {
          from: { opacity: '0', transform: 'translateY(10px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        'reveal-down': {
          from: { opacity: '0', transform: 'translateY(-10px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        'scale-in': {
          from: { opacity: '0', transform: 'scale(0.95)' },
          to: { opacity: '1', transform: 'scale(1)' },
        },
        'heart-pop': {
          '0%': { transform: 'scale(1)' },
          '40%': { transform: 'scale(1.25)' },
          '70%': { transform: 'scale(0.92)' },
          '100%': { transform: 'scale(1)' },
        },
        shimmer: {
          from: { backgroundPosition: '200% 0' },
          to: { backgroundPosition: '-200% 0' },
        },
        float: {
          '0%, 100%': { transform: 'translateY(0px)' },
          '50%': { transform: 'translateY(-6px)' },
        },
      },
      animation: {
        'accordion-down': 'accordion-down 0.2s ease-out',
        'accordion-up': 'accordion-up 0.2s ease-out',
        'reveal-up': 'reveal-up 0.5s cubic-bezier(0.16, 1, 0.3, 1) forwards',
        'reveal-down': 'reveal-down 0.5s cubic-bezier(0.16, 1, 0.3, 1) forwards',
        'scale-in': 'scale-in 0.4s cubic-bezier(0.16, 1, 0.3, 1) forwards',
        'heart-pop': 'heart-pop 0.32s cubic-bezier(0.22, 1, 0.36, 1)',
        shimmer: 'shimmer 8s ease-in-out infinite',
        float: 'float 6s ease-in-out infinite',
      },
      backgroundImage: {
        'gradient-radial': 'radial-gradient(var(--tw-gradient-stops))',
      },
    },
  },
  plugins: [tailwindcssAnimate],
};

export default config;
