import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        pastel: {
          lilac: "#F4E7F8",
          rose: "#F2DDDC",
          peach: "#F6BCBA",
          orchid: "#E3AADD",
          lavender: "#C8A8E9",
          periwinkle: "#C3C7F4",
        },
        ink: {
          primary: "#1F1D36",
          secondary: "#6B6885",
          muted: "#9B96B3",
        },
        accent: {
          violet: "#7C5CBF",
          periwinkle: "#5B6AD0",
        },
        semantic: {
          up: "#168A68",
          upBg: "#E9FBF4",
          down: "#D64560",
          downBg: "#FFF0F2",
          warn: "#A65D2E",
          warnBg: "#FDF3EE",
        },
      },
      fontFamily: {
        sans: ["var(--font-plus-jakarta)", "system-ui", "sans-serif"],
        mono: ["var(--font-jetbrains-mono)", "monospace"],
      },
      borderRadius: {
        shell: "28px",
        card: "20px",
        tile: "16px",
        control: "12px",
      },
      boxShadow: {
        shell:
          "inset 0 1px 0 rgba(255,255,255,0.95), 0 24px 56px -16px rgba(124,92,191,0.13), 0 6px 20px -6px rgba(31,29,54,0.04)",
        bento:
          "inset 0 1px 0 rgba(255,255,255,0.95), 0 6px 20px -8px rgba(124,92,191,0.08)",
        bentoHover:
          "inset 0 1px 0 rgba(255,255,255,1), 0 12px 28px -10px rgba(124,92,191,0.14)",
      },
    },
  },
  plugins: [],
};

export default config;
