
import type { Config } from "tailwindcss";
import tailwindcssAnimate from "tailwindcss-animate";

const scale = (values: string[]) =>
	Object.fromEntries([50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950].map((step, i) => [step, values[i]]));

// Warm graphite on paper.
const INK = scale(['#F6F4EE', '#EEEBE2', '#E0DBCE', '#C9C2B1', '#8F8778', '#6F695C', '#575247', '#403C34', '#2A2823', '#1B1A17', '#11100E']);
// Fountain-pen blue: links, primary actions, focus.
const PEN = scale(['#EFF1FC', '#DFE3F8', '#C2C8F0', '#99A2E4', '#6A76D5', '#4553C8', '#2F3CB4', '#262F97', '#1F277A', '#1A2161', '#10143C']);
// Pencil green: correct answers, done.
const TICK = scale(['#EEF6EF', '#D9EBDC', '#B5D7BC', '#86BC92', '#56996A', '#36794D', '#2A6240', '#224E34', '#1C3E2A', '#173323', '#0C1D13']);
// Highlighter yellow: "you are here", current step, selection.
const MARK = scale(['#FFFAE0', '#FFF2B3', '#FCE57A', '#F6D447', '#E7B923', '#B8890F', '#8F6609', '#7A5811', '#634713', '#523B14', '#2E2008']);
// Red pen: mistakes and destructive actions.
const REDPEN = scale(['#FDF1EE', '#FBDFD8', '#F6BCAE', '#EE8F7A', '#E3624A', '#D2432B', '#B23420', '#912A1C', '#76251B', '#61211B', '#350E0A']);

export default {
	darkMode: ["class"],
	// Hover styles only on devices that can hover, so taps on phones never leave a "stuck" hover.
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
				// Learniverse "study notebook" palette. Every stock Tailwind family the
				// app uses is mapped onto five inks, so old class names render in the new
				// system: slate/gray -> ink, blue/indigo/violet -> pen, green -> tick,
				// amber/yellow -> highlighter, red/rose -> red pen. Contrast is checked
				// in docs/design/DESIGN.md.
				white: '#FFFDF8',
				black: '#11100E',
				paper: { DEFAULT: '#F3F0E7', deep: '#EAE6DA', card: '#FFFDF8' },
				ink: INK, pen: PEN, tick: TICK, mark: MARK, redpen: REDPEN,
				slate: INK, gray: INK, zinc: INK, neutral: INK, stone: INK,
				blue: PEN, indigo: PEN, sky: PEN, cyan: PEN, violet: PEN, purple: PEN, fuchsia: PEN,
				emerald: TICK, green: TICK, teal: TICK, lime: TICK,
				amber: MARK, yellow: MARK, orange: MARK,
				rose: REDPEN, red: REDPEN, pink: REDPEN,
			},
			// Crisp, drafted corners: nothing in the system is rounder than 14px
			// except pills and avatars (rounded-full).
			borderRadius: {
				sm: '3px', DEFAULT: '4px', md: '5px', lg: 'var(--radius)', xl: '8px', '2xl': '10px', '3xl': '14px',
			},
			fontFamily: {
				sans: ['"IBM Plex Sans"', 'system-ui', 'sans-serif'],
				display: ['"IBM Plex Sans Condensed"', '"IBM Plex Sans"', 'system-ui', 'sans-serif'],
				mono: ['"IBM Plex Mono"', 'ui-monospace', 'monospace'],
				hand: ['Caveat', 'cursive'],
			},
			keyframes: {
				'accordion-down': {
					from: {
						height: '0'
					},
					to: {
						height: 'var(--radix-accordion-content-height)'
					}
				},
				'accordion-up': {
					from: {
						height: 'var(--radix-accordion-content-height)'
					},
					to: {
						height: '0'
					}
				},
				'fade-in': {
					'0%': { opacity: '0', transform: 'translateY(6px)' },
					'100%': { opacity: '1', transform: 'translateY(0)' },
				},
				'fade-in-up': {
					'0%': { opacity: '0', transform: 'translateY(18px)' },
					'100%': { opacity: '1', transform: 'translateY(0)' },
				},
				'slide-in-left': {
					'0%': { opacity: '0', transform: 'translateX(-12px)' },
					'100%': { opacity: '1', transform: 'translateX(0)' },
				},
				'slide-in-right': {
					'0%': { opacity: '0', transform: 'translateX(12px)' },
					'100%': { opacity: '1', transform: 'translateX(0)' },
				},
				'scale-in': {
					'0%': { opacity: '0', transform: 'scale(0.95)' },
					'100%': { opacity: '1', transform: 'scale(1)' },
				},
				'bounce-light': {
					'0%, 100%': {
						transform: 'translateY(-2px)',
					},
					'50%': {
						transform: 'translateY(0)',
					},
				},
				'pulse-light': {
					'0%, 100%': {
						opacity: '1',
					},
					'50%': {
						opacity: '0.8',
					},
				},
				'float': {
					'0%, 100%': {
						transform: 'translateY(0)',
					},
					'50%': {
						transform: 'translateY(-5px)',
					},
				},
			},
			animation: {
				'accordion-down': 'accordion-down 0.2s ease-out',
				'accordion-up': 'accordion-up 0.2s ease-out',
				'fade-in': 'fade-in 0.35s cubic-bezier(0.16,1,0.3,1) both',
				'fade-in-up': 'fade-in-up 0.5s cubic-bezier(0.16,1,0.3,1) both',
				'slide-in-left': 'slide-in-left 0.4s cubic-bezier(0.16,1,0.3,1) both',
				'slide-in-right': 'slide-in-right 0.4s cubic-bezier(0.16,1,0.3,1) both',
				'scale-in': 'scale-in 0.35s cubic-bezier(0.16,1,0.3,1) both',
				'bounce-light': 'bounce-light 2s infinite',
				'pulse-light': 'pulse-light 2s infinite',
				'float': 'float 3s ease-in-out infinite',
			},
			// Paper casts short, warm shadows. "press" is the hard offset used by
			// buttons that physically push down when clicked.
			boxShadow: {
				'2xs': '0 1px 0 0 rgb(27 26 23 / 0.06)',
				xs: '0 1px 0 0 rgb(27 26 23 / 0.06)',
				sm: '0 1px 0 0 rgb(27 26 23 / 0.06), 0 1px 3px -1px rgb(27 26 23 / 0.08)',
				DEFAULT: '0 1px 0 0 rgb(27 26 23 / 0.06), 0 2px 6px -2px rgb(27 26 23 / 0.10)',
				md: '0 1px 0 0 rgb(27 26 23 / 0.06), 0 4px 10px -4px rgb(27 26 23 / 0.12)',
				lg: '0 1px 0 0 rgb(27 26 23 / 0.06), 0 8px 18px -8px rgb(27 26 23 / 0.16)',
				xl: '0 1px 0 0 rgb(27 26 23 / 0.06), 0 14px 28px -12px rgb(27 26 23 / 0.20)',
				'2xl': '0 1px 0 0 rgb(27 26 23 / 0.06), 0 22px 44px -18px rgb(27 26 23 / 0.26)',
				press: '3px 3px 0 0 #1B1A17',
				'press-sm': '2px 2px 0 0 #1B1A17',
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
