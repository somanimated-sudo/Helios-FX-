import * as THREE from 'three';
import { fbm2D } from './noise';
import { TextureParams, TexturePresetId } from './types';

export interface GeneratedParticleTexture {
  texture: THREE.CanvasTexture;
  previewDataUrl: string;
}

export function generateParticleTexture(params: TextureParams): GeneratedParticleTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const imgData = ctx.createImageData(size, size);
  const data = imgData.data;

  const { preset, softness, detail, contrast } = params;
  const half = size * 0.5;
  const edgeExp = 0.55 + softness * 2.2;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = (x - half) / half; // -1 to 1
      const ny = (y - half) / half;
      const r = Math.sqrt(nx * nx + ny * ny);

      let alpha = 0;
      let lum = 1.0;

      if (r < 1.0) {
        const radialFalloff = Math.pow(Math.max(0, 1.0 - r), edgeExp);
        // Domain-warped FBM for organic turbulent edges
        const warpX = fbm2D(nx * 2.4 + 3.1, ny * 2.4 + 1.7, 3) - 0.5;
        const warpY = fbm2D(nx * 2.4 - 4.3, ny * 2.4 + 6.2, 3) - 0.5;
        const fbmWarped = fbm2D((nx + warpX * 0.9) * 3.2 + 5.2, (ny + warpY * 0.9) * 3.2 + 2.4, 4);
        const fbmFine = fbm2D((nx + warpX * 0.45) * 7.5 + 11.3, (ny + warpY * 0.45) * 7.5 - 5.2, 3);

        switch (preset) {
          case 'billow': {
            // Cauliflower pyroclastic cluster with crisp fractal lobes
            const l1 = Math.max(0, 1 - Math.hypot(nx - 0.18, ny + 0.14) * 1.38);
            const l2 = Math.max(0, 1 - Math.hypot(nx + 0.24, ny - 0.06) * 1.42);
            const l3 = Math.max(0, 1 - Math.hypot(nx - 0.02, ny - 0.24) * 1.42);
            const l4 = Math.max(0, 1 - Math.hypot(nx + 0.12, ny + 0.26) * 1.52);
            const l5 = Math.max(0, 1 - Math.hypot(nx - 0.28, ny - 0.14) * 1.55);
            const cluster = Math.min(1, radialFalloff * 0.65 + (l1 + l2 + l3 + l4 + l5) * 0.34);
            const cauli = Math.pow(fbmWarped * 0.6 + fbmFine * 0.4, 0.85);
            const carved = cluster * (1.0 - detail * 0.72 + cauli * detail * 1.25);
            const crispEdge = Math.min(1, Math.max(0, (carved - 0.14 * (1 - softness)) * 1.45));
            alpha = crispEdge * Math.pow(Math.max(0, 1 - r), 0.55);
            // Deep cauliflower crevasse shading
            const shade = 0.45 + cauli * 0.5 + (-nx * 0.14 - ny * 0.24) * 0.32;
            lum = Math.min(1, Math.max(0.24, shade));
            break;
          }

          case 'flame': {
            // Sinuous tapered flame tongue with curved luminous ribbon filaments
            const sway = Math.sin(ny * 3.4 + 0.6) * 0.22 * (1.0 - ny * 0.5);
            const fx = (nx - sway) * (1.2 + Math.max(0, -ny) * 1.35);
            const fy = (ny + 0.1) * 0.96;
            const flameDist = Math.hypot(fx * 1.15, fy);
            const flameEnv = Math.pow(Math.max(0, 1.0 - flameDist), 0.6 + softness * 1.3);
            const ribbonNoise = fbm2D(fx * 3.6 + warpX * 1.2 + 2.1, fy * 2.2 - 3.4, 4);
            const ridge = 1.0 - Math.abs(ribbonNoise * 2.0 - 1.0);
            const tongue = flameEnv * (0.35 + 0.85 * Math.pow(ridge, 0.8 + detail * 1.2));
            alpha = Math.min(1, Math.max(0, tongue));
            lum = Math.min(1, 0.58 + Math.pow(ridge, 1.4) * 0.55);
            break;
          }

          case 'wisp': {
            // Silky domain-warped curling smoke tendrils (like reference smoke)
            const w2x = fbm2D((nx + warpX * 1.1) * 2.6 + 8.1, (ny + warpY * 1.1) * 2.6 - 2.3, 4);
            const w2y = fbm2D((nx - warpY * 1.1) * 2.6 - 1.4, (ny + warpX * 1.1) * 2.6 + 9.2, 4);
            const silky = fbm2D((nx + (w2x - 0.5) * 1.35) * 3.2, (ny + (w2y - 0.5) * 1.35) * 3.2, 4);
            const filament = Math.pow(1.0 - Math.abs(silky * 2.0 - 1.0), 1.0 + detail * 1.6);
            const veil = silky * 0.55 + filament * 0.72;
            alpha = Math.min(1, Math.max(0, radialFalloff * (0.18 + veil * 0.95)));
            lum = Math.min(1, 0.58 + filament * 0.45);
            break;
          }

          case 'spark': {
            // Sharp incandescent ember core + hot halo
            const core = Math.exp(-r * r * (16.0 - softness * 8.0));
            const stretch = Math.exp(-(nx * nx * 24.0 + ny * ny * 3.8));
            const halo = Math.pow(Math.max(0, 1 - r), 2.8) * 0.38;
            alpha = Math.min(1, Math.max(0, core * 0.9 + stretch * 0.55 + halo));
            lum = Math.min(1, 0.8 + core * 0.4);
            break;
          }

          case 'granular': {
            // Irregular mineral dust cloud + sharp sand/grit specks
            const grit = fbm2D(nx * 10.5 + 4.1, ny * 10.5 - 3.7, 3);
            const specks = grit > 0.62 ? (grit - 0.62) * 3.6 : 0;
            const dustMask = radialFalloff * (0.42 + fbmWarped * 0.75 * detail);
            alpha = Math.min(1, Math.max(0, dustMask * 0.85 + specks * radialFalloff * 0.9));
            lum = Math.min(1, 0.62 + specks * 0.5 + fbmFine * 0.25);
            break;
          }

          case 'droplet': {
            const edge = Math.min(1, Math.max(0, (1.0 - r) / (0.12 + softness * 0.34)));
            const rim = Math.pow(Math.min(1, r * 1.15), 2.4) * 0.78;
            const spec = Math.exp(-(Math.pow(nx + 0.3, 2) + Math.pow(ny + 0.32, 2)) * 20.0);
            alpha = Math.min(1, Math.max(0, edge * (0.35 + rim * 0.55 + spec * 0.75)));
            lum = Math.min(1, 0.68 + rim * 0.25 + spec * 0.65);
            break;
          }
        }

        alpha = Math.pow(Math.min(1, Math.max(0, alpha)), 1.0 / Math.max(0.35, contrast));
        alpha = Math.min(1, alpha * (0.85 + contrast * 0.2));
      }

      const idx = (y * size + x) * 4;
      const c = Math.round(Math.min(255, lum * 255));
      data[idx] = c;
      data[idx + 1] = c;
      data[idx + 2] = c;
      data[idx + 3] = Math.round(Math.min(255, alpha * 255));
    }
  }

  ctx.putImageData(imgData, 0, 0);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;

  return {
    texture,
    previewDataUrl: canvas.toDataURL('image/png'),
  };
}

export function generateTextureThumbnails(): Record<TexturePresetId, string> {
  const presets: TexturePresetId[] = [
    'billow',
    'flame',
    'wisp',
    'spark',
    'granular',
    'droplet',
  ];
  const out = {} as Record<TexturePresetId, string>;
  for (const preset of presets) {
    const gen = generateParticleTexture({
      preset,
      softness: 0.55,
      detail: 0.78,
      contrast: 1.22,
      blending: 'normal',
    });
    out[preset] = gen.previewDataUrl;
    gen.texture.dispose();
  }
  return out;
}

// Procedural studio floor textures (calibrated slate concrete with radial metric markers)
export function createStageFloorTextures(maxAnisotropy: number): {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const size = 1024;
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;

  cCtx.fillStyle = '#181b22';
  cCtx.fillRect(0, 0, size, size);

  rCtx.fillStyle = '#b4b4b4';
  rCtx.fillRect(0, 0, size, size);

  const imgC = cCtx.getImageData(0, 0, size, size);
  const imgR = rCtx.getImageData(0, 0, size, size);
  for (let y = 0; y < size; y += 2) {
    for (let x = 0; x < size; x += 2) {
      const n = fbm2D(x * 0.018, y * 0.018, 3);
      const fine = fbm2D(x * 0.09 + 12, y * 0.09 - 7, 2);
      const val = (n - 0.5) * 16 + (fine - 0.5) * 9;
      const rVal = Math.min(245, Math.max(95, Math.round(168 + (n - 0.5) * 58 + (fine - 0.5) * 28)));
      for (let dy = 0; dy < 2; dy++) {
        for (let dx = 0; dx < 2; dx++) {
          const i = ((y + dy) * size + (x + dx)) * 4;
          imgC.data[i] = Math.min(255, Math.max(0, 24 + val));
          imgC.data[i + 1] = Math.min(255, Math.max(0, 27 + val));
          imgC.data[i + 2] = Math.min(255, Math.max(0, 34 + val));
          imgC.data[i + 3] = 255;

          imgR.data[i] = rVal;
          imgR.data[i + 1] = rVal;
          imgR.data[i + 2] = rVal;
          imgR.data[i + 3] = 255;
        }
      }
    }
  }
  cCtx.putImageData(imgC, 0, 0);
  rCtx.putImageData(imgR, 0, 0);

  cCtx.strokeStyle = 'rgba(255, 255, 255, 0.04)';
  cCtx.lineWidth = 1.5;
  const step = size / 16;
  for (let i = 0; i <= 16; i++) {
    const p = i * step;
    cCtx.beginPath();
    cCtx.moveTo(p, 0);
    cCtx.lineTo(p, size);
    cCtx.stroke();
    cCtx.beginPath();
    cCtx.moveTo(0, p);
    cCtx.lineTo(size, p);
    cCtx.stroke();
  }

  const cx = size * 0.5;
  const cy = size * 0.5;
  const radii = [96, 192, 288, 384];
  cCtx.strokeStyle = 'rgba(245, 158, 11, 0.13)';
  cCtx.lineWidth = 1.5;
  for (const r of radii) {
    cCtx.beginPath();
    cCtx.arc(cx, cy, r, 0, Math.PI * 2);
    cCtx.stroke();
  }

  cCtx.strokeStyle = 'rgba(255, 255, 255, 0.07)';
  cCtx.beginPath();
  cCtx.moveTo(cx - 420, cy);
  cCtx.lineTo(cx + 420, cy);
  cCtx.moveTo(cx, cy - 420);
  cCtx.lineTo(cx, cy + 420);
  cCtx.stroke();

  const map = new THREE.CanvasTexture(colorCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = maxAnisotropy;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.anisotropy = maxAnisotropy;

  return { map, roughnessMap };
}

export function createSurfaceTexture(
  kind: 'concrete' | 'brushedSteel' | 'basalt' | 'wood' | 'leaf',
  maxAnisotropy: number
): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      if (kind === 'concrete') {
        const n = fbm2D(x * 0.055, y * 0.055, 4);
        const f = fbm2D(x * 0.22 + 5, y * 0.22 - 4, 2);
        const v = Math.round(126 + (n - 0.5) * 46 + (f - 0.5) * 26);
        img.data[i] = v;
        img.data[i + 1] = v - 2;
        img.data[i + 2] = v - 6;
        img.data[i + 3] = 255;
      } else if (kind === 'brushedSteel') {
        const streak = fbm2D(x * 0.025, y * 0.45, 3);
        const v = Math.round(156 + (streak - 0.5) * 44);
        img.data[i] = v - 4;
        img.data[i + 1] = v;
        img.data[i + 2] = v + 8;
        img.data[i + 3] = 255;
      } else if (kind === 'wood') {
        // Fibrous timber grain along X
        const ring = Math.sin(y * 0.22 + fbm2D(x * 0.025, y * 0.06, 3) * 7.5) * 0.5 + 0.5;
        const fiber = fbm2D(x * 0.03, y * 0.35, 3);
        const lum = 0.62 + ring * 0.24 + (fiber - 0.5) * 0.18;
        img.data[i] = Math.min(255, Math.round(188 * lum));
        img.data[i + 1] = Math.min(255, Math.round(134 * lum));
        img.data[i + 2] = Math.min(255, Math.round(88 * lum));
        img.data[i + 3] = 255;
      } else if (kind === 'leaf') {
        // Organic botanical veining
        const u = x / size;
        const vCoord = y / size;
        const midrib = Math.exp(-Math.abs(u - 0.5) * 42.0);
        const lateral = Math.sin((vCoord * 22.0 - Math.abs(u - 0.5) * 14.0) * Math.PI) * 0.5 + 0.5;
        const mottle = fbm2D(u * 8.0, vCoord * 8.0, 3);
        const shade = 0.78 + mottle * 0.24 - midrib * 0.14 + Math.pow(lateral, 5.0) * 0.08;
        const val = Math.min(255, Math.max(0, Math.round(225 * shade)));
        img.data[i] = val;
        img.data[i + 1] = val;
        img.data[i + 2] = Math.round(val * 0.92);
        img.data[i + 3] = 255;
      } else {
        const n = fbm2D(x * 0.08 + 9, y * 0.08 + 2, 4);
        const v = Math.round(78 + (n - 0.5) * 46);
        img.data[i] = v;
        img.data[i + 1] = v + 2;
        img.data[i + 2] = v + 5;
        img.data[i + 3] = 255;
      }
    }
  }
  ctx.putImageData(img, 0, 0);

  if (kind === 'concrete') {
    ctx.strokeStyle = 'rgba(20, 22, 26, 0.35)';
    ctx.lineWidth = 6;
    ctx.strokeRect(3, 3, size - 6, size - 6);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = maxAnisotropy;
  return tex;
}
