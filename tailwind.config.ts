import type { Config } from "tailwindcss";

export default {
  darkMode: ["class"],
  content: [
    "./pages/**/*.{ts,tsx}",
    "./components/**/*.{ts,tsx}",
    "./app/**/*.{ts,tsx}",
    "./src/**/*.{ts,tsx}",
    // Classes utilitárias usadas pelo renderizador de Markdown do assistente
    "./node_modules/streamdown/dist/*.js",
    "./node_modules/@streamdown/code/dist/*.js",
    "./node_modules/@streamdown/cjk/dist/*.js",
    "./node_modules/@streamdown/math/dist/*.js",
    "./node_modules/@streamdown/mermaid/dist/*.js",
  ],
  prefix: "",
  theme: {
    container: {
      center: true,
      padding: "2rem",
      screens: {
        "2xl": "1400px",
      },
    },
    extend: {
      fontFamily: {
        sans: ['Inter', 'system-ui', 'sans-serif'],
        'space-grotesk': ['"Space Grotesk"', 'sans-serif'],
        poppins: ['Poppins', 'sans-serif'],
        'ops-display': ['"Barlow Condensed"', 'sans-serif'],
        'ops-label': ['"JetBrains Mono"', 'monospace'],
      },
      colors: {
        ops: { ink: "hsl(var(--ops-ink))", "ink-foreground": "hsl(var(--ops-ink-foreground))", muted: "hsl(var(--ops-muted))", alert: "hsl(var(--ops-alert))" },
        border: "hsl(var(--border))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
        primary: {
          DEFAULT: "hsl(var(--primary))",
          foreground: "hsl(var(--primary-foreground))",
          strong: "hsl(var(--primary-strong))",
        },
        secondary: {
          DEFAULT: "hsl(var(--secondary))",
          foreground: "hsl(var(--secondary-foreground))",
        },
        destructive: {
          DEFAULT: "hsl(var(--destructive))",
          foreground: "hsl(var(--destructive-foreground))",
        },
        success: {
          DEFAULT: "hsl(var(--success))",
          foreground: "hsl(var(--success-foreground))",
        },
        warning: {
          DEFAULT: "hsl(var(--warning))",
          foreground: "hsl(var(--warning-foreground))",
        },
        muted: {
          DEFAULT: "hsl(var(--muted))",
          foreground: "hsl(var(--muted-foreground))",
        },
        accent: {
          DEFAULT: "hsl(var(--accent))",
          foreground: "hsl(var(--accent-foreground))",
        },
        row: {
          hover: "hsl(var(--row-hover))",
        },
        popover: {
          DEFAULT: "hsl(var(--popover))",
          foreground: "hsl(var(--popover-foreground))",
        },
        card: {
          DEFAULT: "hsl(var(--card))",
          foreground: "hsl(var(--card-foreground))",
        },
        sidebar: {
          DEFAULT: "hsl(var(--sidebar-background))",
          foreground: "hsl(var(--sidebar-foreground))",
          primary: "hsl(var(--sidebar-primary))",
          "primary-foreground": "hsl(var(--sidebar-primary-foreground))",
          accent: "hsl(var(--sidebar-accent))",
          "accent-foreground": "hsl(var(--sidebar-accent-foreground))",
          border: "hsl(var(--sidebar-border))",
          ring: "hsl(var(--sidebar-ring))",
        },
        // Paleta da landing page SoMA
        soma: {
          black: "#1a1a1a",
          white: "#FFFFFF",
          orange: {
            light: "#F5A623",
            medium: "#F28C13",
            dark: "#D44F0F",
          },
        },
      },
      borderRadius: {
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
      },
      keyframes: {
        "accordion-down": {
          from: { height: "0" },
          to: { height: "var(--radix-accordion-content-height)" },
        },
        "accordion-up": {
          from: { height: "var(--radix-accordion-content-height)" },
          to: { height: "0" },
        },
        "fade-in": {
          from: { opacity: "0", transform: "translateY(10px)" },
          to: { opacity: "1", transform: "translateY(0)" },
        },
        "slide-in": {
          from: { transform: "translateX(-100%)" },
          to: { transform: "translateX(0)" },
        },
        "pulse-glow": {
          "0%, 100%": { boxShadow: "0 0 0 0 hsl(33 95% 49% / 0.4)" },
          "50%": { boxShadow: "0 0 0 8px hsl(33 95% 49% / 0)" },
        },
        "badge-unlock": {
          "0%": { 
            transform: "scale(0) rotate(-180deg)", 
            opacity: "0" 
          },
          "50%": { 
            transform: "scale(1.2) rotate(10deg)", 
            opacity: "1" 
          },
          "75%": { 
            transform: "scale(0.9) rotate(-5deg)" 
          },
          "100%": { 
            transform: "scale(1) rotate(0deg)", 
            opacity: "1" 
          },
        },
        "badge-shine": {
          "0%": { 
            backgroundPosition: "-200% center" 
          },
          "100%": { 
            backgroundPosition: "200% center" 
          },
        },
        "badge-pulse": {
          "0%, 100%": { 
            boxShadow: "0 0 0 0 var(--badge-color, hsl(var(--primary) / 0.5))" 
          },
          "50%": { 
            boxShadow: "0 0 20px 5px var(--badge-color, hsl(var(--primary) / 0))" 
          },
        },
        "top-loading-bar": {
          "0%": { transform: "translateX(-100%)" },
          "100%": { transform: "translateX(400%)" },
        },

      },
      animation: {
        "accordion-down": "accordion-down 0.2s ease-out",
        "accordion-up": "accordion-up 0.2s ease-out",
        "fade-in": "fade-in 0.3s ease-out",
        "slide-in": "slide-in 0.3s ease-out",
        "pulse-glow": "pulse-glow 2s cubic-bezier(0.4, 0, 0.6, 1) infinite",
        "badge-unlock": "badge-unlock 0.6s cubic-bezier(0.34, 1.56, 0.64, 1) forwards",
        "badge-shine": "badge-shine 2s ease-in-out infinite",
        "badge-pulse": "badge-pulse 2s ease-in-out infinite",
        "top-loading-bar": "top-loading-bar 1.2s ease-in-out infinite",

      },
      boxShadow: {
        'sm': 'var(--shadow-sm)',
        'md': 'var(--shadow-md)',
        'lg': 'var(--shadow-lg)',
        'xl': 'var(--shadow-xl)',
        'primary': 'var(--shadow-primary)',
      },
    },
  },
  plugins: [require("tailwindcss-animate"), require("@tailwindcss/typography")],
} satisfies Config;