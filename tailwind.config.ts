import type { Config } from "tailwindcss";
import tailwindcssAnimate from "tailwindcss-animate";

const scale = (values: string[]) =>
	Object.fromEntries([50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950].map((step, i) => [step, values[i]]));

// Cool navy-slate ink on white surfaces.
const INK = scale(['#F8FAFC', '#F1F5F9', '#E2E8F0', '#CBD5E1', '#94A3B8', '#5A6D84', '#445870', '#2C3E55', '#1B2D47', '#0F1F38', '#0A1628']);
// Cobalt & Oxford blue: primary actions, links, focus, editorial accents.
const BLUE = scale(['#EFF6FF', '#DBEAFE', '#BFDBFE', '#93C5FD', '#60A5FA', '#3B82F6', '#2563EB', '#1D4ED8', '#16387A', '#10234E', '#0B1736']);
// Emerald green: verified pass, correct answers, completion.
const TICK = scale(['#ECFDF5', '#D1FAE5', '#A7F3D0', '#6EE7B7', '#34D399', '#10B981', '#059669', '#166534', '#14532D', '#064E3B', '#022C22']);
// Warm gold-amber: restrained status callouts and streak highlights.
const MARK = scale(['#FFFBEB', '#FEF3C7', '#FDE68A', '#FCD34D', '#F59E0B', '#D97706', '#B45309', '#92400E', '#78350F', '#451A03', '#290F02']);
// Crimson red: errors, warnings, destructive actions.
const REDPEN = scale(['#FEF2F2', '#FEE2E2', '#FECACA', '#FCA5A5', '#F87171', '#EF4444', '#DC2626', '#991B1B', '#7F1D1D', '#450A0A', '#2B0505']);

export default {
	darkMode: ["class"],
	future: { hoverOnlyWhenSupported: true },
	content: [
		"./pages/**/*.{ts,tsx}",
		"./components/**/*.{ts,tsx}",
		"./app/**/*.{ts,tsx}",
		"./src/**/*.{ts,tsx}",
	],
	prefix: "",
	theme: {
		container: {
			center: true,
			padding: '2rem',
			screens: {
				'2xl': '1400px'
			}
		},
		extend: {
			colors: {
				border: 'hsl(var(--border))',
				input: 'hsl(var(--input))',
				ring: 'hsl(var(--ring))',
				background: 'hsl(var(--background))',
				foreground: 'hsl(var(--foreground))',
				primary: {
					DEFAULT: 'hsl(var(--primary))',
					foreground: 'hsl(var(--primary-foreground))'
				},
				secondary: {
					DEFAULT: 'hsl(var(--secondary))',
					foreground: 'hsl(var(--secondary-foreground))'
				},
				destructive: {
					DEFAULT: 'hsl(var(--destructive))',
					foreground: 'hsl(var(--destructive-foreground))'
				},
				muted: {
					DEFAULT: 'hsl(var(--muted))',
					foreground: 'hsl(var(--muted-foreground))'
				},
				accent: {
					DEFAULT: 'hsl(var(--accent))',
					foreground: 'hsl(var(--accent-foreground))'
				},
				popover: {
					DEFAULT: 'hsl(var(--popover))',
					foreground: 'hsl(var(--popover-foreground))'
				},
				card: {
					DEFAULT: 'hsl(var(--card))',
					foreground: 'hsl(var(--card-foreground))'
				},
				sidebar: {
					DEFAULT: 'hsl(var(--sidebar-background))',
					foreground: 'hsl(var(--sidebar-foreground))',
					primary: 'hsl(var(--sidebar-primary))',
					'primary-foreground': 'hsl(var(--sidebar-primary-foreground))',
					accent: 'hsl(var(--sidebar-accent))',
					'accent-foreground': 'hsl(var(--sidebar-accent-foreground))',
					border: 'hsl(var(--sidebar-border))',
					ring: 'hsl(var(--sidebar-ring))'
				},
				white: '#FFFFFF',
				black: '#0A1628',
				paper: { DEFAULT: '#FFFFFF', deep: '#F6F9FC', card: '#FFFFFF' },
				ink: INK, pen: BLUE, tick: TICK, mark: MARK, redpen: REDPEN,
				slate: INK, gray: INK, zinc: INK, neutral: INK, stone: INK,
				blue: BLUE, indigo: BLUE, sky: BLUE, cyan: BLUE, violet: BLUE, purple: BLUE, fuchsia: BLUE,
				emerald: TICK, green: TICK, teal: TICK, lime: TICK,
				amber: MARK, yellow: MARK, orange: MARK,
				rose: REDPEN, red: REDPEN, pink: REDPEN,
			},
			borderRadius: {
				sm: '4px', DEFAULT: '6px', md: '6px', lg: 'var(--radius)', xl: '10px', '2xl': '12px', '3xl': '16px',
			},
			fontFamily: {
				sans: ['Figtree', 'system-ui', 'sans-serif'],
				heading: ['"Bricolage Grotesque"', 'Figtree', 'system-ui', 'sans-serif'],
				display: ['Fraunces', 'Georgia', 'serif'],
				mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'Monaco', 'Consolas', 'monospace'],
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
				'fade-in': {
					'0%': { opacity: '0', transform: 'translateY(6px)' },
					'100%': { opacity: '1', transform: 'translateY(0)' },
				},
				'fade-in-up': {
					'0%': { opacity: '0', transform: 'translateY(14px)' },
					'100%': { opacity: '1', transform: 'translateY(0)' },
				},
				'slide-in-left': {
					'0%': { opacity: '0', transform: 'translateX(-10px)' },
					'100%': { opacity: '1', transform: 'translateX(0)' },
				},
				'slide-in-right': {
					'0%': { opacity: '0', transform: 'translateX(10px)' },
					'100%': { opacity: '1', transform: 'translateX(0)' },
				},
				'scale-in': {
					'0%': { opacity: '0', transform: 'scale(0.96)' },
					'100%': { opacity: '1', transform: 'scale(1)' },
				},
			},
			animation: {
				'accordion-down': 'accordion-down 0.2s cubic-bezier(0.23, 1, 0.32, 1)',
				'accordion-up': 'accordion-up 0.2s cubic-bezier(0.23, 1, 0.32, 1)',
				'fade-in': 'fade-in 0.28s cubic-bezier(0.23, 1, 0.32, 1) both',
				'fade-in-up': 'fade-in-up 0.36s cubic-bezier(0.23, 1, 0.32, 1) both',
				'slide-in-left': 'slide-in-left 0.28s cubic-bezier(0.23, 1, 0.32, 1) both',
				'slide-in-right': 'slide-in-right 0.28s cubic-bezier(0.23, 1, 0.32, 1) both',
				'scale-in': 'scale-in 0.22s cubic-bezier(0.23, 1, 0.32, 1) both',
			},
			boxShadow: {
				'2xs': '0 1px 2px 0 rgb(10 22 40 / 0.04)',
				xs: '0 1px 2px 0 rgb(10 22 40 / 0.05)',
				sm: '0 1px 3px 0 rgb(10 22 40 / 0.06), 0 1px 2px -1px rgb(10 22 40 / 0.04)',
				DEFAULT: '0 2px 6px -1px rgb(10 22 40 / 0.07), 0 1px 3px -1px rgb(10 22 40 / 0.04)',
				md: '0 6px 16px -4px rgb(10 22 40 / 0.08), 0 2px 6px -2px rgb(10 22 40 / 0.04)',
				lg: '0 12px 28px -6px rgb(10 22 40 / 0.10), 0 4px 10px -4px rgb(10 22 40 / 0.05)',
				xl: '0 20px 40px -10px rgb(10 22 40 / 0.12), 0 8px 16px -6px rgb(10 22 40 / 0.06)',
				'2xl': '0 24px 56px -12px rgb(10 22 40 / 0.16)',
				press: '0 2px 6px -1px rgb(29 78 216 / 0.18), 0 1px 2px 0 rgb(10 22 40 / 0.06)',
				'press-sm': '0 1px 4px -1px rgb(29 78 216 / 0.14)',
			},
			transitionTimingFunction: {
				out: 'cubic-bezier(0.23, 1, 0.32, 1)',
				'in-out': 'cubic-bezier(0.77, 0, 0.175, 1)',
				spring: 'cubic-bezier(0.34, 1.36, 0.64, 1)',
			}
		}
	},
	plugins: [tailwindcssAnimate],
} satisfies Config;
