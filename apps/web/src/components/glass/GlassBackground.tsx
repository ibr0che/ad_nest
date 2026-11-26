/**
 * Fixed sky/ocean backdrop behind the glass dashboard shell. Pure SVG — no photo asset to
 * break — and theme-aware (day sky in light mode, dusk in dark mode) via CSS vars.
 *
 * Softened per research on why generated scenes read as "flat vector shapes": hard-edged
 * ellipses/paths for clouds and waves, and banding across large gradient fills. Fixed here with
 * (a) a blur filter on the cloud/wave/glitter shapes so they read as soft masses of light
 * rather than crisp vector outlines, (b) a faint film-grain noise layer (feTurbulence, blended
 * with mix-blend-mode: overlay at ~5% strength) which is the standard fix for gradient banding,
 * and (c) a scatter of small, bright, blurred "glint" highlights along the water's sunlit
 * column, blended with mix-blend-mode: screen — real water specular highlights are small, high-
 * contrast points of light rather than a uniform sheen, which a single soft gradient can't fake.
 */
export function GlassBackground() {
  return (
    <svg
      aria-hidden
      focusable="false"
      preserveAspectRatio="xMidYMid slice"
      viewBox="0 0 1600 900"
      className="pointer-events-none fixed inset-0 -z-10 h-full w-full"
    >
      <defs>
        <linearGradient id="glass-sky" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor="var(--sky-top)" />
          <stop offset="35%" stopColor="var(--sky-top)" />
          <stop offset="68%" stopColor="var(--sky-mid)" />
          <stop offset="92%" stopColor="var(--sky-horizon)" />
          <stop offset="100%" stopColor="var(--sky-horizon)" />
        </linearGradient>
        <linearGradient id="glass-sea" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor="var(--sea-near)" />
          <stop offset="45%" stopColor="var(--sea-near)" />
          <stop offset="100%" stopColor="var(--sea-far)" />
        </linearGradient>
        <radialGradient id="glass-sun" cx="50%" cy="100%" r="75%">
          <stop offset="0%" stopColor="var(--sun-glow)" stopOpacity="0.9" />
          <stop offset="40%" stopColor="var(--sun-glow)" stopOpacity="0.3" />
          <stop offset="100%" stopColor="var(--sun-glow)" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="glass-glitter" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor="var(--sun-glow)" stopOpacity="0.5" />
          <stop offset="100%" stopColor="var(--sun-glow)" stopOpacity="0" />
        </linearGradient>
        <filter id="glass-soft" x="-30%" y="-30%" width="160%" height="160%">
          <feGaussianBlur stdDeviation="14" />
        </filter>
        <filter id="glass-glint" x="-100%" y="-100%" width="300%" height="300%">
          <feGaussianBlur stdDeviation="2.5" />
        </filter>
        <filter id="glass-grain">
          <feTurbulence
            type="fractalNoise"
            baseFrequency="0.85"
            numOctaves="2"
            stitchTiles="stitch"
            result="noise"
          />
          <feColorMatrix in="noise" type="saturate" values="0" />
        </filter>
      </defs>

      <rect x="0" y="0" width="1600" height="560" fill="url(#glass-sky)" />
      <rect x="0" y="560" width="1600" height="340" fill="url(#glass-sea)" />
      <rect x="0" y="420" width="1600" height="280" fill="url(#glass-sun)" />
      {/* sunlight reflecting off the water, directly under the glow */}
      <rect x="730" y="560" width="140" height="340" fill="url(#glass-glitter)" opacity="0.6" />

      {/* small bright glints scattered in the sunlit column — real water specular highlights
          are points of light, not a smooth sheen */}
      <g fill="white" filter="url(#glass-glint)" style={{ mixBlendMode: 'screen' }}>
        <ellipse cx="770" cy="605" rx="10" ry="3" opacity="0.5" />
        <ellipse cx="820" cy="630" rx="14" ry="3.5" opacity="0.4" />
        <ellipse cx="745" cy="660" rx="8" ry="2.5" opacity="0.45" />
        <ellipse cx="800" cy="695" rx="16" ry="4" opacity="0.4" />
        <ellipse cx="760" cy="730" rx="11" ry="3" opacity="0.4" />
        <ellipse cx="835" cy="760" rx="13" ry="3.5" opacity="0.35" />
        <ellipse cx="780" cy="800" rx="18" ry="4.5" opacity="0.32" />
        <ellipse cx="815" cy="845" rx="15" ry="4" opacity="0.28" />
      </g>

      {/* soft horizon haze */}
      <rect x="0" y="540" width="1600" height="40" fill="var(--sky-horizon)" opacity="0.5" />

      {/* drifting clouds, blurred into soft masses rather than crisp ellipses */}
      <g fill="white" opacity="0.2" filter="url(#glass-soft)">
        <ellipse cx="260" cy="150" rx="230" ry="34" />
        <ellipse cx="420" cy="175" rx="150" ry="24" />
        <ellipse cx="1180" cy="105" rx="270" ry="38" />
        <ellipse cx="1340" cy="140" rx="160" ry="26" />
      </g>

      {/* gentle wave highlights on the sea, likewise softened */}
      <g
        stroke="white"
        strokeOpacity="0.16"
        strokeWidth="4"
        strokeLinecap="round"
        fill="none"
        filter="url(#glass-soft)"
      >
        <path d="M60 640 Q 220 625 380 640 T 700 640 T 1020 640 T 1340 640" />
        <path d="M-40 710 Q 160 692 360 710 T 760 710 T 1160 710 T 1560 710" />
        <path d="M0 790 Q 200 770 420 790 T 860 790 T 1300 790 T 1640 790" />
      </g>

      {/* faint grain to break up gradient banding and read as photographic, not vector */}
      <rect
        x="0"
        y="0"
        width="1600"
        height="900"
        filter="url(#glass-grain)"
        opacity="0.05"
        style={{ mixBlendMode: 'overlay' }}
      />

      {/* soft vignette so floating panels read clearly against the scene */}
      <rect x="0" y="0" width="1600" height="900" fill="black" opacity="0.05" />
    </svg>
  );
}
