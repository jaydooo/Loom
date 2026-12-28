import type {
  CharacterProfile,
  Expression,
  LocationProfile,
  SceneMood,
} from "../game/types";

function hashString(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace("#", "");
  const valid = /^[0-9a-fA-F]{6}$/.test(clean) ? clean : "38bdf8";
  return {
    r: parseInt(valid.slice(0, 2), 16),
    g: parseInt(valid.slice(2, 4), 16),
    b: parseInt(valid.slice(4, 6), 16),
  };
}

function mixHex(hexA: string, hexB: string, ratio: number): string {
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  const r = Math.round(a.r + (b.r - a.r) * ratio);
  const g = Math.round(a.g + (b.g - a.g) * ratio);
  const bl = Math.round(a.b + (b.b - a.b) * ratio);
  return `rgb(${r}, ${g}, ${bl})`;
}

const MOOD_TINT: Record<SceneMood, { sky: string; haze: string; deep: string }> = {
  tense: { sky: "#182436", haze: "#2b4257", deep: "#090d14" },
  calm: { sky: "#152532", haze: "#24475a", deep: "#081018" },
  mysterious: { sky: "#1b1c32", haze: "#34325c", deep: "#090a14" },
  warm: { sky: "#2f1e18", haze: "#6b3e26", deep: "#120c0b" },
  danger: { sky: "#33141a", haze: "#6b212a", deep: "#12070a" },
  melancholy: { sky: "#161f2b", haze: "#2c3d4f", deep: "#0a0e14" },
};

export function renderLocationSvg(
  location: LocationProfile,
  mood: SceneMood = "mysterious"
): string {
  const seed = hashString(location.id + location.name);
  const variant = seed % 3;
  const moodColors = MOOD_TINT[mood] ?? MOOD_TINT.mysterious;
  const accent = /^#[0-9a-fA-F]{6}$/.test(location.moodColor)
    ? location.moodColor
    : "#38bdf8";

  const skyTop = mixHex(moodColors.deep, moodColors.sky, 0.7);
  const skyMid = mixHex(moodColors.haze, accent, 0.24);
  const glowColor = mixHex(accent, "#fef3c7", 0.3);

  const stars = Array.from({ length: 34 }, (_, idx) => {
    const sx = ((seed * (idx + 7) * 73) % 1560) + 20;
    const sy = ((seed * (idx + 3) * 41) % 340) + 20;
    const r = (idx % 3 === 0 ? 1.8 : 1.0);
    const op = (0.18 + ((idx * 17) % 45) / 100).toFixed(2);
    return `<circle cx="${sx}" cy="${sy}" r="${r}" fill="#f8fafc" opacity="${op}" />`;
  }).join("");

  let architecture = "";
  if (variant === 0) {
    // Coastal lighthouse / sea cliff silhouettes
    architecture = `
      <path d="M0 640 Q280 540 560 610 T1180 570 T1600 600 L1600 900 L0 900 Z" fill="${moodColors.deep}" opacity="0.72"/>
      <path d="M0 690 Q420 620 820 675 T1600 650 L1600 900 L0 900 Z" fill="#070a10" opacity="0.92"/>
      <path d="M1060 595 L1105 320 L1155 320 L1200 595 Z" fill="#0c131d"/>
      <rect x="1095" y="290" width="70" height="32" rx="4" fill="#172434"/>
      <circle cx="1130" cy="306" r="18" fill="${glowColor}" opacity="0.95"/>
      <polygon points="1130,306 1600,150 1600,450" fill="url(#beam)" opacity="0.45"/>
      <polygon points="1130,306 380,90 260,360" fill="url(#beamLeft)" opacity="0.22"/>
      <rect x="180" y="545" width="220" height="90" fill="#0b1119"/>
      <rect x="215" y="575" width="26" height="34" fill="${glowColor}" opacity="0.7"/>
      <rect x="265" y="575" width="26" height="34" fill="${glowColor}" opacity="0.45"/>
      <rect x="330" y="570" width="38" height="44" fill="${glowColor}" opacity="0.58"/>
      <path d="M0 740 Q320 715 640 738 T1280 726 T1600 744" stroke="${accent}" stroke-width="2" fill="none" opacity="0.32"/>
      <path d="M0 780 Q400 760 820 784 T1600 772" stroke="${glowColor}" stroke-width="1.5" fill="none" opacity="0.2"/>
    `;
  } else if (variant === 1) {
    // Vaulted archive / palace gallery
    architecture = `
      <rect x="0" y="0" width="1600" height="900" fill="${moodColors.deep}" opacity="0.18"/>
      <path d="M120 900 L120 260 Q120 80 340 80 L1260 80 Q1480 80 1480 260 L1480 900 Z" fill="none" stroke="${mixHex(accent, "#ffffff", 0.15)}" stroke-width="2" opacity="0.18"/>
      <rect x="640" y="130" width="320" height="510" rx="160" fill="url(#windowGlow)" opacity="0.72"/>
      <line x1="800" y1="130" x2="800" y2="640" stroke="${moodColors.deep}" stroke-width="12"/>
      <line x1="640" y1="360" x2="960" y2="360" stroke="${moodColors.deep}" stroke-width="10"/>
      <rect x="190" y="180" width="120" height="560" fill="#090c12" opacity="0.88"/>
      <rect x="410" y="210" width="90" height="530" fill="#0d121b" opacity="0.82"/>
      <rect x="1100" y="210" width="90" height="530" fill="#0d121b" opacity="0.82"/>
      <rect x="1290" y="180" width="120" height="560" fill="#090c12" opacity="0.88"/>
      <polygon points="0,720 1600,720 1600,900 0,900" fill="#06080c"/>
      <line x1="0" y1="720" x2="1600" y2="720" stroke="${glowColor}" stroke-width="2" opacity="0.35"/>
      <ellipse cx="800" cy="760" rx="340" ry="38" fill="${accent}" opacity="0.16"/>
    `;
  } else {
    // Retro-futurist orbital / spire skyline
    const towers = Array.from({ length: 14 }, (_, idx) => {
      const tx = idx * 120 - 20;
      const th = 220 + ((seed * (idx + 5) * 19) % 290);
      const tw = 64 + ((idx * 23) % 44);
      return `<rect x="${tx}" y="${660 - th}" width="${tw}" height="${th + 240}" fill="${idx % 2 === 0 ? "#0a0f16" : "#0e1520"}" opacity="0.92"/>
              <rect x="${tx + 12}" y="${685 - th}" width="${tw - 24}" height="4" fill="${accent}" opacity="0.4"/>`;
    }).join("");
    architecture = `
      <circle cx="800" cy="360" r="240" fill="none" stroke="${accent}" stroke-width="2" opacity="0.22"/>
      <circle cx="800" cy="360" r="190" fill="url(#windowGlow)" opacity="0.35"/>
      <ellipse cx="800" cy="400" rx="520" ry="88" fill="none" stroke="${glowColor}" stroke-width="2" opacity="0.24" transform="rotate(-8 800 400)"/>
      ${towers}
      <polygon points="0,720 1600,720 1600,900 0,900" fill="#05080d"/>
    `;
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 900" width="1600" height="900" role="img" aria-label="${escapeXml(location.name)}">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${skyTop}" />
      <stop offset="56%" stop-color="${skyMid}" />
      <stop offset="100%" stop-color="${moodColors.deep}" />
    </linearGradient>
    <radialGradient id="orb" cx="68%" cy="32%" r="42%">
      <stop offset="0%" stop-color="${glowColor}" stop-opacity="0.52" />
      <stop offset="55%" stop-color="${accent}" stop-opacity="0.16" />
      <stop offset="100%" stop-color="${moodColors.deep}" stop-opacity="0" />
    </radialGradient>
    <radialGradient id="windowGlow" cx="50%" cy="38%" r="60%">
      <stop offset="0%" stop-color="${glowColor}" stop-opacity="0.72" />
      <stop offset="100%" stop-color="${accent}" stop-opacity="0.06" />
    </radialGradient>
    <linearGradient id="beam" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="${glowColor}" stop-opacity="0.85" />
      <stop offset="100%" stop-color="${accent}" stop-opacity="0" />
    </linearGradient>
    <linearGradient id="beamLeft" x1="1" y1="0" x2="0" y2="0">
      <stop offset="0%" stop-color="${glowColor}" stop-opacity="0.7" />
      <stop offset="100%" stop-color="${accent}" stop-opacity="0" />
    </linearGradient>
    <radialGradient id="vignette" cx="50%" cy="46%" r="72%">
      <stop offset="48%" stop-color="#000000" stop-opacity="0" />
      <stop offset="100%" stop-color="#04060a" stop-opacity="0.78" />
    </radialGradient>
  </defs>
  <rect width="1600" height="900" fill="url(#sky)" />
  <rect width="1600" height="900" fill="url(#orb)" />
  ${stars}
  <ellipse cx="480" cy="610" rx="680" ry="110" fill="${accent}" opacity="0.12" />
  <ellipse cx="1180" cy="630" rx="560" ry="90" fill="${glowColor}" opacity="0.08" />
  ${architecture}
  <rect width="1600" height="900" fill="url(#vignette)" />
</svg>`;
}

const SKIN_TONES = ["#f0d2bc", "#dfbaa0", "#c69274", "#9e6b4f", "#f3dac8"];
const HAIR_TONES = ["#181c24", "#2e2426", "#463122", "#1d2738", "#61544e", "#2b1c2e"];

export function renderPortraitSvg(
  character: CharacterProfile,
  expression: Expression,
  transparent = false
): string {
  const seed = hashString(character.id + character.name);
  const accent = /^#[0-9a-fA-F]{6}$/.test(character.accentColor)
    ? character.accentColor
    : "#38bdf8";
  const skin = SKIN_TONES[seed % SKIN_TONES.length];
  const skinShadow = mixHex(skin, "#2d1a16", 0.22);
  const hair = HAIR_TONES[(seed >>> 2) % HAIR_TONES.length];
  const hairHighlight = mixHex(hair, accent, 0.34);
  const coat = mixHex("#101620", accent, 0.22);
  const coatShade = mixHex("#090d14", accent, 0.12);
  const hairStyle = seed % 3;

  let leftBrow = "M204 238 Q226 232 246 238";
  let rightBrow = "M274 238 Q294 232 316 238";
  let mouth = "M242 326 Q260 330 278 326";
  let eyeScaleY = "1";
  let pupilOffsetY = "0";
  let blushOpacity = "0.08";

  switch (expression) {
    case "warm":
      leftBrow = "M204 234 Q226 226 246 234";
      rightBrow = "M274 234 Q294 226 316 234";
      mouth = "M236 322 Q260 342 284 322";
      eyeScaleY = "0.86";
      blushOpacity = "0.26";
      break;
    case "tense":
      leftBrow = "M202 230 Q226 238 248 246";
      rightBrow = "M272 246 Q294 238 318 230";
      mouth = "M238 332 Q260 322 282 332";
      eyeScaleY = "0.84";
      pupilOffsetY = "1";
      break;
    case "shocked":
      leftBrow = "M204 220 Q226 208 246 222";
      rightBrow = "M274 222 Q294 208 316 220";
      mouth = "M247 322 Q260 348 273 322 Q260 314 247 322 Z";
      eyeScaleY = "1.22";
      pupilOffsetY = "-1";
      break;
    case "amused":
      leftBrow = "M204 235 Q226 228 246 235";
      rightBrow = "M274 228 Q294 220 316 230";
      mouth = "M236 326 Q262 338 286 318";
      eyeScaleY = "0.9";
      blushOpacity = "0.18";
      break;
    case "guarded":
      leftBrow = "M204 240 Q226 239 248 242";
      rightBrow = "M272 242 Q294 239 316 240";
      mouth = "M240 329 L276 325";
      eyeScaleY = "0.72";
      pupilOffsetY = "2";
      break;
    default:
      break;
  }

  const backHair =
    hairStyle === 0
      ? `<path d="M160 220 Q150 100 260 92 Q370 100 360 220 Q378 320 340 398 L180 398 Q142 320 160 220 Z" fill="${hair}" />`
      : hairStyle === 1
        ? `<path d="M166 228 Q164 98 260 96 Q356 98 354 228 Q358 292 336 318 L184 318 Q162 292 166 228 Z" fill="${hair}" />`
        : `<path d="M158 232 Q156 94 260 90 Q364 94 362 232 Q346 290 320 330 L200 330 Q174 290 158 232 Z" fill="${hair}" />`;

  const frontHair =
    hairStyle === 0
      ? `<path d="M174 218 Q190 144 268 148 Q320 152 346 218 Q330 184 296 184 Q264 166 226 190 Q196 188 174 218 Z" fill="${hair}" />
         <path d="M214 148 Q266 130 326 168" stroke="${hairHighlight}" stroke-width="6" fill="none" stroke-linecap="round" opacity="0.65"/>`
      : hairStyle === 1
        ? `<path d="M172 224 Q186 128 266 122 Q338 128 348 220 Q312 166 254 176 Q216 170 172 224 Z" fill="${hair}" />
           <path d="M196 168 Q254 128 312 152" stroke="${hairHighlight}" stroke-width="7" fill="none" stroke-linecap="round" opacity="0.58"/>`
        : `<path d="M168 230 Q188 122 260 118 Q334 122 352 228 Q324 176 286 168 Q248 190 212 166 Q190 186 168 230 Z" fill="${hair}" />
           <path d="M204 146 Q258 124 318 158" stroke="${hairHighlight}" stroke-width="5" fill="none" stroke-linecap="round" opacity="0.6"/>`;

  const backdrop = transparent
    ? ""
    : `<rect width="520" height="680" fill="url(#cardBg)" />
       <circle cx="260" cy="240" r="190" fill="url(#halo)" opacity="0.72" />
       <circle cx="260" cy="240" r="228" fill="none" stroke="${accent}" stroke-width="1.5" opacity="0.24" />
       <rect x="18" y="18" width="484" height="644" rx="22" fill="none" stroke="${accent}" stroke-width="1.5" opacity="0.26" />`;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 520 680" width="520" height="680" role="img" aria-label="${escapeXml(character.name)} (${expression})">
  <defs>
    <linearGradient id="cardBg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${mixHex("#111722", accent, 0.24)}" />
      <stop offset="65%" stop-color="#0b1018" />
      <stop offset="100%" stop-color="#070a0f" />
    </linearGradient>
    <radialGradient id="halo" cx="50%" cy="46%" r="54%">
      <stop offset="0%" stop-color="${accent}" stop-opacity="0.48" />
      <stop offset="70%" stop-color="${accent}" stop-opacity="0.08" />
      <stop offset="100%" stop-color="${accent}" stop-opacity="0" />
    </radialGradient>
    <linearGradient id="coatGrad" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${coat}" />
      <stop offset="100%" stop-color="${coatShade}" />
    </linearGradient>
    <linearGradient id="rimGlow" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="${accent}" stop-opacity="0.85" />
      <stop offset="100%" stop-color="#ffffff" stop-opacity="0.08" />
    </linearGradient>
    <filter id="softShadow" x="-15%" y="-15%" width="130%" height="130%">
      <feDropShadow dx="0" dy="10" stdDeviation="14" flood-color="#020408" flood-opacity="0.55" />
    </filter>
  </defs>
  ${backdrop}
  <g filter="${transparent ? "url(#softShadow)" : ""}">
    ${backHair}
    <!-- Shoulders / Coat -->
    <path d="M52 680 C70 508 148 446 214 428 L306 428 C372 446 450 508 468 680 Z" fill="url(#coatGrad)" />
    <path d="M180 434 L260 548 L340 434 L306 428 L260 470 L214 428 Z" fill="#17202e" />
    <!-- High stylized collar -->
    <path d="M172 456 L206 402 L260 474 L314 402 L348 456 L260 562 Z" fill="${mixHex(coat, "#000000", 0.25)}" stroke="${accent}" stroke-width="2" stroke-opacity="0.45" />
    <path d="M236 488 L260 520 L284 488" fill="none" stroke="${accent}" stroke-width="3" opacity="0.8" />
    <!-- Rim highlight on shoulder -->
    <path d="M74 676 C92 522 152 458 210 436" fill="none" stroke="url(#rimGlow)" stroke-width="4" opacity="0.65" />
    <!-- Neck -->
    <rect x="228" y="346" width="64" height="92" rx="18" fill="${skinShadow}" />
    <path d="M228 366 Q260 398 292 366 L292 406 L228 406 Z" fill="${skinShadow}" opacity="0.45" />
    <!-- Head -->
    <ellipse cx="176" cy="264" rx="14" ry="22" fill="${skinShadow}" />
    <ellipse cx="344" cy="264" rx="14" ry="22" fill="${skinShadow}" />
    <path d="M180 238 Q180 144 260 144 Q340 144 340 238 Q340 318 298 354 Q260 378 222 354 Q180 318 180 238 Z" fill="${skin}" />
    <!-- Face rim & cheeks -->
    <path d="M184 248 Q184 316 226 352" fill="none" stroke="${accent}" stroke-width="4" opacity="0.38" />
    <ellipse cx="218" cy="296" rx="22" ry="11" fill="#e11d48" opacity="${blushOpacity}" />
    <ellipse cx="302" cy="296" rx="22" ry="11" fill="#e11d48" opacity="${blushOpacity}" />
    <!-- Eyes -->
    <g transform="translate(226, 266) scale(1, ${eyeScaleY})">
      <ellipse cx="0" cy="0" rx="15" ry="10" fill="#f8fafc" />
      <circle cx="0" cy="${pupilOffsetY}" r="7.5" fill="${mixHex("#111827", accent, 0.38)}" />
      <circle cx="0" cy="${pupilOffsetY}" r="4" fill="#090d14" />
      <circle cx="3" cy="${Number(pupilOffsetY) - 3}" r="2.2" fill="#ffffff" />
      <path d="M-16 -2 Q0 -12 16 -2" fill="none" stroke="${hair}" stroke-width="3.5" stroke-linecap="round" />
    </g>
    <g transform="translate(294, 266) scale(1, ${eyeScaleY})">
      <ellipse cx="0" cy="0" rx="15" ry="10" fill="#f8fafc" />
      <circle cx="0" cy="${pupilOffsetY}" r="7.5" fill="${mixHex("#111827", accent, 0.38)}" />
      <circle cx="0" cy="${pupilOffsetY}" r="4" fill="#090d14" />
      <circle cx="3" cy="${Number(pupilOffsetY) - 3}" r="2.2" fill="#ffffff" />
      <path d="M-16 -2 Q0 -12 16 -2" fill="none" stroke="${hair}" stroke-width="3.5" stroke-linecap="round" />
    </g>
    <!-- Brows -->
    <path d="${leftBrow}" fill="none" stroke="${hair}" stroke-width="4.5" stroke-linecap="round" />
    <path d="${rightBrow}" fill="none" stroke="${hair}" stroke-width="4.5" stroke-linecap="round" />
    <!-- Nose -->
    <path d="M260 272 L255 301 Q260 306 266 302" fill="none" stroke="${skinShadow}" stroke-width="2.5" stroke-linecap="round" />
    <!-- Mouth -->
    <path d="${mouth}" fill="${expression === "shocked" ? "#4c1d24" : "none"}" stroke="#5b2c2d" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round" />
    ${frontHair}
  </g>
</svg>`;
}
