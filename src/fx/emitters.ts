import * as THREE from 'three';
import { EmitterParams, EmitterType } from './types';

export function emitterTypeToIndex(type: EmitterType): number {
  switch (type) {
    case 'point': return 0;
    case 'sphere': return 1;
    case 'ring': return 2;
    case 'box': return 3;
    case 'line': return 4;
    case 'cone': return 5;
  }
}

/**
 * Samples a world-space spawn position and outward unit direction from any of
 * the 6 supported 3D emitter types. Used by particle, spark, lightning, and
 * instanced FX simulations so every category shares consistent emitter geometry.
 */
export function sampleEmitterSpawn(
  emitter: EmitterParams,
  outPos: THREE.Vector3,
  outDir: THREE.Vector3,
  baseY = 0.42
) {
  const s = Math.max(0.35, emitter.scale);
  const angle = Math.random() * Math.PI * 2;

  switch (emitter.type) {
    case 'point': {
      const r = Math.random() * 0.35 * s;
      outPos.set(Math.cos(angle) * r, baseY + Math.random() * 0.14, Math.sin(angle) * r);
      const elev = 0.45 + Math.random() * 1.05;
      outDir.set(
        Math.cos(angle) * Math.cos(elev),
        Math.sin(elev),
        Math.sin(angle) * Math.cos(elev)
      ).normalize();
      break;
    }

    case 'sphere': {
      const u = Math.random() * 2 - 1;
      const phi = Math.random() * Math.PI * 2;
      const sinTheta = Math.sqrt(Math.max(0, 1 - u * u));
      const nx = sinTheta * Math.cos(phi);
      const ny = u;
      const nz = sinTheta * Math.sin(phi);
      const rad = (0.35 + Math.pow(Math.random(), 0.45) * 1.15) * s;
      const centerY = Math.max(baseY + 0.85, 1.55 * s);
      outPos.set(nx * rad, Math.max(0.15, centerY + ny * rad), nz * rad);
      outDir.set(nx, ny * 0.6 + 0.55, nz).normalize();
      break;
    }

    case 'ring': {
      const majorR = 1.95 * s;
      const minorR = (Math.random() - 0.5) * 0.36 * s;
      const r = majorR + minorR;
      outPos.set(Math.cos(angle) * r, baseY + (Math.random() - 0.5) * 0.16, Math.sin(angle) * r);
      outDir.set(Math.cos(angle) * 0.42, 0.88 + Math.random() * 0.3, Math.sin(angle) * 0.42).normalize();
      break;
    }

    case 'box': {
      const hx = 2.35 * s;
      const hz = 1.45 * s;
      outPos.set(
        (Math.random() * 2 - 1) * hx,
        baseY + Math.random() * 0.35,
        (Math.random() * 2 - 1) * hz
      );
      outDir.set((Math.random() - 0.5) * 0.5, 0.85 + Math.random() * 0.3, (Math.random() - 0.5) * 0.5).normalize();
      break;
    }

    case 'line': {
      const halfLen = 2.95 * s;
      outPos.set(
        (Math.random() * 2 - 1) * halfLen,
        baseY + (Math.random() - 0.5) * 0.14,
        (Math.random() - 0.5) * 0.35 * s
      );
      outDir.set((Math.random() - 0.5) * 0.35, 0.92, (Math.random() - 0.5) * 0.45).normalize();
      break;
    }

    case 'cone': {
      const r = Math.random() * 0.42 * s;
      outPos.set(Math.cos(angle) * r, baseY + 0.12, Math.sin(angle) * r);
      // Focused upward-flared jet cone (narrower aperture than point)
      const spread = 0.28 + Math.random() * 0.32;
      outDir.set(Math.cos(angle) * spread, 1.0, Math.sin(angle) * spread).normalize();
      break;
    }
  }
}
