export type FXType =
  | 'explosion'
  | 'fire'
  | 'smoke'
  | 'magic'
  | 'rain'
  | 'sparks'
  | 'lightning'
  | 'instancing';

export type MagicElementType =
  | 'arcane'
  | 'portal'
  | 'shield'
  | 'beam'
  | 'blackhole'
  | 'phoenix'
  | 'frost'
  | 'eldritch';

export type EmitterType =
  | 'point'
  | 'sphere'
  | 'ring'
  | 'box'
  | 'line'
  | 'cone';

export type InstanceMeshType =
  | 'leaf'
  | 'woodChips'
  | 'stoneDebris'
  | 'grass'
  | 'metalShards'
  | 'ashFlakes';

export type BackdropMode = 'studio' | 'sky';

export type TexturePresetId =
  | 'billow'
  | 'flame'
  | 'wisp'
  | 'spark'
  | 'granular'
  | 'droplet';

export type BlendingMode = 'normal' | 'additive';

export type LightingPresetId =
  | 'studio'
  | 'golden'
  | 'storm'
  | 'noir'
  | 'pyro';

export type InspectorTab = 'physics' | 'fields' | 'look' | 'lighting' | 'render';

export type RenderPassMode = 'composite' | 'isolatedAlpha' | 'isolatedBlack' | 'matte';

export type RenderResolutionId = '720p' | '1080p' | '2k' | '4k' | 'square1k' | 'square2k';

export interface RenderResolutionPreset {
  id: RenderResolutionId;
  label: string;
  tag: string;
  width: number;
  height: number;
}

export const RENDER_RESOLUTIONS: RenderResolutionPreset[] = [
  { id: '720p', label: 'HD 720p', tag: '1280×720', width: 1280, height: 720 },
  { id: '1080p', label: 'Full HD', tag: '1920×1080', width: 1920, height: 1080 },
  { id: '2k', label: '2K DCI', tag: '2048×1080', width: 2048, height: 1080 },
  { id: '4k', label: '4K UHD', tag: '3840×2160', width: 3840, height: 2160 },
  { id: 'square1k', label: 'Square 1K', tag: '1024×1024', width: 1024, height: 1024 },
  { id: 'square2k', label: 'Square 2K', tag: '2048×2048', width: 2048, height: 2048 },
];

export const RENDER_PASS_OPTIONS: Array<{
  id: RenderPassMode;
  label: string;
  subtitle: string;
}> = [
  { id: 'composite', label: 'Composite', subtitle: 'Full stage, sky & FX' },
  { id: 'isolatedAlpha', label: 'Isolated Alpha', subtitle: 'FX only on transparent PNG' },
  { id: 'isolatedBlack', label: 'Isolated Black', subtitle: 'FX only on pure black' },
  { id: 'matte', label: 'Alpha Matte', subtitle: 'Grayscale density mask' },
];

export interface PhysicsParams {
  gravity: number;       // -16 to +4 m/s^2
  timeScale: number;     // 0.05 to 2.5
  drag: number;          // 0 to 2.0
  buoyancy: number;      // lift / flame height / bounce / bolt chaos
  density: number;       // 0.25 to 2.0
  particleSize: number;  // 0.35 to 2.2
}

export interface EmitterParams {
  type: EmitterType;
  scale: number;         // 0.4 to 2.4
  showGizmo: boolean;
}

export interface ElementColorParams {
  coreColor: string;     // Hot core / highlight / main bolt
  midColor: string;      // Mid flame / primary body / arc plasma
  outerColor: string;    // Smoke shell / shadow / outer tint
  intensity: number;     // 0.4 to 2.4
}

export interface FieldParams {
  windStrength: number;  // 0 to 14
  windAngle: number;     // 0 to 360 deg
  turbulence: number;    // 0 to 10
  turbFrequency: number; // 0.2 to 3.0
  vortex: number;        // -10 to +10
  radialForce: number;   // -12 to +12
  showVectors: boolean;
}

export interface LightingParams {
  preset: LightingPresetId;
  backdropMode: BackdropMode;
  timeOfDay: number;     // 0 to 24 hours
  keyIntensity: number;  // 0.2 to 4.5
  keyAzimuth: number;    // 0 to 360 deg
  keyElevation: number;  // 5 to 85 deg
  keyColor: string;
  rimColor: string;
  exposure: number;      // 0.5 to 2.0
  haze: number;          // 0 to 1.0
}

export interface TextureParams {
  preset: TexturePresetId;
  softness: number;      // 0.1 to 1.0
  detail: number;        // 0.0 to 1.0
  contrast: number;      // 0.4 to 2.0
  blending: BlendingMode;
}

export interface FXParams {
  physics: PhysicsParams;
  emitter: EmitterParams;
  colors: ElementColorParams;
  fields: FieldParams;
  lighting: LightingParams;
  textures: TextureParams;
  instanceType: InstanceMeshType;
  magicElement: MagicElementType;
}

export interface FXMeta {
  id: FXType;
  label: string;
  actionLabel: string;
  buoyancyLabel: string;
  densityLabel: string;
  sizeLabel: string;
  coreColorLabel: string;
  midColorLabel: string;
  outerColorLabel: string;
  isVolumetric: boolean;
  cameraPos: [number, number, number];
  cameraTarget: [number, number, number];
}

export const EMITTER_OPTIONS: Array<{
  id: EmitterType;
  label: string;
  subtitle: string;
}> = [
  { id: 'point', label: 'Point Nozzle', subtitle: 'Focused central source' },
  { id: 'sphere', label: 'Sphere Volume', subtitle: '3D spherical origin' },
  { id: 'ring', label: 'Torus Ring', subtitle: 'Annular perimeter ring' },
  { id: 'box', label: 'Box Area', subtitle: 'Wide rectangular bed' },
  { id: 'line', label: 'Linear Bar', subtitle: 'Extended wall / rail' },
  { id: 'cone', label: 'Cone Jet', subtitle: 'Flared directional jet' },
];

export const INSTANCE_MESH_OPTIONS: Array<{
  id: InstanceMeshType;
  label: string;
  subtitle: string;
}> = [
  { id: 'leaf', label: 'Autumn Leaf', subtitle: 'Light aerodynamic flutter' },
  { id: 'woodChips', label: 'Wood Chips', subtitle: 'Splintered timber chunks' },
  { id: 'stoneDebris', label: 'Stone Debris', subtitle: 'Heavy granite rubble' },
  { id: 'grass', label: 'Grass Pieces', subtitle: 'Tapered wind-blown blades' },
  { id: 'metalShards', label: 'Metal Shards', subtitle: 'Reflective alloy fragments' },
  { id: 'ashFlakes', label: 'Ash Flakes', subtitle: 'Buoyant charred embers' },
];

export const MAGIC_ELEMENT_OPTIONS: Array<{
  id: MagicElementType;
  label: string;
  subtitle: string;
  coreColor: string;
  midColor: string;
  outerColor: string;
}> = [
  {
    id: 'arcane',
    label: 'Arcane Vortex',
    subtitle: 'Rune sigils & astral helix',
    coreColor: '#f5dcff',
    midColor: '#a855f7',
    outerColor: '#38bdf8',
  },
  {
    id: 'portal',
    label: 'Mystic Portal',
    subtitle: 'Vertical ring & spark vortex',
    coreColor: '#ffe299',
    midColor: '#f97316',
    outerColor: '#b45309',
  },
  {
    id: 'shield',
    label: 'Rune Barrier',
    subtitle: 'Hexagonal arcane force dome',
    coreColor: '#ccf7ff',
    midColor: '#22d3ee',
    outerColor: '#2563eb',
  },
  {
    id: 'beam',
    label: 'Astral Pillar',
    subtitle: 'Orbital summoning light beam',
    coreColor: '#fff0b8',
    midColor: '#f59e0b',
    outerColor: '#ea580c',
  },
  {
    id: 'blackhole',
    label: 'Void Singularity',
    subtitle: 'Dark core & accretion disk',
    coreColor: '#f3d1ff',
    midColor: '#9333ea',
    outerColor: '#ec4899',
  },
  {
    id: 'phoenix',
    label: 'Phoenix Aura',
    subtitle: 'Soaring flame-magic plumage',
    coreColor: '#ffd966',
    midColor: '#f97316',
    outerColor: '#dc2626',
  },
  {
    id: 'frost',
    label: 'Frost Nova',
    subtitle: 'Ice crystal crown & blizzard',
    coreColor: '#e0f7ff',
    midColor: '#38bdf8',
    outerColor: '#1d4ed8',
  },
  {
    id: 'eldritch',
    label: 'Eldritch Rift',
    subtitle: 'Pentagram seal & jade wisps',
    coreColor: '#d1fae5',
    midColor: '#10b981',
    outerColor: '#0f766e',
  },
];

export interface ColorPalettePreset {
  id: string;
  label: string;
  coreColor: string;
  midColor: string;
  outerColor: string;
}

export const COLOR_PALETTE_PRESETS: Record<FXType, ColorPalettePreset[]> = {
  explosion: [
    { id: 'pyro', label: 'Fuel Blast', coreColor: '#ffbe42', midColor: '#d94b0e', outerColor: '#3d2a20' },
    { id: 'plasma', label: 'Plasma Nova', coreColor: '#8cd9ff', midColor: '#2685e6', outerColor: '#1f232e' },
    { id: 'wildfire', label: 'Chemical Green', coreColor: '#c7f578', midColor: '#3ec732', outerColor: '#242b21' },
    { id: 'inferno', label: 'Crimson Det', coreColor: '#ffad78', midColor: '#cf2528', outerColor: '#36221e' },
  ],
  fire: [
    { id: 'natural', label: 'Golden Flame', coreColor: '#ffd04d', midColor: '#e8520c', outerColor: '#4a1808' },
    { id: 'methane', label: 'Gas Blue', coreColor: '#9be7ff', midColor: '#248bff', outerColor: '#192238' },
    { id: 'arcane', label: 'Violet Blaze', coreColor: '#f0b8ff', midColor: '#a82bff', outerColor: '#261433' },
    { id: 'copper', label: 'Emerald Fire', coreColor: '#b8ff9e', midColor: '#2be058', outerColor: '#152b1c' },
  ],
  smoke: [
    { id: 'silky', label: 'Vapor Grey', coreColor: '#dcdcd8', midColor: '#8d8e90', outerColor: '#2b2b2d' },
    { id: 'diesel', label: 'Oil Soot', coreColor: '#78726d', midColor: '#3d3835', outerColor: '#161413' },
    { id: 'signal', label: 'Amber Flare', coreColor: '#f5cfa0', midColor: '#cc742d', outerColor: '#4a2916' },
    { id: 'toxic', label: 'Sulfur Mist', coreColor: '#cfe09c', midColor: '#6f9642', outerColor: '#26331b' },
  ],
  magic: [
    { id: 'arcane', label: 'Arcane Violet', coreColor: '#f5dcff', midColor: '#a855f7', outerColor: '#38bdf8' },
    { id: 'portal', label: 'Sling Ring Gold', coreColor: '#ffe299', midColor: '#f97316', outerColor: '#b45309' },
    { id: 'frost', label: 'Glacial Cyan', coreColor: '#ccf7ff', midColor: '#22d3ee', outerColor: '#2563eb' },
    { id: 'eldritch', label: 'Eldritch Jade', coreColor: '#d1fae5', midColor: '#10b981', outerColor: '#0f766e' },
  ],
  rain: [
    { id: 'storm', label: 'Silver Rain', coreColor: '#e3f1ff', midColor: '#8dbce6', outerColor: '#456a8f' },
    { id: 'neon', label: 'Cyan Drizzle', coreColor: '#d9ffff', midColor: '#38d9ff', outerColor: '#196280' },
    { id: 'amber', label: 'Golden Shower', coreColor: '#fff2cc', midColor: '#f0b654', outerColor: '#755320' },
    { id: 'acid', label: 'Acid Rain', coreColor: '#e8ffd1', midColor: '#7ee645', outerColor: '#2f5e1c' },
  ],
  sparks: [
    { id: 'weld', label: 'Molten Steel', coreColor: '#fff9e0', midColor: '#ff8a1f', outerColor: '#b82504' },
    { id: 'electric', label: 'Arc Cyan', coreColor: '#f0ffff', midColor: '#38c7ff', outerColor: '#1748b8' },
    { id: 'magnesium', label: 'White Flash', coreColor: '#ffffff', midColor: '#cce8ff', outerColor: '#5c82b8' },
    { id: 'ruby', label: 'Crimson Sparks', coreColor: '#ffe8ee', midColor: '#ff2b5c', outerColor: '#8c0d24' },
  ],
  lightning: [
    { id: 'storm', label: 'Storm Violet', coreColor: '#ffffff', midColor: '#7db8ff', outerColor: '#6a40ff' },
    { id: 'tesla', label: 'Tesla Cyan', coreColor: '#f5ffff', midColor: '#2ee6ff', outerColor: '#0e66cc' },
    { id: 'crimson', label: 'Red Sprite', coreColor: '#fff0f2', midColor: '#ff3b5c', outerColor: '#991232' },
    { id: 'solar', label: 'Golden Bolt', coreColor: '#fffbe6', midColor: '#ffc238', outerColor: '#cc5200' },
  ],
  instancing: [
    { id: 'natural', label: 'Natural Tint', coreColor: '#ffffff', midColor: '#f0c48a', outerColor: '#8c6b4a' },
    { id: 'autumn', label: 'Autumn Gold', coreColor: '#ffb84d', midColor: '#d95324', outerColor: '#7a2614' },
    { id: 'emerald', label: 'Forest Lush', coreColor: '#a3e65c', midColor: '#489932', outerColor: '#1f4d1a' },
    { id: 'frost', label: 'Arctic Frost', coreColor: '#e8f7ff', midColor: '#8cc7eb', outerColor: '#3c678a' },
  ],
};

export interface TimeOfDayPreset {
  id: string;
  label: string;
  hour: number;
}

export const TOD_PRESETS: TimeOfDayPreset[] = [
  { id: 'dawn', label: 'Dawn', hour: 6.1 },
  { id: 'morning', label: 'Morning', hour: 9.5 },
  { id: 'noon', label: 'Midday', hour: 13.0 },
  { id: 'golden', label: 'Golden Hour', hour: 17.6 },
  { id: 'dusk', label: 'Dusk', hour: 19.2 },
  { id: 'night', label: 'Night', hour: 22.8 },
];

export const FX_LIST: FXMeta[] = [
  {
    id: 'explosion',
    label: 'Explosion',
    actionLabel: 'Detonate',
    buoyancyLabel: 'Thermal Lift',
    densityLabel: 'Pyro Density',
    sizeLabel: 'Blast Scale',
    coreColorLabel: 'Core Flash',
    midColorLabel: 'Fireball Heat',
    outerColorLabel: 'Soot Smoke',
    isVolumetric: false,
    cameraPos: [6.8, 3.9, 9.2],
    cameraTarget: [0.85, 2.5, 0],
  },
  {
    id: 'fire',
    label: 'Fire',
    actionLabel: 'Flare Up',
    buoyancyLabel: 'Flame Height',
    densityLabel: 'Fuel Density',
    sizeLabel: 'Flame Width',
    coreColorLabel: 'Flame Core',
    midColorLabel: 'Body Flame',
    outerColorLabel: 'Tip Smoke',
    isVolumetric: false,
    cameraPos: [5.6, 3.1, 7.6],
    cameraTarget: [0.75, 2.1, 0],
  },
  {
    id: 'smoke',
    label: 'Smoke',
    actionLabel: 'Burst Plume',
    buoyancyLabel: 'Buoyancy',
    densityLabel: 'Volume Density',
    sizeLabel: 'Plume Width',
    coreColorLabel: 'Lit Vapor',
    midColorLabel: 'Body Smoke',
    outerColorLabel: 'Deep Shadow',
    isVolumetric: false,
    cameraPos: [6.6, 3.9, 9.0],
    cameraTarget: [0.85, 2.6, 0],
  },
  {
    id: 'magic',
    label: 'Magic',
    actionLabel: 'Cast Spell',
    buoyancyLabel: 'Arcane Lift',
    densityLabel: 'Mana Density',
    sizeLabel: 'Sigil & Wisp Scale',
    coreColorLabel: 'Core Starlight',
    midColorLabel: 'Arcane Energy',
    outerColorLabel: 'Aura Shimmer',
    isVolumetric: false,
    cameraPos: [6.4, 3.8, 8.2],
    cameraTarget: [0.8, 2.2, 0],
  },
  {
    id: 'rain',
    label: 'Rain',
    actionLabel: 'Squall Gust',
    buoyancyLabel: 'Splash Bounce',
    densityLabel: 'Rainfall Rate',
    sizeLabel: 'Streak Length',
    coreColorLabel: 'Highlight',
    midColorLabel: 'Rain Streak',
    outerColorLabel: 'Mist Tint',
    isVolumetric: false,
    cameraPos: [7.2, 3.4, 8.6],
    cameraTarget: [0.85, 1.7, 0],
  },
  {
    id: 'sparks',
    label: 'Sparks',
    actionLabel: 'Spark Burst',
    buoyancyLabel: 'Floor Bounce',
    densityLabel: 'Spark Rate',
    sizeLabel: 'Streak Length',
    coreColorLabel: 'Hot Tip',
    midColorLabel: 'Mid Trail',
    outerColorLabel: 'Cool Tail',
    isVolumetric: false,
    cameraPos: [6.2, 3.1, 7.8],
    cameraTarget: [0.8, 1.6, 0],
  },
  {
    id: 'lightning',
    label: 'Lightning',
    actionLabel: 'Strike Bolt',
    buoyancyLabel: 'Arc Jitter',
    densityLabel: 'Branch Count',
    sizeLabel: 'Bolt Width',
    coreColorLabel: 'Arc Core',
    midColorLabel: 'Plasma Glow',
    outerColorLabel: 'Ozone Flash',
    isVolumetric: false,
    cameraPos: [6.8, 3.6, 8.8],
    cameraTarget: [0.85, 2.7, 0],
  },
  {
    id: 'instancing',
    label: 'Instancing',
    actionLabel: 'Scatter Burst',
    buoyancyLabel: 'Lift / Bounce',
    densityLabel: 'Instance Count',
    sizeLabel: 'Instance Scale',
    coreColorLabel: 'Primary Tint',
    midColorLabel: 'Mid Variation',
    outerColorLabel: 'Dust Accent',
    isVolumetric: false,
    cameraPos: [6.8, 3.6, 8.4],
    cameraTarget: [0.85, 1.85, 0],
  },
];

export interface LightingPresetConfig {
  id: LightingPresetId;
  label: string;
  keyIntensity: number;
  keyAzimuth: number;
  keyElevation: number;
  keyColor: string;
  rimColor: string;
  hemiSky: string;
  hemiGround: string;
  bgColor: string;
  exposure: number;
  haze: number;
}

export const LIGHTING_PRESETS: Record<LightingPresetId, LightingPresetConfig> = {
  studio: {
    id: 'studio',
    label: 'Studio Neutral',
    keyIntensity: 2.6,
    keyAzimuth: 42,
    keyElevation: 52,
    keyColor: '#fff1dc',
    rimColor: '#7eb8ff',
    hemiSky: '#a8c2e0',
    hemiGround: '#242730',
    bgColor: '#090b10',
    exposure: 1.12,
    haze: 0.22,
  },
  golden: {
    id: 'golden',
    label: 'Golden Hour',
    keyIntensity: 3.1,
    keyAzimuth: 24,
    keyElevation: 24,
    keyColor: '#ffc478',
    rimColor: '#ff9d4d',
    hemiSky: '#b59d84',
    hemiGround: '#332419',
    bgColor: '#0e0c0b',
    exposure: 1.18,
    haze: 0.28,
  },
  storm: {
    id: 'storm',
    label: 'Storm Overcast',
    keyIntensity: 1.85,
    keyAzimuth: 68,
    keyElevation: 62,
    keyColor: '#cce0f5',
    rimColor: '#6ca6d4',
    hemiSky: '#7b97b3',
    hemiGround: '#1b2029',
    bgColor: '#0a0f16',
    exposure: 1.08,
    haze: 0.42,
  },
  noir: {
    id: 'noir',
    label: 'Noir Rim',
    keyIntensity: 2.25,
    keyAzimuth: 142,
    keyElevation: 38,
    keyColor: '#f0f0ee',
    rimColor: '#c6c8cc',
    hemiSky: '#47494e',
    hemiGround: '#0b0b0d',
    bgColor: '#050608',
    exposure: 1.08,
    haze: 0.16,
  },
  pyro: {
    id: 'pyro',
    label: 'Pyro Stage',
    keyIntensity: 1.85,
    keyAzimuth: 48,
    keyElevation: 46,
    keyColor: '#ffdbb3',
    rimColor: '#ff8a3d',
    hemiSky: '#586980',
    hemiGround: '#261710',
    bgColor: '#08090d',
    exposure: 1.2,
    haze: 0.18,
  },
};

export const TEXTURE_PRESETS: Array<{ id: TexturePresetId; label: string }> = [
  { id: 'billow', label: 'Pyro Billow' },
  { id: 'flame', label: 'Flame Tongue' },
  { id: 'wisp', label: 'Silky Wisp' },
  { id: 'spark', label: 'Hot Ember' },
  { id: 'granular', label: 'Stardust Grit' },
  { id: 'droplet', label: 'Water Drop' },
];

export interface SkyAtmosphereState {
  zenithColor: string;
  horizonColor: string;
  groundColor: string;
  sunColor: string;
  rimColor: string;
  sunElevationDeg: number;
  sunAzimuthDeg: number;
  sunIntensity: number;
  starVisibility: number;
  exposure: number;
}

export function evaluateTimeOfDay(hour: number): SkyAtmosphereState {
  const h = ((hour % 24) + 24) % 24;
  const sunPhase = ((h - 6.0) / 13.0) * Math.PI;
  const rawElev = Math.sin(sunPhase) * 72;
  const sunAzimuthDeg = (65 + ((h - 6.0) / 13.0) * 190 + 360) % 360;

  if (h >= 5.2 && h < 7.3) {
    const t = (h - 5.2) / 2.1;
    return {
      zenithColor: lerpHex('#0c152e', '#295794', t),
      horizonColor: lerpHex('#4f3142', '#f2a16b', t),
      groundColor: '#1d1c22',
      sunColor: lerpHex('#ff844b', '#ffd09c', t),
      rimColor: '#7ea8e0',
      sunElevationDeg: Math.max(6, rawElev),
      sunAzimuthDeg,
      sunIntensity: 1.4 + t * 1.5,
      starVisibility: Math.max(0, 1 - t * 1.4),
      exposure: 1.05 + t * 0.1,
    };
  }
  if (h >= 7.3 && h < 16.4) {
    const noonFactor = 1 - Math.abs(h - 12.2) / 5.0;
    return {
      zenithColor: lerpHex('#245a9e', '#1b4f96', noonFactor),
      horizonColor: lerpHex('#9cc0df', '#b8d7f0', noonFactor),
      groundColor: '#2a3038',
      sunColor: lerpHex('#ffe9cc', '#fff8ed', noonFactor),
      rimColor: '#8ec2ff',
      sunElevationDeg: Math.max(18, rawElev),
      sunAzimuthDeg,
      sunIntensity: 2.7 + noonFactor * 0.9,
      starVisibility: 0,
      exposure: 1.12,
    };
  }
  if (h >= 16.4 && h < 18.7) {
    const t = (h - 16.4) / 2.3;
    return {
      zenithColor: lerpHex('#21518c', '#18244a', t),
      horizonColor: lerpHex('#d8a882', '#eb6f38', t),
      groundColor: '#261e1a',
      sunColor: lerpHex('#ffd294', '#ff7b3b', t),
      rimColor: '#7a9be0',
      sunElevationDeg: Math.max(6, rawElev),
      sunAzimuthDeg,
      sunIntensity: 3.1 - t * 1.1,
      starVisibility: Math.max(0, (t - 0.65) * 1.6),
      exposure: 1.16 - t * 0.06,
    };
  }
  if (h >= 18.7 && h < 20.6) {
    const t = (h - 18.7) / 1.9;
    return {
      zenithColor: lerpHex('#151e3d', '#060a17', t),
      horizonColor: lerpHex('#a84d3e', '#16233d', t),
      groundColor: '#13161f',
      sunColor: lerpHex('#ff844d', '#8fb6eb', t),
      rimColor: '#5c85c4',
      sunElevationDeg: 10 + t * 18,
      sunAzimuthDeg,
      sunIntensity: 1.8 - t * 0.7,
      starVisibility: Math.min(1, 0.35 + t * 0.65),
      exposure: 1.06,
    };
  }

  return {
    zenithColor: '#040712',
    horizonColor: '#0e192e',
    groundColor: '#0b0e16',
    sunColor: '#9fc0eb',
    rimColor: '#4c75b3',
    sunElevationDeg: 38,
    sunAzimuthDeg: 215,
    sunIntensity: 1.15,
    starVisibility: 1.0,
    exposure: 1.05,
  };
}

function lerpHex(a: string, b: string, t: number): string {
  const c = Math.max(0, Math.min(1, t));
  const ah = parseInt(a.slice(1), 16);
  const bh = parseInt(b.slice(1), 16);
  const ar = (ah >> 16) & 255;
  const ag = (ah >> 8) & 255;
  const ab = ah & 255;
  const br = (bh >> 16) & 255;
  const bg = (bh >> 8) & 255;
  const bb = bh & 255;
  const rr = Math.round(ar + (br - ar) * c);
  const rg = Math.round(ag + (bg - ag) * c);
  const rb = Math.round(ab + (bb - ab) * c);
  return `#${((1 << 24) | (rr << 16) | (rg << 8) | rb).toString(16).slice(1)}`;
}

export function formatTimeOfDay(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  const hh = Math.floor(h);
  const mm = Math.floor((h - hh) * 60);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function getDefaultParamsForFX(fx: FXType): FXParams {
  const baseLighting = (
    presetId: LightingPresetId,
    backdropMode: BackdropMode = 'studio',
    timeOfDay = 17.6
  ): LightingParams => {
    const p = LIGHTING_PRESETS[presetId];
    if (backdropMode === 'sky') {
      const sky = evaluateTimeOfDay(timeOfDay);
      return {
        preset: p.id,
        backdropMode,
        timeOfDay,
        keyIntensity: Number(sky.sunIntensity.toFixed(1)),
        keyAzimuth: Math.round(sky.sunAzimuthDeg),
        keyElevation: Math.round(sky.sunElevationDeg),
        keyColor: sky.sunColor,
        rimColor: sky.rimColor,
        exposure: Number(sky.exposure.toFixed(2)),
        haze: p.haze,
      };
    }
    return {
      preset: p.id,
      backdropMode,
      timeOfDay,
      keyIntensity: p.keyIntensity,
      keyAzimuth: p.keyAzimuth,
      keyElevation: p.keyElevation,
      keyColor: p.keyColor,
      rimColor: p.rimColor,
      exposure: p.exposure,
      haze: p.haze,
    };
  };

  const defaultPal = COLOR_PALETTE_PRESETS[fx][0];
  const baseColors = (intensity = 1.25): ElementColorParams => ({
    coreColor: defaultPal.coreColor,
    midColor: defaultPal.midColor,
    outerColor: defaultPal.outerColor,
    intensity,
  });

  switch (fx) {
    case 'explosion':
      return {
        physics: {
          gravity: -9.8,
          timeScale: 1.0,
          drag: 0.68,
          buoyancy: 3.6,
          density: 1.35,
          particleSize: 1.2,
        },
        emitter: { type: 'point', scale: 1.0, showGizmo: false },
        colors: baseColors(1.06),
        fields: {
          windStrength: 0.7,
          windAngle: 35,
          turbulence: 3.9,
          turbFrequency: 1.15,
          vortex: 0.8,
          radialForce: 0,
          showVectors: false,
        },
        lighting: baseLighting('pyro', 'studio', 17.6),
        textures: {
          preset: 'billow',
          softness: 0.58,
          detail: 0.82,
          contrast: 1.12,
          blending: 'normal',
        },
        instanceType: 'stoneDebris',
        magicElement: 'arcane',
      };

    case 'fire':
      return {
        physics: {
          gravity: -1.5,
          timeScale: 1.0,
          drag: 0.45,
          buoyancy: 3.8,
          density: 1.25,
          particleSize: 1.1,
        },
        emitter: { type: 'point', scale: 1.0, showGizmo: false },
        colors: baseColors(1.04),
        fields: {
          windStrength: 1.1,
          windAngle: 25,
          turbulence: 4.2,
          turbFrequency: 1.25,
          vortex: 1.4,
          radialForce: 0,
          showVectors: false,
        },
        lighting: baseLighting('pyro', 'studio', 22.8),
        textures: {
          preset: 'flame',
          softness: 0.56,
          detail: 0.88,
          contrast: 1.15,
          blending: 'normal',
        },
        instanceType: 'ashFlakes',
        magicElement: 'arcane',
      };

    case 'smoke':
      return {
        physics: {
          gravity: -0.35,
          timeScale: 1.0,
          drag: 0.68,
          buoyancy: 2.35,
          density: 1.28,
          particleSize: 1.22,
        },
        emitter: { type: 'point', scale: 1.0, showGizmo: false },
        colors: baseColors(1.02),
        fields: {
          windStrength: 2.4,
          windAngle: 20,
          turbulence: 4.2,
          turbFrequency: 1.02,
          vortex: 1.75,
          radialForce: 0,
          showVectors: false,
        },
        lighting: baseLighting('noir', 'studio', 19.2),
        textures: {
          preset: 'wisp',
          softness: 0.8,
          detail: 0.82,
          contrast: 1.04,
          blending: 'normal',
        },
        instanceType: 'ashFlakes',
        magicElement: 'arcane',
      };

    case 'magic':
      return {
        physics: {
          gravity: -0.6,
          timeScale: 1.0,
          drag: 0.42,
          buoyancy: 2.4,
          density: 1.25,
          particleSize: 1.15,
        },
        emitter: { type: 'ring', scale: 1.0, showGizmo: false },
        colors: baseColors(1.4),
        fields: {
          windStrength: 0.6,
          windAngle: 30,
          turbulence: 2.6,
          turbFrequency: 1.05,
          vortex: 3.4,
          radialForce: -0.6,
          showVectors: false,
        },
        lighting: baseLighting('noir', 'studio', 22.8),
        textures: {
          preset: 'spark',
          softness: 0.48,
          detail: 0.78,
          contrast: 1.38,
          blending: 'additive',
        },
        instanceType: 'metalShards',
        magicElement: 'arcane',
      };

    case 'rain':
      return {
        physics: {
          gravity: -14.0,
          timeScale: 1.0,
          drag: 0.15,
          buoyancy: 1.0,
          density: 1.25,
          particleSize: 1.0,
        },
        emitter: { type: 'box', scale: 1.4, showGizmo: false },
        colors: baseColors(1.15),
        fields: {
          windStrength: 3.4,
          windAngle: 55,
          turbulence: 1.2,
          turbFrequency: 1.0,
          vortex: 0.0,
          radialForce: 0,
          showVectors: false,
        },
        lighting: baseLighting('storm', 'studio', 19.2),
        textures: {
          preset: 'droplet',
          softness: 0.45,
          detail: 0.35,
          contrast: 1.25,
          blending: 'additive',
        },
        instanceType: 'leaf',
        magicElement: 'arcane',
      };

    case 'sparks':
      return {
        physics: {
          gravity: -11.5,
          timeScale: 1.0,
          drag: 0.32,
          buoyancy: 0.55,
          density: 1.3,
          particleSize: 1.15,
        },
        emitter: { type: 'point', scale: 1.0, showGizmo: false },
        colors: baseColors(1.35),
        fields: {
          windStrength: 1.4,
          windAngle: 25,
          turbulence: 2.2,
          turbFrequency: 1.2,
          vortex: 0.4,
          radialForce: 0,
          showVectors: false,
        },
        lighting: baseLighting('noir', 'studio', 22.8),
        textures: {
          preset: 'spark',
          softness: 0.4,
          detail: 0.6,
          contrast: 1.5,
          blending: 'additive',
        },
        instanceType: 'metalShards',
        magicElement: 'arcane',
      };

    case 'lightning':
      return {
        physics: {
          gravity: -9.8,
          timeScale: 1.0,
          drag: 0.25,
          buoyancy: 1.65,
          density: 1.25,
          particleSize: 1.1,
        },
        emitter: { type: 'point', scale: 1.0, showGizmo: false },
        colors: baseColors(1.55),
        fields: {
          windStrength: 0.8,
          windAngle: 35,
          turbulence: 2.8,
          turbFrequency: 1.35,
          vortex: 0.4,
          radialForce: 0,
          showVectors: false,
        },
        lighting: baseLighting('storm', 'studio', 22.8),
        textures: {
          preset: 'spark',
          softness: 0.42,
          detail: 0.65,
          contrast: 1.5,
          blending: 'additive',
        },
        instanceType: 'metalShards',
        magicElement: 'arcane',
      };

    case 'instancing':
      return {
        physics: {
          gravity: -5.4,
          timeScale: 1.0,
          drag: 0.65,
          buoyancy: 1.15,
          density: 1.25,
          particleSize: 1.1,
        },
        emitter: { type: 'ring', scale: 1.0, showGizmo: false },
        colors: baseColors(1.0),
        fields: {
          windStrength: 3.6,
          windAngle: 30,
          turbulence: 3.8,
          turbFrequency: 0.95,
          vortex: 2.2,
          radialForce: 0,
          showVectors: false,
        },
        lighting: baseLighting('golden', 'sky', 16.8),
        textures: {
          preset: 'granular',
          softness: 0.55,
          detail: 0.72,
          contrast: 1.15,
          blending: 'normal',
        },
        instanceType: 'leaf',
        magicElement: 'arcane',
      };
  }
}
