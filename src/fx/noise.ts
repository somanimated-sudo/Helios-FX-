import * as THREE from 'three';
import { FieldParams } from './types';

// Fast deterministic 3D value noise + curl-like turbulent field with zero GC allocations.

function hash3(x: number, y: number, z: number): number {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 2147483647);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function fade(t: number): number {
  return t * t * (3 - 2 * t);
}

export function noise3D(x: number, y: number, z: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);

  const xf = x - xi;
  const yf = y - yi;
  const zf = z - zi;

  const u = fade(xf);
  const v = fade(yf);
  const w = fade(zf);

  const c000 = hash3(xi, yi, zi);
  const c100 = hash3(xi + 1, yi, zi);
  const c010 = hash3(xi, yi + 1, zi);
  const c110 = hash3(xi + 1, yi + 1, zi);
  const c001 = hash3(xi, yi, zi + 1);
  const c101 = hash3(xi + 1, yi, zi + 1);
  const c011 = hash3(xi, yi + 1, zi + 1);
  const c111 = hash3(xi + 1, yi + 1, zi + 1);

  const x00 = c000 + (c100 - c000) * u;
  const x10 = c010 + (c110 - c010) * u;
  const x01 = c001 + (c101 - c001) * u;
  const x11 = c011 + (c111 - c011) * u;

  const y0 = x00 + (x10 - x00) * v;
  const y1 = x01 + (x11 - x01) * v;

  return (y0 + (y1 - y0) * w) * 2 - 1;
}

export function fbm2D(x: number, y: number, octaves = 4): number {
  let value = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    value += amp * (noise3D(x * freq, y * freq, i * 17.3) * 0.5 + 0.5);
    norm += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return value / norm;
}

// Evaluates combined 3D force field (Wind + Curl Turbulence + Vortex + Radial Attractor/Repulsor)
// directly into the provided THREE.Vector3 with zero heap allocations.
export function sampleForceField(
  px: number,
  py: number,
  pz: number,
  time: number,
  fields: FieldParams,
  out: THREE.Vector3
): THREE.Vector3 {
  const angleRad = (fields.windAngle * Math.PI) / 180;
  let fx = Math.cos(angleRad) * fields.windStrength;
  let fy = 0;
  let fz = Math.sin(angleRad) * fields.windStrength;

  // Curl-like 3D turbulence
  if (fields.turbulence > 0.001) {
    const freq = fields.turbFrequency * 0.45;
    const t = time * 0.65;
    const sx = px * freq;
    const sy = py * freq;
    const sz = pz * freq;
    const nx = noise3D(sx + t, sy + 13.7, sz - t * 0.5);
    const ny = noise3D(sx - 7.1, sy + t * 0.8, sz + 21.3);
    const nz = noise3D(sx + 19.4, sy - t * 0.6, sz + t);
    const s = fields.turbulence;
    fx += nx * s;
    fy += ny * s * 0.65;
    fz += nz * s;
  }

  // Cylindrical vortex swirl around Y-axis with slight inward centripetal pull
  if (Math.abs(fields.vortex) > 0.001) {
    const distSq = px * px + pz * pz + 0.35;
    const dist = Math.sqrt(distSq);
    const falloff = 1.0 / (1.0 + dist * 0.22);
    const tx = -pz / dist;
    const tz = px / dist;
    const vStrength = fields.vortex * falloff * 1.45;
    fx += tx * vStrength - (px / dist) * Math.abs(fields.vortex) * 0.14 * falloff;
    fz += tz * vStrength - (pz / dist) * Math.abs(fields.vortex) * 0.14 * falloff;
    fy += Math.abs(fields.vortex) * 0.12 * falloff;
  }

  // Spherical radial attractor/repulsor centered at (0, 2.0, 0)
  if (Math.abs(fields.radialForce) > 0.001) {
    const dx = px;
    const dy = py - 2.0;
    const dz = pz;
    const dSq = dx * dx + dy * dy + dz * dz + 0.45;
    const d = Math.sqrt(dSq);
    const strength = (fields.radialForce * 2.2) / (1.0 + d * 0.35);
    fx += (dx / d) * strength;
    fy += (dy / d) * strength;
    fz += (dz / d) * strength;
  }

  out.set(fx, fy, fz);
  return out;
}
