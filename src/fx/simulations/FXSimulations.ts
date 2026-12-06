import * as THREE from 'three';
import { sampleEmitterSpawn } from '../emitters';
import { sampleForceField } from '../noise';
import { createSurfaceTexture } from '../proceduralTextures';
import { BlendingMode, EmitterParams, FXParams, InstanceMeshType, MagicElementType } from '../types';
import {
  createFlameRibbonMaterial,
  createLightningArcMaterial,
  createLitParticleMaterial,
  createMagicBeamMaterial,
  createMagicPortalMaterial,
  createMagicRibbonMaterial,
  createMagicShieldMaterial,
  createMagicSigilMaterial,
  createShockwaveMaterial,
  createSmokeVeilMaterial,
  createVoidAccretionMaterial,
  createVoidCoreMaterial,
  ParticleEnvUniforms,
  ParticleShaderMode,
  syncParticleMaterialEnv,
} from './ParticleShaders';

export interface FXSimulation {
  group: THREE.Group;
  update: (dt: number, elapsed: number, params: FXParams, env: ParticleEnvUniforms) => void;
  trigger: () => void;
  reset: () => void;
  setParticleTexture: (texture: THREE.Texture, blending: BlendingMode) => void;
  setVisible: (visible: boolean) => void;
  getFlashIntensity?: () => number;
  getFlashColor?: (out: THREE.Color) => void;
  getFlashPosition?: (out: THREE.Vector3) => void;
  dispose: () => void;
}

const _fieldVec = new THREE.Vector3();
const _tmpPos = new THREE.Vector3();
const _tmpDir = new THREE.Vector3();
const _tmpQuat = new THREE.Quaternion();
const _tmpScale = new THREE.Vector3();
const _tmpMat = new THREE.Matrix4();
const _tmpAxis = new THREE.Vector3();
const _deltaQuat = new THREE.Quaternion();
const _colCore = new THREE.Color();
const _colMid = new THREE.Color();
const _colOuter = new THREE.Color();
const _tmpColor = new THREE.Color();

// Reusable GPU Particle Pool (zero per-frame allocations, supports fast index-based back-to-front sorting)
class ParticlePool {
  public points: THREE.Points;
  public material: THREE.ShaderMaterial;
  public geometry: THREE.BufferGeometry;
  public maxCount: number;

  public pos: Float32Array;
  public vel: Float32Array;
  public age: Float32Array;
  public life: Float32Array;
  public size: Float32Array;
  public baseSize: Float32Array;
  public growth: Float32Array;
  public alpha: Float32Array;
  public maxAlpha: Float32Array;
  public rot: Float32Array;
  public rotVel: Float32Array;
  public color: Float32Array;
  public emissive: Float32Array;
  public seed: Float32Array;
  public kind: Uint8Array;
  private cursor = 0;

  // Pre-allocated index sorting buffers for artifact-free NormalBlending compositing
  private sortIndices: Uint16Array;
  private sortDists: Float32Array;
  private indexAttr: THREE.BufferAttribute;

  constructor(
    maxCount: number,
    texture: THREE.Texture,
    blending: BlendingMode = 'normal',
    shaderMode: ParticleShaderMode = 0
  ) {
    this.maxCount = maxCount;
    this.pos = new Float32Array(maxCount * 3);
    this.vel = new Float32Array(maxCount * 3);
    this.age = new Float32Array(maxCount);
    this.life = new Float32Array(maxCount);
    this.size = new Float32Array(maxCount);
    this.baseSize = new Float32Array(maxCount);
    this.growth = new Float32Array(maxCount);
    this.alpha = new Float32Array(maxCount);
    this.maxAlpha = new Float32Array(maxCount);
    this.rot = new Float32Array(maxCount);
    this.rotVel = new Float32Array(maxCount);
    this.color = new Float32Array(maxCount * 3);
    this.emissive = new Float32Array(maxCount);
    this.seed = new Float32Array(maxCount);
    this.kind = new Uint8Array(maxCount);

    this.sortIndices = new Uint16Array(maxCount);
    this.sortDists = new Float32Array(maxCount);
    for (let i = 0; i < maxCount; i++) {
      this.seed[i] = Math.random();
      this.sortIndices[i] = i;
    }

    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.geometry.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1));
    this.geometry.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1));
    this.geometry.setAttribute('aRotation', new THREE.BufferAttribute(this.rot, 1));
    this.geometry.setAttribute('aColor', new THREE.BufferAttribute(this.color, 3));
    this.geometry.setAttribute('aEmissive', new THREE.BufferAttribute(this.emissive, 1));
    this.geometry.setAttribute('aSeed', new THREE.BufferAttribute(this.seed, 1));
    this.indexAttr = new THREE.BufferAttribute(this.sortIndices, 1);

    this.material = createLitParticleMaterial(texture, blending, shaderMode);
    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
  }

  allocate(): number {
    for (let i = 0; i < this.maxCount; i++) {
      const idx = (this.cursor + i) % this.maxCount;
      if (this.kind[idx] === 0) {
        this.cursor = (idx + 1) % this.maxCount;
        this.seed[idx] = Math.random();
        return idx;
      }
    }
    const idx = this.cursor;
    this.cursor = (this.cursor + 1) % this.maxCount;
    this.seed[idx] = Math.random();
    return idx;
  }

  // Ultra-fast back-to-front index sorting (no attribute copying, zero allocations)
  sortByCamera(camPos: THREE.Vector3) {
    const cx = camPos.x;
    const cy = camPos.y;
    const cz = camPos.z;
    const n = this.maxCount;
    const pos = this.pos;
    const dists = this.sortDists;
    const indices = this.sortIndices;
    const kind = this.kind;

    let activeCount = 0;
    for (let i = 0; i < n; i++) {
      if (kind[i] === 0) continue;
      const i3 = i * 3;
      const dx = pos[i3] - cx;
      const dy = pos[i3 + 1] - cy;
      const dz = pos[i3 + 2] - cz;
      dists[i] = dx * dx + dy * dy + dz * dz;
      indices[activeCount++] = i;
    }

    // Insertion sort on near-sorted frame-to-frame particle order (or shell sort for bursts)
    if (activeCount > 1) {
      let gap = 1;
      while (gap < activeCount / 3) gap = gap * 3 + 1;
      while (gap >= 1) {
        for (let i = gap; i < activeCount; i++) {
          const curIdx = indices[i];
          const curD = dists[curIdx];
          let j = i;
          // Back-to-front: largest squared distance first
          while (j >= gap && dists[indices[j - gap]] < curD) {
            indices[j] = indices[j - gap];
            j -= gap;
          }
          indices[j] = curIdx;
        }
        gap = Math.floor(gap / 3);
      }
    }

    if (!this.geometry.index) {
      this.geometry.setIndex(this.indexAttr);
    }
    this.geometry.setDrawRange(0, activeCount);
    this.indexAttr.needsUpdate = true;
  }

  clear() {
    this.kind.fill(0);
    this.alpha.fill(0);
    this.size.fill(0);
    this.markDirty();
  }

  setTexture(texture: THREE.Texture, blending: BlendingMode, forceAdditive = false) {
    this.material.uniforms.uMap.value = texture;
    const nextBlend =
      forceAdditive || blending === 'additive'
        ? THREE.AdditiveBlending
        : THREE.NormalBlending;
    if (this.material.blending !== nextBlend) {
      this.material.blending = nextBlend;
      this.material.needsUpdate = true;
    }
  }

  markDirty() {
    (this.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.geometry.attributes.aSize as THREE.BufferAttribute).needsUpdate = true;
    (this.geometry.attributes.aAlpha as THREE.BufferAttribute).needsUpdate = true;
    (this.geometry.attributes.aRotation as THREE.BufferAttribute).needsUpdate = true;
    (this.geometry.attributes.aColor as THREE.BufferAttribute).needsUpdate = true;
    (this.geometry.attributes.aEmissive as THREE.BufferAttribute).needsUpdate = true;
    (this.geometry.attributes.aSeed as THREE.BufferAttribute).needsUpdate = true;
  }

  dispose() {
    this.geometry.dispose();
    this.material.dispose();
  }
}

// ---------------------------------------------------------------------------
// 1. EXPLOSION SIMULATION (Depth-Sorted Cauliflower Pyro + Blazing Core + Streaks)
// ---------------------------------------------------------------------------
interface ShrapnelChunk {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  quat: THREE.Quaternion;
  angVel: THREE.Vector3;
  scale: THREE.Vector3;
  age: number;
  life: number;
}

interface BlastStreak {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  age: number;
  life: number;
  active: boolean;
}

export class ExplosionSimulation implements FXSimulation {
  public group = new THREE.Group();
  private pyroPool: ParticlePool;
  private fireCorePool: ParticlePool;
  private streaks: BlastStreak[] = [];
  private streakPositions: Float32Array;
  private streakColors: Float32Array;
  private streakGeo: THREE.BufferGeometry;
  private streakMat: THREE.LineBasicMaterial;
  private streakLines: THREE.LineSegments;

  private debrisMesh: THREE.InstancedMesh;
  private debrisMat: THREE.MeshStandardMaterial;
  private debris: ShrapnelChunk[] = [];
  private shockwaveMesh: THREE.Mesh;
  private shockwaveMat: THREE.ShaderMaterial;

  private blastTimer = 0;
  private autoRetriggerDelay = 5.8;
  private flashIntensity = 0;
  private flashPos = new THREE.Vector3(0, 1.4, 0);
  private flashColor = new THREE.Color('#ff8c1a');
  private lastEmitter: EmitterParams = { type: 'point', scale: 1.0, showGizmo: false };

  constructor(texture: THREE.Texture) {
    // 1. Depth-sorted dense pyroclastic cauliflower cloud shell + fiery inner fissures
    this.pyroPool = new ParticlePool(440, texture, 'normal', 1);
    this.pyroPool.points.renderOrder = 2;

    // 2. Softly blended warm golden-amber inner fire heart (no additive pure-white clipping)
    this.fireCorePool = new ParticlePool(135, texture, 'normal', 3);
    this.fireCorePool.points.renderOrder = 3;

    // 3. Velocity-stretched supersonic ember streaks
    const streakCount = 180;
    this.streakPositions = new Float32Array(streakCount * 6);
    this.streakColors = new Float32Array(streakCount * 6);
    for (let i = 0; i < streakCount; i++) {
      this.streaks.push({
        pos: new THREE.Vector3(0, -10, 0),
        vel: new THREE.Vector3(),
        age: 10,
        life: 1.0,
        active: false,
      });
    }
    this.streakGeo = new THREE.BufferGeometry();
    this.streakGeo.setAttribute('position', new THREE.BufferAttribute(this.streakPositions, 3));
    this.streakGeo.setAttribute('color', new THREE.BufferAttribute(this.streakColors, 3));
    this.streakMat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.streakLines = new THREE.LineSegments(this.streakGeo, this.streakMat);
    this.streakLines.frustumCulled = false;
    this.streakLines.renderOrder = 4;

    // 4. Charred 3D tumbling debris chunks
    const debrisCount = 54;
    const debrisGeo = new THREE.DodecahedronGeometry(0.11, 0);
    this.debrisMat = new THREE.MeshStandardMaterial({
      color: 0x3b281d,
      roughness: 0.92,
      metalness: 0.08,
    });
    this.debrisMesh = new THREE.InstancedMesh(debrisGeo, this.debrisMat, debrisCount);
    this.debrisMesh.castShadow = true;
    this.debrisMesh.frustumCulled = false;

    for (let i = 0; i < debrisCount; i++) {
      this.debris.push({
        pos: new THREE.Vector3(0, -10, 0),
        vel: new THREE.Vector3(),
        quat: new THREE.Quaternion(),
        angVel: new THREE.Vector3(),
        scale: new THREE.Vector3(
          0.55 + Math.random() * 1.45,
          0.35 + Math.random() * 0.85,
          0.55 + Math.random() * 1.25
        ),
        age: 10,
        life: 3.5,
      });
    }

    // 5. Expanding ground blast shockwave ring
    const ringGeo = new THREE.PlaneGeometry(17, 17);
    ringGeo.rotateX(-Math.PI / 2);
    this.shockwaveMat = createShockwaveMaterial();
    this.shockwaveMesh = new THREE.Mesh(ringGeo, this.shockwaveMat);
    this.shockwaveMesh.position.y = 0.06;
    this.shockwaveMesh.renderOrder = 5;

    this.group.add(
      this.pyroPool.points,
      this.fireCorePool.points,
      this.streakLines,
      this.debrisMesh,
      this.shockwaveMesh
    );
    this.trigger();
  }

  trigger() {
    this.blastTimer = 0;
    this.flashIntensity = 13.5;
    this.shockwaveMat.uniforms.uProgress.value = 0.0;

    // A. Blazing incandescent lower fireball & rising thermal column (kind = 1)
    for (let i = 0; i < 145; i++) {
      const idx = this.pyroPool.allocate();
      const i3 = idx * 3;
      sampleEmitterSpawn(this.lastEmitter, _tmpPos, _tmpDir, 0.4);
      const speed = 1.4 + Math.random() * 3.4;

      this.pyroPool.pos[i3] = _tmpPos.x + (Math.random() - 0.5) * 0.45;
      this.pyroPool.pos[i3 + 1] = _tmpPos.y + Math.random() * 0.55;
      this.pyroPool.pos[i3 + 2] = _tmpPos.z + (Math.random() - 0.5) * 0.45;
      this.pyroPool.vel[i3] = _tmpDir.x * speed + (Math.random() - 0.5) * 1.5;
      this.pyroPool.vel[i3 + 1] = Math.abs(_tmpDir.y) * speed * 1.25 + 2.8 + Math.random() * 3.9;
      this.pyroPool.vel[i3 + 2] = _tmpDir.z * speed + (Math.random() - 0.5) * 1.5;
      this.pyroPool.age[idx] = 0;
      this.pyroPool.life[idx] = 2.6 + Math.random() * 2.1;
      this.pyroPool.baseSize[idx] = 1.35 + Math.random() * 1.05;
      this.pyroPool.growth[idx] = 2.95 + Math.random() * 1.45;
      this.pyroPool.maxAlpha[idx] = 0.96;
      this.pyroPool.rot[idx] = Math.random() * Math.PI * 2;
      this.pyroPool.rotVel[idx] = (Math.random() - 0.5) * 1.1;
      this.pyroPool.kind[idx] = 1;
    }

    // B. Dense rolling dark charcoal cauliflower outer smoke mantle (kind = 2)
    for (let i = 0; i < 190; i++) {
      const idx = this.pyroPool.allocate();
      const i3 = idx * 3;
      sampleEmitterSpawn(this.lastEmitter, _tmpPos, _tmpDir, 0.52);
      const az = Math.random() * Math.PI * 2;
      const elev = 0.25 + Math.random() * 1.2;
      const spd = 2.6 + Math.random() * 4.8;

      this.pyroPool.pos[i3] = _tmpPos.x + Math.cos(az) * (0.25 + Math.random() * 0.55);
      this.pyroPool.pos[i3 + 1] = _tmpPos.y + 0.15 + Math.random() * 0.85;
      this.pyroPool.pos[i3 + 2] = _tmpPos.z + Math.sin(az) * (0.25 + Math.random() * 0.55);
      this.pyroPool.vel[i3] = (_tmpDir.x * 0.5 + Math.cos(az) * Math.cos(elev) * 0.75) * spd;
      this.pyroPool.vel[i3 + 1] = (Math.sin(elev) * 0.9 + 0.35) * spd + 1.4;
      this.pyroPool.vel[i3 + 2] = (_tmpDir.z * 0.5 + Math.sin(az) * Math.cos(elev) * 0.75) * spd;
      this.pyroPool.age[idx] = 0;
      this.pyroPool.life[idx] = 3.5 + Math.random() * 2.3;
      this.pyroPool.baseSize[idx] = 1.55 + Math.random() * 1.2;
      this.pyroPool.growth[idx] = 3.4 + Math.random() * 1.75;
      this.pyroPool.maxAlpha[idx] = 0.94;
      this.pyroPool.rot[idx] = Math.random() * Math.PI * 2;
      this.pyroPool.rotVel[idx] = (Math.random() - 0.5) * 0.95;
      this.pyroPool.kind[idx] = 2;
    }

    // C. Scorching ground base impact fire skirt (kind = 3)
    for (let i = 0; i < 68; i++) {
      const idx = this.pyroPool.allocate();
      const i3 = idx * 3;
      const a = (i / 68) * Math.PI * 2 + Math.random() * 0.18;
      const rad = 0.35 + Math.random() * 0.95;
      const spd = 2.6 + Math.random() * 3.8;
      this.pyroPool.pos[i3] = Math.cos(a) * rad;
      this.pyroPool.pos[i3 + 1] = 0.22 + Math.random() * 0.32;
      this.pyroPool.pos[i3 + 2] = Math.sin(a) * rad;
      this.pyroPool.vel[i3] = Math.cos(a) * spd;
      this.pyroPool.vel[i3 + 1] = 0.35 + Math.random() * 1.05;
      this.pyroPool.vel[i3 + 2] = Math.sin(a) * spd;
      this.pyroPool.age[idx] = 0;
      this.pyroPool.life[idx] = 1.9 + Math.random() * 1.5;
      this.pyroPool.baseSize[idx] = 1.05 + Math.random() * 0.75;
      this.pyroPool.growth[idx] = 2.35;
      this.pyroPool.maxAlpha[idx] = 0.9;
      this.pyroPool.rot[idx] = Math.random() * Math.PI * 2;
      this.pyroPool.rotVel[idx] = (Math.random() - 0.5) * 1.5;
      this.pyroPool.kind[idx] = 3;
    }

    // D. Warm golden-amber inner fireball tongues (softly layered to avoid pure white clipping)
    for (let i = 0; i < 48; i++) {
      const idx = this.fireCorePool.allocate();
      const i3 = idx * 3;
      sampleEmitterSpawn(this.lastEmitter, _tmpPos, _tmpDir, 0.35);
      const speed = 1.0 + Math.random() * 2.5;
      this.fireCorePool.pos[i3] = _tmpPos.x + (Math.random() - 0.5) * 0.55;
      this.fireCorePool.pos[i3 + 1] = _tmpPos.y + Math.random() * 0.65;
      this.fireCorePool.pos[i3 + 2] = _tmpPos.z + (Math.random() - 0.5) * 0.55;
      this.fireCorePool.vel[i3] = _tmpDir.x * speed + (Math.random() - 0.5) * 1.4;
      this.fireCorePool.vel[i3 + 1] = Math.abs(_tmpDir.y) * speed * 1.1 + 2.0 + Math.random() * 2.6;
      this.fireCorePool.vel[i3 + 2] = _tmpDir.z * speed + (Math.random() - 0.5) * 1.4;
      this.fireCorePool.age[idx] = 0;
      this.fireCorePool.life[idx] = 1.05 + Math.random() * 1.0;
      this.fireCorePool.baseSize[idx] = 1.55 + Math.random() * 1.1;
      this.fireCorePool.growth[idx] = 2.0;
      this.fireCorePool.maxAlpha[idx] = 0.36;
      this.fireCorePool.rot[idx] = (Math.random() - 0.5) * 0.45;
      this.fireCorePool.rotVel[idx] = (Math.random() - 0.5) * 0.6;
      this.fireCorePool.kind[idx] = 1;
    }

    // E. Supersonic incandescent blast ember streaks
    for (let i = 0; i < this.streaks.length; i++) {
      const st = this.streaks[i];
      sampleEmitterSpawn(this.lastEmitter, _tmpPos, _tmpDir, 0.35);
      const speed = 6.5 + Math.random() * 13.5;
      st.pos.copy(_tmpPos);
      st.vel.set(
        _tmpDir.x * speed + (Math.random() - 0.5) * 4.2,
        Math.abs(_tmpDir.y) * speed * 0.85 + 2.4 + Math.random() * 4.2,
        _tmpDir.z * speed + (Math.random() - 0.5) * 4.2
      );
      st.age = 0;
      st.life = 0.55 + Math.random() * 1.35;
      st.active = true;
    }

    // F. Tumbling charred 3D shrapnel debris chunks
    for (let i = 0; i < this.debris.length; i++) {
      const d = this.debris[i];
      sampleEmitterSpawn(this.lastEmitter, _tmpPos, _tmpDir, 0.32);
      const spd = 4.2 + Math.random() * 8.2;
      d.pos.copy(_tmpPos);
      d.vel.set(
        _tmpDir.x * spd + (Math.random() - 0.5) * 3.0,
        2.6 + Math.random() * 7.2,
        _tmpDir.z * spd + (Math.random() - 0.5) * 3.0
      );
      d.angVel.set(
        (Math.random() - 0.5) * 15,
        (Math.random() - 0.5) * 15,
        (Math.random() - 0.5) * 15
      );
      d.age = 0;
      d.life = 2.8 + Math.random() * 2.1;
    }
  }

  reset() {
    this.pyroPool.clear();
    this.fireCorePool.clear();
    this.trigger();
  }

  update(dt: number, elapsed: number, params: FXParams, env: ParticleEnvUniforms) {
    const { physics, fields, colors, emitter } = params;
    this.lastEmitter = emitter;
    this.blastTimer += dt;

    if (this.blastTimer >= this.autoRetriggerDelay) {
      this.trigger();
    }

    _colCore.set(colors.coreColor);
    _colMid.set(colors.midColor);
    _colOuter.set(colors.outerColor);

    this.flashIntensity = Math.max(0, this.flashIntensity * Math.exp(-dt * 1.55));
    this.flashColor.copy(_colMid).lerp(_colCore, Math.min(1, this.flashIntensity / 18));
    this.flashPos.set(0, 1.05 + Math.min(2.35, this.blastTimer * 0.65), 0);

    const swProg = Math.min(1.0, this.blastTimer / 1.0);
    this.shockwaveMat.uniforms.uProgress.value = swProg;
    this.shockwaveMat.uniforms.uColor.value.copy(_colMid);
    this.shockwaveMat.uniforms.uCoreColor.value.copy(_colCore);
    this.shockwaveMat.uniforms.uRenderPass.value = env.renderPassIndex;
    this.shockwaveMesh.visible = swProg < 0.99;

    const dragFactor = Math.exp(-physics.drag * 1.52 * dt);
    const p = this.pyroPool;
    const capY = 1.65 + Math.min(2.8, this.blastTimer * 0.72);

    for (let i = 0; i < p.maxCount; i++) {
      if (p.kind[i] === 0) continue;
      p.age[i] += dt;
      const t = p.age[i] / p.life[i];
      if (t >= 1.0) {
        p.kind[i] = 0;
        p.alpha[i] = 0;
        continue;
      }

      const i3 = i * 3;
      const px = p.pos[i3];
      const py = p.pos[i3 + 1];
      const pz = p.pos[i3 + 2];
      sampleForceField(px, py, pz, elapsed, fields, _fieldVec);

      // Authentic toroidal mushroom-cap vortex roll:
      // Center column rises fast; upper cap pushes outward; outer rim curls slightly downward
      const rXZ = Math.hypot(px, pz);
      let rollX = 0;
      let rollY = 0;
      let rollZ = 0;
      if (p.kind[i] !== 3 && rXZ > 0.08) {
        const dyCap = py - capY;
        const capProximity = Math.exp(-(dyCap * dyCap) * 0.55);
        // Push outward near top of mushroom cap, pull slightly inward near stem base
        const radialPush = (dyCap > 0 ? 1.45 : -0.45) * capProximity * (1.0 - t * 0.65);
        rollX = (px / rXZ) * radialPush;
        rollZ = (pz / rXZ) * radialPush;
        // Center rises faster; far outer mantle rolls downward slightly
        rollY = (rXZ < 1.35 ? 1.15 : -0.65 * Math.min(1.5, rXZ - 1.35)) * (1.0 - t * 0.7);
      }

      const liftBase = p.kind[i] === 3 ? physics.buoyancy * 0.25 : physics.buoyancy * (1.28 - t * 0.74);
      const lift = liftBase + rollY + physics.gravity * 0.08;
      p.vel[i3] = (p.vel[i3] + (_fieldVec.x * 0.52 + rollX) * dt) * dragFactor;
      p.vel[i3 + 1] = (p.vel[i3 + 1] + (lift + _fieldVec.y * 0.38) * dt) * dragFactor;
      p.vel[i3 + 2] = (p.vel[i3 + 2] + (_fieldVec.z * 0.52 + rollZ) * dt) * dragFactor;

      p.pos[i3] += p.vel[i3] * dt;
      p.pos[i3 + 1] = Math.max(0.24, p.pos[i3 + 1] + p.vel[i3 + 1] * dt);
      p.pos[i3 + 2] += p.vel[i3 + 2] * dt;
      p.rot[i] += p.rotVel[i] * dt;

      if (p.kind[i] === 1) {
        // Warm golden-orange fireball column smoothly cooling into rich brown soot mantle
        p.emissive[i] = Math.max(0, 1.02 * Math.pow(1 - t, 1.35));
      } else if (p.kind[i] === 3) {
        // Scorching ground fire skirt
        p.emissive[i] = Math.max(0, 0.88 * Math.pow(1 - t, 1.5));
      } else {
        // Rolling warm dark-brown smoke mantle with subtle glowing embers inside
        p.emissive[i] = Math.max(0, 0.34 * Math.pow(1 - t, 2.2));
      }

      p.color[i3] = _colOuter.r;
      p.color[i3 + 1] = _colOuter.g;
      p.color[i3 + 2] = _colOuter.b;

      p.size[i] = (p.baseSize[i] + p.growth[i] * Math.pow(t, 0.58)) * physics.particleSize;
      const fadeIn = Math.min(1, t * 11.0);
      const fadeOut = Math.pow(1 - t, 1.3);
      p.alpha[i] = p.maxAlpha[i] * fadeIn * fadeOut * Math.min(1.45, physics.density);
    }

    p.markDirty();
    // Critical: back-to-front depth sort eliminates sprite popping and reveals true 3D cauliflower depth!
    p.sortByCamera(env.cameraPosition);
    syncParticleMaterialEnv(p.material, env, colors);

    // Update inner incandescent fireball core
    const fc = this.fireCorePool;
    for (let i = 0; i < fc.maxCount; i++) {
      if (fc.kind[i] === 0) continue;
      fc.age[i] += dt;
      const t = fc.age[i] / fc.life[i];
      if (t >= 1.0) {
        fc.kind[i] = 0;
        fc.alpha[i] = 0;
        continue;
      }
      const i3 = i * 3;
      sampleForceField(fc.pos[i3], fc.pos[i3 + 1], fc.pos[i3 + 2], elapsed, fields, _fieldVec);
      fc.vel[i3] = (fc.vel[i3] + _fieldVec.x * 0.45 * dt) * dragFactor;
      fc.vel[i3 + 1] = (fc.vel[i3 + 1] + (physics.buoyancy * 0.95 + _fieldVec.y * 0.35) * dt) * dragFactor;
      fc.vel[i3 + 2] = (fc.vel[i3 + 2] + _fieldVec.z * 0.45 * dt) * dragFactor;
      fc.pos[i3] += fc.vel[i3] * dt;
      fc.pos[i3 + 1] = Math.max(0.25, fc.pos[i3 + 1] + fc.vel[i3 + 1] * dt);
      fc.pos[i3 + 2] += fc.vel[i3 + 2] * dt;
      fc.rot[i] += fc.rotVel[i] * dt;

      fc.color[i3] = _colCore.r;
      fc.color[i3 + 1] = _colCore.g;
      fc.color[i3 + 2] = _colCore.b;
      fc.emissive[i] = 0.68 * Math.pow(1 - t, 1.35);
      fc.size[i] = (fc.baseSize[i] + fc.growth[i] * Math.pow(t, 0.5)) * physics.particleSize;
      fc.alpha[i] = fc.maxAlpha[i] * Math.min(1, t * 10.0) * Math.pow(1 - t, 1.9);
    }
    fc.markDirty();
    fc.sortByCamera(env.cameraPosition);
    syncParticleMaterialEnv(fc.material, env, colors);

    // Update velocity-stretched blast ember streaks
    const posArr = this.streakPositions;
    const colArr = this.streakColors;
    const isMatte = env.renderPassIndex === 3;
    const trailScale = 0.035 * physics.particleSize;
    for (let i = 0; i < this.streaks.length; i++) {
      const st = this.streaks[i];
      const i6 = i * 6;
      if (!st.active) {
        posArr[i6] = posArr[i6 + 3] = 0;
        posArr[i6 + 1] = posArr[i6 + 4] = -50;
        posArr[i6 + 2] = posArr[i6 + 5] = 0;
        continue;
      }
      st.age += dt;
      const t = st.age / st.life;
      if (t >= 1.0) {
        st.active = false;
        posArr[i6 + 1] = posArr[i6 + 4] = -50;
        continue;
      }
      sampleForceField(st.pos.x, st.pos.y, st.pos.z, elapsed, fields, _fieldVec);
      st.vel.x = (st.vel.x + _fieldVec.x * 0.45 * dt) * dragFactor;
      st.vel.y = (st.vel.y + physics.gravity * dt) * dragFactor;
      st.vel.z = (st.vel.z + _fieldVec.z * 0.45 * dt) * dragFactor;
      st.pos.addScaledVector(st.vel, dt);
      if (st.pos.y < 0.04) {
        st.pos.y = 0.04;
        st.vel.y = Math.abs(st.vel.y) * 0.42;
        st.vel.x *= 0.72;
        st.vel.z *= 0.72;
      }

      posArr[i6] = st.pos.x;
      posArr[i6 + 1] = st.pos.y;
      posArr[i6 + 2] = st.pos.z;
      posArr[i6 + 3] = st.pos.x - st.vel.x * trailScale;
      posArr[i6 + 4] = st.pos.y - st.vel.y * trailScale;
      posArr[i6 + 5] = st.pos.z - st.vel.z * trailScale;

      const fade = Math.pow(1 - t, 1.15) * colors.intensity;
      if (isMatte) {
        colArr[i6] = colArr[i6 + 1] = colArr[i6 + 2] = fade;
        colArr[i6 + 3] = colArr[i6 + 4] = colArr[i6 + 5] = fade * 0.25;
      } else {
        _tmpColor.copy(_colCore).lerp(_colMid, Math.min(1, t * 1.4));
        colArr[i6] = _tmpColor.r * fade * 1.05;
        colArr[i6 + 1] = _tmpColor.g * fade * 1.05;
        colArr[i6 + 2] = _tmpColor.b * fade * 1.05;
        colArr[i6 + 3] = _colMid.r * fade * 0.4;
        colArr[i6 + 4] = _colMid.g * fade * 0.4;
        colArr[i6 + 5] = _colMid.b * fade * 0.4;
      }
    }
    (this.streakGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.streakGeo.attributes.color as THREE.BufferAttribute).needsUpdate = true;

    // Update tumbling 3D charred debris
    this.debrisMat.color.copy(_colOuter).multiplyScalar(0.8);
    this.debrisMesh.visible = env.renderPassIndex !== 3;
    for (let i = 0; i < this.debris.length; i++) {
      const d = this.debris[i];
      d.age += dt;
      if (d.age > d.life) {
        _tmpScale.set(0.0001, 0.0001, 0.0001);
        _tmpPos.set(0, -10, 0);
        _tmpMat.compose(_tmpPos, d.quat, _tmpScale);
        this.debrisMesh.setMatrixAt(i, _tmpMat);
        continue;
      }
      d.vel.y += physics.gravity * dt;
      d.pos.addScaledVector(d.vel, dt);
      if (d.pos.y < 0.06) {
        d.pos.y = 0.06;
        d.vel.y = Math.abs(d.vel.y) * 0.34;
        d.vel.x *= 0.68;
        d.vel.z *= 0.68;
        d.angVel.multiplyScalar(0.68);
      }
      const angSpd = d.angVel.length();
      if (angSpd > 0.001) {
        _tmpAxis.copy(d.angVel).divideScalar(angSpd);
        _deltaQuat.setFromAxisAngle(_tmpAxis, angSpd * dt);
        d.quat.premultiply(_deltaQuat).normalize();
      }
      const shrink = 1.0 - Math.max(0, (d.age - d.life * 0.72) / (d.life * 0.28));
      _tmpScale.copy(d.scale).multiplyScalar(shrink * physics.particleSize * 0.9);
      _tmpMat.compose(d.pos, d.quat, _tmpScale);
      this.debrisMesh.setMatrixAt(i, _tmpMat);
    }
    this.debrisMesh.instanceMatrix.needsUpdate = true;
  }

  getFlashIntensity() {
    return this.flashIntensity;
  }
  getFlashColor(out: THREE.Color) {
    out.copy(this.flashColor);
  }
  getFlashPosition(out: THREE.Vector3) {
    out.copy(this.flashPos);
  }
  setParticleTexture(texture: THREE.Texture, blending: BlendingMode) {
    this.pyroPool.setTexture(texture, blending, false);
    this.fireCorePool.setTexture(texture, blending, false);
  }
  setVisible(visible: boolean) {
    this.group.visible = visible;
  }
  dispose() {
    this.pyroPool.dispose();
    this.fireCorePool.dispose();
    this.streakGeo.dispose();
    this.streakMat.dispose();
    this.debrisMesh.geometry.dispose();
    this.debrisMat.dispose();
    this.shockwaveMesh.geometry.dispose();
    this.shockwaveMat.dispose();
  }
}

// ---------------------------------------------------------------------------
// 2. FIRE SIMULATION (Fast 3D Sculpted Flame Ribbons + Licking Tongues + Embers)
// ---------------------------------------------------------------------------
export class FireSimulation implements FXSimulation {
  public group = new THREE.Group();
  private ribbonGroup = new THREE.Group();
  private ribbonGeo: THREE.PlaneGeometry;
  private ribbonMats: THREE.ShaderMaterial[] = [];
  private flamePool: ParticlePool;
  private emberPool: ParticlePool;
  private heatSmokePool: ParticlePool;
  private emitAcc = 0;
  private flarePulse = 0;
  private flickerVal = 7.5;
  private flashPos = new THREE.Vector3(0, 1.35, 0);
  private flashColor = new THREE.Color('#ff7218');
  private lastEmitter: EmitterParams = { type: 'point', scale: 1.0, showGizmo: false };

  constructor(texture: THREE.Texture) {
    this.ribbonGeo = new THREE.PlaneGeometry(2.3, 4.1, 12, 24);
    this.ribbonGeo.translate(0, 2.05, 0);

    const ribbonConfigs = [
      { rotY: 0, ox: 0, oz: 0, sx: 1.0, sy: 1.0, seed: 0.13 },
      { rotY: Math.PI / 3, ox: 0.08, oz: -0.06, sx: 0.94, sy: 1.05, seed: 1.47 },
      { rotY: (Math.PI * 2) / 3, ox: -0.08, oz: 0.06, sx: 0.92, sy: 0.96, seed: 2.89 },
      { rotY: Math.PI / 6, ox: 0.14, oz: 0.1, sx: 0.72, sy: 0.78, seed: 4.21 },
      { rotY: (Math.PI * 5) / 6, ox: -0.14, oz: -0.1, sx: 0.68, sy: 0.82, seed: 5.63 },
    ];

    for (const cfg of ribbonConfigs) {
      const mat = createFlameRibbonMaterial(cfg.seed);
      this.ribbonMats.push(mat);
      const mesh = new THREE.Mesh(this.ribbonGeo, mat);
      mesh.position.set(cfg.ox, 0.28, cfg.oz);
      mesh.rotation.y = cfg.rotY;
      mesh.scale.set(cfg.sx, cfg.sy, 1);
      mesh.renderOrder = 3;
      this.ribbonGroup.add(mesh);
    }

    this.flamePool = new ParticlePool(200, texture, 'normal', 3);
    this.flamePool.points.renderOrder = 4;

    this.emberPool = new ParticlePool(160, texture, 'additive', 0);
    this.emberPool.points.renderOrder = 5;

    this.heatSmokePool = new ParticlePool(90, texture, 'normal', 2);
    this.heatSmokePool.points.renderOrder = 2;

    this.group.add(
      this.heatSmokePool.points,
      this.ribbonGroup,
      this.flamePool.points,
      this.emberPool.points
    );
    this.prewarm();
  }

  private spawnFlameTongue(burst = false) {
    const idx = this.flamePool.allocate();
    const i3 = idx * 3;
    sampleEmitterSpawn(this.lastEmitter, _tmpPos, _tmpDir, 0.36);

    this.flamePool.pos[i3] = _tmpPos.x;
    this.flamePool.pos[i3 + 1] = _tmpPos.y + Math.random() * 0.22;
    this.flamePool.pos[i3 + 2] = _tmpPos.z;
    this.flamePool.vel[i3] = _tmpDir.x * (burst ? 1.4 : 0.45) + (Math.random() - 0.5) * 0.65;
    this.flamePool.vel[i3 + 1] = (burst ? 4.4 : 2.35) + Math.random() * 1.8;
    this.flamePool.vel[i3 + 2] = _tmpDir.z * (burst ? 1.4 : 0.45) + (Math.random() - 0.5) * 0.65;

    this.flamePool.life[idx] = burst ? 1.15 + Math.random() * 0.5 : 0.85 + Math.random() * 0.65;
    this.flamePool.age[idx] = 0;
    this.flamePool.baseSize[idx] = (burst ? 1.55 : 1.05) + Math.random() * 0.85;
    this.flamePool.growth[idx] = 0.65;
    this.flamePool.maxAlpha[idx] = burst ? 0.72 : 0.56;
    this.flamePool.rot[idx] = (Math.random() - 0.5) * 0.4;
    this.flamePool.rotVel[idx] = (Math.random() - 0.5) * 0.5;
    this.flamePool.kind[idx] = 1;
  }

  private spawnEmber(burst = false) {
    const idx = this.emberPool.allocate();
    const i3 = idx * 3;
    sampleEmitterSpawn(this.lastEmitter, _tmpPos, _tmpDir, 0.42);
    this.emberPool.pos[i3] = _tmpPos.x;
    this.emberPool.pos[i3 + 1] = _tmpPos.y + Math.random() * 0.4;
    this.emberPool.pos[i3 + 2] = _tmpPos.z;
    this.emberPool.vel[i3] = _tmpDir.x * (burst ? 2.2 : 0.8) + (Math.random() - 0.5) * 0.9;
    this.emberPool.vel[i3 + 1] = (burst ? 4.8 : 2.4) + Math.random() * 2.2;
    this.emberPool.vel[i3 + 2] = _tmpDir.z * (burst ? 2.2 : 0.8) + (Math.random() - 0.5) * 0.9;
    this.emberPool.life[idx] = 1.2 + Math.random() * 1.5;
    this.emberPool.age[idx] = 0;
    this.emberPool.baseSize[idx] = 0.045 + Math.random() * 0.065;
    this.emberPool.maxAlpha[idx] = 1.0;
    this.emberPool.kind[idx] = 1;
  }

  private spawnHeatSmoke() {
    const idx = this.heatSmokePool.allocate();
    const i3 = idx * 3;
    sampleEmitterSpawn(this.lastEmitter, _tmpPos, _tmpDir, 2.2);
    this.heatSmokePool.pos[i3] = _tmpPos.x;
    this.heatSmokePool.pos[i3 + 1] = _tmpPos.y + Math.random() * 0.5;
    this.heatSmokePool.pos[i3 + 2] = _tmpPos.z;
    this.heatSmokePool.vel[i3] = (Math.random() - 0.5) * 0.55;
    this.heatSmokePool.vel[i3 + 1] = 1.5 + Math.random() * 0.9;
    this.heatSmokePool.vel[i3 + 2] = (Math.random() - 0.5) * 0.55;
    this.heatSmokePool.life[idx] = 2.6 + Math.random() * 1.8;
    this.heatSmokePool.age[idx] = 0;
    this.heatSmokePool.baseSize[idx] = 1.15 + Math.random() * 0.65;
    this.heatSmokePool.growth[idx] = 2.4;
    this.heatSmokePool.maxAlpha[idx] = 0.24;
    this.heatSmokePool.rot[idx] = Math.random() * Math.PI * 2;
    this.heatSmokePool.rotVel[idx] = (Math.random() - 0.5) * 0.65;
    this.heatSmokePool.kind[idx] = 1;
  }

  private prewarm() {
    for (let i = 0; i < 42; i++) this.spawnFlameTongue(false);
    for (let i = 0; i < 24; i++) this.spawnEmber(false);
  }

  trigger() {
    this.flarePulse = 1.0;
    for (let i = 0; i < 36; i++) this.spawnFlameTongue(true);
    for (let i = 0; i < 34; i++) this.spawnEmber(true);
  }

  reset() {
    this.flarePulse = 0;
    this.flamePool.clear();
    this.emberPool.clear();
    this.heatSmokePool.clear();
    this.prewarm();
  }

  update(dt: number, elapsed: number, params: FXParams, env: ParticleEnvUniforms) {
    const { physics, fields, colors, emitter } = params;
    this.lastEmitter = emitter;
    this.flarePulse = Math.max(0, this.flarePulse - dt * 1.65);

    _colCore.set(colors.coreColor);
    _colMid.set(colors.midColor);
    _colOuter.set(colors.outerColor);

    const windRad = (fields.windAngle * Math.PI) / 180;
    const windX = Math.cos(windRad) * fields.windStrength;
    const windZ = Math.sin(windRad) * fields.windStrength;

    const useRibbons = emitter.type === 'point' || emitter.type === 'cone' || emitter.type === 'sphere';
    this.ribbonGroup.visible = useRibbons;
    const heightScale = THREE.MathUtils.clamp((0.55 + physics.buoyancy * 0.14 + this.flarePulse * 0.42) * physics.particleSize, 0.4, 2.2);
    const widthScale = THREE.MathUtils.clamp(physics.particleSize * emitter.scale * (0.85 + physics.density * 0.18), 0.45, 2.4);
    this.ribbonGroup.scale.set(widthScale, heightScale, widthScale);
    this.ribbonGroup.position.y = emitter.type === 'sphere' ? 0.55 * emitter.scale : 0;

    for (const mat of this.ribbonMats) {
      mat.uniforms.uTime.value = elapsed;
      mat.uniforms.uWind.value.set(windX, windZ);
      mat.uniforms.uTurb.value = fields.turbulence;
      mat.uniforms.uTurbFreq.value = fields.turbFrequency;
      mat.uniforms.uVortex.value = fields.vortex;
      mat.uniforms.uIntensity.value = (0.86 + physics.density * 0.24 + this.flarePulse * 0.35) * colors.intensity;
      mat.uniforms.uCoreColor.value.copy(_colCore);
      mat.uniforms.uMidColor.value.copy(_colMid);
      mat.uniforms.uOuterColor.value.copy(_colOuter);
      mat.uniforms.uRenderPass.value = env.renderPassIndex;
    }

    this.flickerVal = (5.4 + Math.sin(elapsed * 19.0) * 0.9 + Math.cos(elapsed * 11.7) * 0.65 + this.flarePulse * 4.8) * Math.min(1.5, physics.density) * colors.intensity;
    this.flashColor.copy(_colMid).lerp(_colCore, 0.25);
    this.flashPos.set(Math.sin(elapsed * 7.3) * 0.18, 1.35 + this.flarePulse * 0.45, Math.cos(elapsed * 6.1) * 0.18);

    const emitMultiplier = useRibbons ? 1.0 : 1.75;
    const rate = 62 * physics.density * emitMultiplier;
    this.emitAcc += dt * rate;
    while (this.emitAcc >= 1) {
      this.spawnFlameTongue(false);
      if (Math.random() < 0.45) this.spawnEmber(false);
      if (Math.random() < 0.25) this.spawnHeatSmoke();
      this.emitAcc -= 1;
    }

    const dragFactor = Math.exp(-physics.drag * 1.0 * dt);
    const fp = this.flamePool;
    for (let i = 0; i < fp.maxCount; i++) {
      if (fp.kind[i] === 0) continue;
      fp.age[i] += dt;
      const t = fp.age[i] / fp.life[i];
      if (t >= 1.0) {
        fp.kind[i] = 0;
        fp.alpha[i] = 0;
        continue;
      }
      const i3 = i * 3;
      sampleForceField(fp.pos[i3], fp.pos[i3 + 1], fp.pos[i3 + 2], elapsed, fields, _fieldVec);
      fp.vel[i3] = (fp.vel[i3] + _fieldVec.x * 0.72 * dt) * dragFactor;
      fp.vel[i3 + 1] = (fp.vel[i3 + 1] + (physics.buoyancy * 0.75 + physics.gravity * 0.18 + _fieldVec.y * 0.45) * dt) * dragFactor;
      fp.vel[i3 + 2] = (fp.vel[i3 + 2] + _fieldVec.z * 0.72 * dt) * dragFactor;

      fp.pos[i3] += fp.vel[i3] * dt;
      fp.pos[i3 + 1] = Math.max(0.28, fp.pos[i3 + 1] + fp.vel[i3 + 1] * dt);
      fp.pos[i3 + 2] += fp.vel[i3 + 2] * dt;
      fp.rot[i] += fp.rotVel[i] * dt;

      fp.color[i3] = _colCore.r;
      fp.color[i3 + 1] = _colCore.g;
      fp.color[i3 + 2] = _colCore.b;
      fp.emissive[i] = 1.0 - t * 0.55;
      fp.size[i] = (fp.baseSize[i] * (1.0 - t * 0.42) + fp.growth[i] * t) * physics.particleSize;
      fp.alpha[i] = fp.maxAlpha[i] * Math.min(1, t * 5.0) * Math.pow(1 - t, 1.35);
    }
    fp.markDirty();
    fp.sortByCamera(env.cameraPosition);

    const ep = this.emberPool;
    for (let i = 0; i < ep.maxCount; i++) {
      if (ep.kind[i] === 0) continue;
      ep.age[i] += dt;
      const t = ep.age[i] / ep.life[i];
      if (t >= 1.0) {
        ep.kind[i] = 0;
        ep.alpha[i] = 0;
        continue;
      }
      const i3 = i * 3;
      sampleForceField(ep.pos[i3], ep.pos[i3 + 1], ep.pos[i3 + 2], elapsed, fields, _fieldVec);
      ep.vel[i3] += _fieldVec.x * 1.1 * dt;
      ep.vel[i3 + 1] += (physics.buoyancy * 0.35 + _fieldVec.y * 0.5) * dt;
      ep.vel[i3 + 2] += _fieldVec.z * 1.1 * dt;
      ep.pos[i3] += ep.vel[i3] * dt;
      ep.pos[i3 + 1] += ep.vel[i3 + 1] * dt;
      ep.pos[i3 + 2] += ep.vel[i3 + 2] * dt;

      _tmpColor.copy(_colCore).lerp(_colMid, Math.min(1, t * 1.3));
      ep.color[i3] = _tmpColor.r * colors.intensity;
      ep.color[i3 + 1] = _tmpColor.g * colors.intensity;
      ep.color[i3 + 2] = _tmpColor.b * colors.intensity;
      ep.emissive[i] = 1.0;
      ep.size[i] = ep.baseSize[i] * (1.0 - t * 0.6) * physics.particleSize;
      ep.alpha[i] = (1.0 - t) * (0.65 + 0.35 * Math.sin(elapsed * 26.0 + ep.seed[i] * 30.0));
    }
    ep.markDirty();

    const hs = this.heatSmokePool;
    for (let i = 0; i < hs.maxCount; i++) {
      if (hs.kind[i] === 0) continue;
      hs.age[i] += dt;
      const t = hs.age[i] / hs.life[i];
      if (t >= 1.0) {
        hs.kind[i] = 0;
        hs.alpha[i] = 0;
        continue;
      }
      const i3 = i * 3;
      sampleForceField(hs.pos[i3], hs.pos[i3 + 1], hs.pos[i3 + 2], elapsed, fields, _fieldVec);
      hs.vel[i3] = (hs.vel[i3] + _fieldVec.x * 0.8 * dt) * dragFactor;
      hs.vel[i3 + 1] = (hs.vel[i3 + 1] + physics.buoyancy * 0.32 * dt) * dragFactor;
      hs.vel[i3 + 2] = (hs.vel[i3 + 2] + _fieldVec.z * 0.8 * dt) * dragFactor;
      hs.pos[i3] += hs.vel[i3] * dt;
      hs.pos[i3 + 1] += hs.vel[i3 + 1] * dt;
      hs.pos[i3 + 2] += hs.vel[i3 + 2] * dt;
      hs.rot[i] += hs.rotVel[i] * dt;

      hs.color[i3] = _colOuter.r;
      hs.color[i3 + 1] = _colOuter.g;
      hs.color[i3 + 2] = _colOuter.b;
      hs.emissive[i] = 0;
      hs.size[i] = (hs.baseSize[i] + hs.growth[i] * t) * physics.particleSize;
      hs.alpha[i] = hs.maxAlpha[i] * Math.sin(t * Math.PI);
    }
    hs.markDirty();

    syncParticleMaterialEnv(this.flamePool.material, env, colors);
    syncParticleMaterialEnv(this.emberPool.material, env, colors);
    syncParticleMaterialEnv(this.heatSmokePool.material, env, colors);
  }

  getFlashIntensity() {
    return this.flickerVal;
  }
  getFlashColor(out: THREE.Color) {
    out.copy(this.flashColor);
  }
  getFlashPosition(out: THREE.Vector3) {
    out.copy(this.flashPos);
  }
  setParticleTexture(texture: THREE.Texture, blending: BlendingMode) {
    this.flamePool.setTexture(texture, blending, false);
    this.emberPool.setTexture(texture, blending, true);
    this.heatSmokePool.setTexture(texture, blending, false);
  }
  setVisible(visible: boolean) {
    this.group.visible = visible;
  }
  dispose() {
    this.ribbonGeo.dispose();
    for (const m of this.ribbonMats) m.dispose();
    this.flamePool.dispose();
    this.emberPool.dispose();
    this.heatSmokePool.dispose();
  }
}

// ---------------------------------------------------------------------------
// 3. SMOKE SIMULATION (Hybrid 3D Silky Fluid Vapor Veils + Depth-Sorted Plumes)
// ---------------------------------------------------------------------------
export class SmokeSimulation implements FXSimulation {
  public group = new THREE.Group();
  private veilGroup = new THREE.Group();
  private veilGeo: THREE.PlaneGeometry;
  private veilMats: THREE.ShaderMaterial[] = [];
  private pool: ParticlePool;
  private emitAcc = 0;
  private burstBoost = 0;
  private lastEmitter: EmitterParams = { type: 'point', scale: 1.0, showGizmo: false };

  constructor(texture: THREE.Texture) {
    // 1. Intersecting 3D fluid smoke veil curtains for unbroken silky curling tendrils
    this.veilGeo = new THREE.PlaneGeometry(5.2, 5.4, 14, 24);
    this.veilGeo.translate(0, 2.7, 0);

    const veilConfigs = [
      { rotY: 0, ox: 0, oz: 0, sx: 1.05, sy: 1.04, seed: 0.42 },
      { rotY: Math.PI / 3, ox: 0.25, oz: -0.18, sx: 1.0, sy: 1.08, seed: 1.85 },
      { rotY: (Math.PI * 2) / 3, ox: -0.25, oz: 0.18, sx: 1.02, sy: 0.98, seed: 3.17 },
      { rotY: Math.PI / 6, ox: 0.45, oz: 0.28, sx: 0.88, sy: 0.86, seed: 4.91 },
      { rotY: (Math.PI * 5) / 6, ox: -0.42, oz: -0.24, sx: 0.86, sy: 0.92, seed: 6.33 },
      { rotY: Math.PI / 2, ox: 0.0, oz: 0.35, sx: 0.95, sy: 0.94, seed: 8.11 },
    ];

    for (const cfg of veilConfigs) {
      const mat = createSmokeVeilMaterial(cfg.seed);
      this.veilMats.push(mat);
      const mesh = new THREE.Mesh(this.veilGeo, mat);
      mesh.position.set(cfg.ox, 0.22, cfg.oz);
      mesh.rotation.y = cfg.rotY;
      mesh.scale.set(cfg.sx, cfg.sy, 1);
      mesh.renderOrder = 2;
      this.veilGroup.add(mesh);
    }

    // 2. Depth-sorted swirling wispy vapor plume particles for rich 3D parallax volume
    this.pool = new ParticlePool(360, texture, 'normal', 2);
    this.pool.points.renderOrder = 3;

    this.group.add(this.veilGroup, this.pool.points);
    this.prewarm();
  }

  private spawnOne(burst = false, randomAge = false) {
    const idx = this.pool.allocate();
    const i3 = idx * 3;
    sampleEmitterSpawn(this.lastEmitter, _tmpPos, _tmpDir, 0.38);

    this.pool.pos[i3] = _tmpPos.x + (randomAge ? (Math.random() - 0.5) * 3.8 : 0);
    this.pool.pos[i3 + 1] = randomAge ? 0.55 + Math.random() * 3.9 : _tmpPos.y;
    this.pool.pos[i3 + 2] = _tmpPos.z + (randomAge ? (Math.random() - 0.5) * 2.8 : 0);

    const spread = burst ? 2.9 : 0.72;
    this.pool.vel[i3] = _tmpDir.x * spread * (0.4 + Math.random() * 0.6) + (Math.random() - 0.5) * 0.38;
    this.pool.vel[i3 + 1] = (burst ? 3.1 : 1.38) + Math.random() * 0.85;
    this.pool.vel[i3 + 2] = _tmpDir.z * spread * (0.4 + Math.random() * 0.6) + (Math.random() - 0.5) * 0.38;

    this.pool.life[idx] = 5.4 + Math.random() * 3.6;
    this.pool.age[idx] = randomAge ? Math.random() * this.pool.life[idx] : 0;
    this.pool.baseSize[idx] = burst ? 2.4 + Math.random() * 1.25 : 1.9 + Math.random() * 1.15;
    this.pool.growth[idx] = 4.2 + Math.random() * 2.2;
    this.pool.maxAlpha[idx] = burst ? 0.52 : 0.38;
    this.pool.rot[idx] = Math.random() * Math.PI * 2;
    this.pool.rotVel[idx] = (Math.random() - 0.5) * 0.35;
    this.pool.kind[idx] = 1;
  }

  private prewarm() {
    for (let i = 0; i < 120; i++) {
      this.spawnOne(false, true);
    }
  }

  trigger() {
    this.burstBoost = 1.0;
    for (let i = 0; i < 54; i++) {
      this.spawnOne(true, false);
    }
  }

  reset() {
    this.burstBoost = 0;
    this.pool.clear();
    this.prewarm();
  }

  update(dt: number, elapsed: number, params: FXParams, env: ParticleEnvUniforms) {
    const { physics, fields, colors, emitter } = params;
    this.lastEmitter = emitter;
    this.burstBoost = Math.max(0, this.burstBoost - dt * 0.95);

    _colCore.set(colors.coreColor);
    _colMid.set(colors.midColor);
    _colOuter.set(colors.outerColor);

    const windRad = (fields.windAngle * Math.PI) / 180;
    const windX = Math.cos(windRad) * fields.windStrength;
    const windZ = Math.sin(windRad) * fields.windStrength;

    // Show fluid veil curtains for centralized emitters; let particle plumes carry wide ring/box/line shapes
    const useVeils = emitter.type === 'point' || emitter.type === 'cone' || emitter.type === 'sphere';
    this.veilGroup.visible = useVeils;
    const wScale = THREE.MathUtils.clamp(physics.particleSize * emitter.scale * (0.9 + this.burstBoost * 0.22), 0.45, 2.5);
    const hScale = THREE.MathUtils.clamp((0.68 + physics.buoyancy * 0.14 + this.burstBoost * 0.25) * physics.particleSize, 0.45, 2.2);
    this.veilGroup.scale.set(wScale, hScale, wScale);
    this.veilGroup.position.y = emitter.type === 'sphere' ? 0.45 * emitter.scale : 0;

    for (const mat of this.veilMats) {
      mat.uniforms.uTime.value = elapsed;
      mat.uniforms.uWind.value.set(windX, windZ);
      mat.uniforms.uTurb.value = fields.turbulence;
      mat.uniforms.uTurbFreq.value = fields.turbFrequency;
      mat.uniforms.uVortex.value = fields.vortex;
      mat.uniforms.uDensity.value = physics.density * (0.92 + this.burstBoost * 0.45);
      mat.uniforms.uKeyDir.value.copy(env.keyDirWorld);
      mat.uniforms.uKeyColor.value.copy(env.keyColor);
      mat.uniforms.uKeyIntensity.value = env.keyIntensity;
      mat.uniforms.uRimColor.value.copy(env.rimColor);
      mat.uniforms.uAmbientColor.value.copy(env.ambientColor);
      mat.uniforms.uCoreColor.value.copy(_colCore);
      mat.uniforms.uMidColor.value.copy(_colMid);
      mat.uniforms.uOuterColor.value.copy(_colOuter);
      mat.uniforms.uColorIntensity.value = colors.intensity;
      mat.uniforms.uRenderPass.value = env.renderPassIndex;
    }

    const rate = (useVeils ? 34 : 52) * physics.density;
    this.emitAcc += dt * rate;
    while (this.emitAcc >= 1) {
      this.spawnOne(false, false);
      this.emitAcc -= 1;
    }

    const p = this.pool;
    const dragFactor = Math.exp(-physics.drag * 1.15 * dt);

    for (let i = 0; i < p.maxCount; i++) {
      if (p.kind[i] === 0) continue;

      p.age[i] += dt;
      const t = p.age[i] / p.life[i];
      if (t >= 1.0) {
        p.kind[i] = 0;
        p.alpha[i] = 0;
        continue;
      }

      const i3 = i * 3;
      sampleForceField(p.pos[i3], p.pos[i3 + 1], p.pos[i3 + 2], elapsed, fields, _fieldVec);

      const lift = physics.buoyancy * (0.95 - t * 0.48) + physics.gravity * 0.14;
      p.vel[i3] = (p.vel[i3] + _fieldVec.x * 0.92 * dt) * dragFactor;
      p.vel[i3 + 1] = (p.vel[i3 + 1] + (lift + _fieldVec.y * 0.65) * dt) * dragFactor;
      p.vel[i3 + 2] = (p.vel[i3 + 2] + _fieldVec.z * 0.92 * dt) * dragFactor;

      p.pos[i3] += p.vel[i3] * dt;
      p.pos[i3 + 1] = Math.max(0.28, p.pos[i3 + 1] + p.vel[i3 + 1] * dt);
      p.pos[i3 + 2] += p.vel[i3 + 2] * dt;
      p.rot[i] += p.rotVel[i] * dt;

      p.color[i3] = 1.0;
      p.color[i3 + 1] = 1.0;
      p.color[i3 + 2] = 1.0;
      p.emissive[i] = 0;

      p.size[i] = (p.baseSize[i] + p.growth[i] * Math.pow(t, 0.72)) * physics.particleSize;
      const fadeIn = Math.min(1, t * 4.0);
      const fadeOut = Math.pow(1 - t, 1.55);
      p.alpha[i] = p.maxAlpha[i] * fadeIn * fadeOut * Math.min(1.4, physics.density * (useVeils ? 0.85 : 1.15));
    }

    p.markDirty();
    p.sortByCamera(env.cameraPosition);
    syncParticleMaterialEnv(p.material, env, colors);
  }

  setParticleTexture(texture: THREE.Texture, blending: BlendingMode) {
    this.pool.setTexture(texture, blending, false);
  }
  setVisible(visible: boolean) {
    this.group.visible = visible;
  }
  dispose() {
    this.veilGeo.dispose();
    for (const m of this.veilMats) m.dispose();
    this.pool.dispose();
  }
}

// ---------------------------------------------------------------------------
// 4. MAGICAL FX SIMULATION (8 Distinct 3D Magical FX Archetypes:
//    Arcane Vortex, Mystic Portal, Rune Barrier, Astral Pillar,
//    Void Singularity, Phoenix Aura, Frost Nova, Eldritch Rift)
// ---------------------------------------------------------------------------
function magicStyleToSigilIndex(style: MagicElementType): number {
  switch (style) {
    case 'arcane': return 0;
    case 'portal': return 1;
    case 'shield': return 2;
    case 'beam': return 1;
    case 'blackhole': return 3;
    case 'phoenix': return 1;
    case 'frost': return 2;
    case 'eldritch': return 3;
  }
}

function buildHelicalRibbonGeometry(
  turns: number,
  height: number,
  radiusBottom: number,
  radiusTop: number,
  width: number,
  segments = 64
): THREE.BufferGeometry {
  const positions = new Float32Array((segments + 1) * 2 * 3);
  const uvs = new Float32Array((segments + 1) * 2 * 2);
  const indices: number[] = [];

  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const angle = t * Math.PI * 2 * turns;
    const r = radiusBottom + (radiusTop - radiusBottom) * Math.pow(t, 0.75) + Math.sin(t * Math.PI) * 0.25;
    const y = t * height;
    const cx = Math.cos(angle) * r;
    const cz = Math.sin(angle) * r;

    const nx = Math.cos(angle);
    const nz = Math.sin(angle);
    const hw = width * (0.55 + Math.sin(t * Math.PI) * 0.65);

    const v0 = i * 2;
    const v1 = v0 + 1;
    positions[v0 * 3] = cx - nx * hw * 0.55;
    positions[v0 * 3 + 1] = y - hw * 0.55;
    positions[v0 * 3 + 2] = cz - nz * hw * 0.55;

    positions[v1 * 3] = cx + nx * hw * 0.55;
    positions[v1 * 3 + 1] = y + hw * 0.55;
    positions[v1 * 3 + 2] = cz + nz * hw * 0.55;

    uvs[v0 * 2] = 0;
    uvs[v0 * 2 + 1] = t;
    uvs[v1 * 2] = 1;
    uvs[v1 * 2 + 1] = t;

    if (i < segments) {
      indices.push(v0, v1, v0 + 2, v1, v1 + 2, v0 + 2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

interface ArcaneCrystal {
  angle: number;
  radius: number;
  baseY: number;
  orbitSpeed: number;
  bobPhase: number;
  bobAmp: number;
  scale: THREE.Vector3;
  spinAxis: THREE.Vector3;
  spinSpeed: number;
  quat: THREE.Quaternion;
}

export class MagicSimulation implements FXSimulation {
  public group = new THREE.Group();
  private groundSigil: THREE.Mesh;
  private crownSigil: THREE.Mesh;
  private sigilMat: THREE.ShaderMaterial;
  private crownSigilMat: THREE.ShaderMaterial;

  private ribbonGroup = new THREE.Group();
  private ribbonGeo: THREE.BufferGeometry;
  private ribbonMats: THREE.ShaderMaterial[] = [];

  private haloGroup = new THREE.Group();
  private haloOuter: THREE.Mesh;
  private haloInner: THREE.Mesh;
  private haloMat: THREE.MeshBasicMaterial;
  private coreOrb: THREE.Mesh;
  private coreOrbMat: THREE.MeshBasicMaterial;

  // Specialized Magical FX Assemblies
  private portalGroup = new THREE.Group();
  private portalDisk: THREE.Mesh;
  private portalMat: THREE.ShaderMaterial;
  private portalRing: THREE.Mesh;

  private shieldDome: THREE.Mesh;
  private shieldMat: THREE.ShaderMaterial;

  private beamGroup = new THREE.Group();
  private beamOuter: THREE.Mesh;
  private beamInner: THREE.Mesh;
  private beamMat: THREE.ShaderMaterial;
  private beamRings: THREE.Mesh[] = [];

  private voidGroup = new THREE.Group();
  private voidCore: THREE.Mesh;
  private voidCoreMat: THREE.ShaderMaterial;
  private voidDisk: THREE.Mesh;
  private voidDiskMat: THREE.ShaderMaterial;

  private crystalMesh: THREE.InstancedMesh;
  private crystalMat: THREE.MeshPhysicalMaterial;
  private crystals: ArcaneCrystal[] = [];

  private wispPool: ParticlePool;
  private auraMistPool: ParticlePool;
  private shockwaveMesh: THREE.Mesh;
  private shockwaveMat: THREE.ShaderMaterial;

  private emitAcc = 0;
  private castPulse = 0;
  private shockProg = 1.0;
  private flashIntensity = 6.5;
  private flashPos = new THREE.Vector3(0, 1.8, 0);
  private flashColor = new THREE.Color('#a855f7');
  private lastEmitter: EmitterParams = { type: 'ring', scale: 1.0, showGizmo: false };
  private activeElement: MagicElementType = 'arcane';

  constructor(texture: THREE.Texture) {
    // 1. Ground & Upper Floating Arcane Rune Sigil Circles
    const sigilGeo = new THREE.PlaneGeometry(5.8, 5.8);
    sigilGeo.rotateX(-Math.PI / 2);
    this.sigilMat = createMagicSigilMaterial();
    this.groundSigil = new THREE.Mesh(sigilGeo, this.sigilMat);
    this.groundSigil.position.y = 0.09;
    this.groundSigil.renderOrder = 2;

    const crownGeo = new THREE.PlaneGeometry(3.2, 3.2);
    crownGeo.rotateX(-Math.PI / 2);
    this.crownSigilMat = createMagicSigilMaterial();
    this.crownSigil = new THREE.Mesh(crownGeo, this.crownSigilMat);
    this.crownSigil.position.y = 3.2;
    this.crownSigil.renderOrder = 2;

    // 2. 6 Helical Ascending Energy Ribbons
    this.ribbonGeo = buildHelicalRibbonGeometry(1.45, 4.4, 0.95, 2.05, 0.24, 60);
    for (let i = 0; i < 6; i++) {
      const mat = createMagicRibbonMaterial(i * 1.17);
      this.ribbonMats.push(mat);
      const mesh = new THREE.Mesh(this.ribbonGeo, mat);
      mesh.position.y = 0.2;
      mesh.rotation.y = (i / 6) * Math.PI * 2;
      mesh.renderOrder = 3;
      this.ribbonGroup.add(mesh);
    }

    // 3. Precessing Gyroscopic Halo Rings + Radiant Spell Heart Orb
    this.haloMat = new THREE.MeshBasicMaterial({
      color: 0xc084fc,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const outerTorus = new THREE.TorusGeometry(1.55, 0.022, 10, 64);
    this.haloOuter = new THREE.Mesh(outerTorus, this.haloMat);
    this.haloOuter.renderOrder = 4;

    const innerTorus = new THREE.TorusGeometry(1.05, 0.018, 10, 56);
    this.haloInner = new THREE.Mesh(innerTorus, this.haloMat);
    this.haloInner.renderOrder = 4;

    const orbGeo = new THREE.IcosahedronGeometry(0.28, 2);
    this.coreOrbMat = new THREE.MeshBasicMaterial({
      color: 0xf5dcff,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.coreOrb = new THREE.Mesh(orbGeo, this.coreOrbMat);
    this.coreOrb.renderOrder = 4;

    this.haloGroup.position.y = 2.05;
    this.haloGroup.add(this.haloOuter, this.haloInner, this.coreOrb);

    // 4A. Mystic Dimensional Portal (standing fiery vortex ring + glowing inner rim)
    const portalDiskGeo = new THREE.PlaneGeometry(4.4, 4.4);
    this.portalMat = createMagicPortalMaterial();
    this.portalDisk = new THREE.Mesh(portalDiskGeo, this.portalMat);
    this.portalDisk.renderOrder = 4;

    const portalTorusGeo = new THREE.TorusGeometry(1.66, 0.032, 12, 72);
    this.portalRing = new THREE.Mesh(portalTorusGeo, this.haloMat);
    this.portalRing.renderOrder = 4;
    this.portalGroup.position.set(0, 2.35, 0);
    this.portalGroup.add(this.portalDisk, this.portalRing);
    this.portalGroup.visible = false;

    // 4B. 3D Hexagonal Rune Barrier Dome
    const domeGeo = new THREE.SphereGeometry(2.65, 42, 24, 0, Math.PI * 2, 0, Math.PI * 0.54);
    this.shieldMat = createMagicShieldMaterial();
    this.shieldDome = new THREE.Mesh(domeGeo, this.shieldMat);
    this.shieldDome.position.y = 0.08;
    this.shieldDome.renderOrder = 4;
    this.shieldDome.visible = false;

    // 4C. Vertical Astral Summoning Pillar Beam + Rising Shock Rings
    const outerBeamGeo = new THREE.CylinderGeometry(1.05, 1.38, 8.6, 32, 1, true);
    outerBeamGeo.translate(0, 4.3, 0);
    const innerBeamGeo = new THREE.CylinderGeometry(0.45, 0.62, 8.6, 24, 1, true);
    innerBeamGeo.translate(0, 4.3, 0);
    this.beamMat = createMagicBeamMaterial();
    this.beamOuter = new THREE.Mesh(outerBeamGeo, this.beamMat);
    this.beamInner = new THREE.Mesh(innerBeamGeo, this.beamMat);
    this.beamOuter.renderOrder = 3;
    this.beamInner.renderOrder = 4;
    this.beamGroup.add(this.beamOuter, this.beamInner);

    const beamRingGeo = new THREE.TorusGeometry(1.38, 0.028, 10, 56);
    beamRingGeo.rotateX(Math.PI / 2);
    for (let i = 0; i < 3; i++) {
      const ring = new THREE.Mesh(beamRingGeo, this.haloMat);
      ring.renderOrder = 4;
      this.beamRings.push(ring);
      this.beamGroup.add(ring);
    }
    this.beamGroup.position.y = 0.08;
    this.beamGroup.visible = false;

    // 4D. Void Singularity (Black-Hole Event Horizon + Relativistic Accretion Disk)
    const voidSphereGeo = new THREE.SphereGeometry(0.68, 32, 24);
    this.voidCoreMat = createVoidCoreMaterial();
    this.voidCore = new THREE.Mesh(voidSphereGeo, this.voidCoreMat);
    this.voidCore.renderOrder = 3;

    const voidDiskGeo = new THREE.PlaneGeometry(5.6, 5.6);
    voidDiskGeo.rotateX(-Math.PI / 2);
    this.voidDiskMat = createVoidAccretionMaterial();
    this.voidDisk = new THREE.Mesh(voidDiskGeo, this.voidDiskMat);
    this.voidDisk.rotation.z = 0.32;
    this.voidDisk.rotation.x = 0.18;
    this.voidDisk.renderOrder = 4;

    this.voidGroup.position.set(0, 2.25, 0);
    this.voidGroup.add(this.voidCore, this.voidDisk);
    this.voidGroup.visible = false;

    // 5. 44 Levitating Faceted Arcane / Ice / Obsidian Crystal Shards (InstancedMesh)
    const crystalCount = 44;
    const crystalGeo = new THREE.OctahedronGeometry(0.14, 0);
    crystalGeo.scale(0.55, 1.85, 0.55);
    this.crystalMat = new THREE.MeshPhysicalMaterial({
      color: 0xc084fc,
      emissive: 0x7e22ce,
      emissiveIntensity: 0.75,
      metalness: 0.35,
      roughness: 0.14,
      clearcoat: 1.0,
      clearcoatRoughness: 0.08,
    });
    this.crystalMesh = new THREE.InstancedMesh(crystalGeo, this.crystalMat, crystalCount);
    this.crystalMesh.frustumCulled = false;

    for (let i = 0; i < crystalCount; i++) {
      const tier = i % 3;
      this.crystals.push({
        angle: (i / crystalCount) * Math.PI * 2 + Math.random() * 0.4,
        radius: 0.9 + tier * 0.72 + Math.random() * 0.45,
        baseY: 0.65 + (i / crystalCount) * 3.1,
        orbitSpeed: (0.45 + Math.random() * 0.75) * (i % 2 === 0 ? 1 : -0.7),
        bobPhase: Math.random() * Math.PI * 2,
        bobAmp: 0.16 + Math.random() * 0.25,
        scale: new THREE.Vector3(
          0.55 + Math.random() * 0.85,
          0.7 + Math.random() * 1.15,
          0.55 + Math.random() * 0.85
        ),
        spinAxis: new THREE.Vector3(Math.random() - 0.5, 1.0, Math.random() - 0.5).normalize(),
        spinSpeed: 1.0 + Math.random() * 2.4,
        quat: new THREE.Quaternion().setFromEuler(
          new THREE.Euler(Math.random() * 0.6, Math.random() * Math.PI, Math.random() * 0.6)
        ),
      });
    }

    // 6. Starburst Mana Wisps (mode 4) + Ethereal Arcane Mist (mode 2 additive)
    this.wispPool = new ParticlePool(360, texture, 'additive', 4);
    this.wispPool.points.renderOrder = 5;

    this.auraMistPool = new ParticlePool(130, texture, 'additive', 2);
    this.auraMistPool.points.renderOrder = 2;

    // 7. Expanding Spell-Cast Shockwave Ring
    const swGeo = new THREE.PlaneGeometry(14, 14);
    swGeo.rotateX(-Math.PI / 2);
    this.shockwaveMat = createShockwaveMaterial();
    this.shockwaveMesh = new THREE.Mesh(swGeo, this.shockwaveMat);
    this.shockwaveMesh.position.y = 0.11;
    this.shockwaveMesh.renderOrder = 5;

    this.group.add(
      this.groundSigil,
      this.crownSigil,
      this.auraMistPool.points,
      this.ribbonGroup,
      this.haloGroup,
      this.portalGroup,
      this.shieldDome,
      this.beamGroup,
      this.voidGroup,
      this.crystalMesh,
      this.wispPool.points,
      this.shockwaveMesh
    );

    this.prewarm();
  }

  private spawnWisp(burst = false, randomAge = false) {
    const idx = this.wispPool.allocate();
    const i3 = idx * 3;
    const mode = this.activeElement;

    if (mode === 'portal') {
      // Spawn tangentially off the vertical standing Mystic Portal rim
      const a = Math.random() * Math.PI * 2;
      const rad = (1.55 + (Math.random() - 0.5) * 0.25) * this.lastEmitter.scale;
      const cx = Math.cos(a) * rad;
      const cy = 2.35 + Math.sin(a) * rad;
      const cz = (Math.random() - 0.5) * 0.24;
      const spd = (burst ? 4.8 : 2.3) + Math.random() * 2.4;
      this.wispPool.pos[i3] = cx;
      this.wispPool.pos[i3 + 1] = Math.max(0.15, cy);
      this.wispPool.pos[i3 + 2] = cz;
      this.wispPool.vel[i3] = (-Math.sin(a) + Math.cos(a) * 0.35) * spd;
      this.wispPool.vel[i3 + 1] = (Math.cos(a) + Math.sin(a) * 0.35) * spd;
      this.wispPool.vel[i3 + 2] = (Math.random() - 0.5) * 1.4;
      this.wispPool.life[idx] = 0.85 + Math.random() * 1.0;
    } else if (mode === 'blackhole') {
      // Spawn at outer sphere & spiral relentlessly into the Void Singularity
      const a = Math.random() * Math.PI * 2;
      const rad = (2.6 + Math.random() * 1.8) * this.lastEmitter.scale;
      const yOff = (Math.random() - 0.5) * 1.8;
      this.wispPool.pos[i3] = Math.cos(a) * rad;
      this.wispPool.pos[i3 + 1] = Math.max(0.25, 2.25 + yOff);
      this.wispPool.pos[i3 + 2] = Math.sin(a) * rad;
      const orbSpd = 2.4 + Math.random() * 1.8;
      this.wispPool.vel[i3] = -Math.sin(a) * orbSpd;
      this.wispPool.vel[i3 + 1] = -yOff * 0.35;
      this.wispPool.vel[i3 + 2] = Math.cos(a) * orbSpd;
      this.wispPool.life[idx] = 1.6 + Math.random() * 1.5;
    } else if (mode === 'shield') {
      // Glide along the hemispherical Rune Barrier dome surface
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.random() * Math.PI * 0.48;
      const r = 2.68 * this.lastEmitter.scale;
      this.wispPool.pos[i3] = Math.sin(phi) * Math.cos(theta) * r;
      this.wispPool.pos[i3 + 1] = Math.cos(phi) * r + 0.1;
      this.wispPool.pos[i3 + 2] = Math.sin(phi) * Math.sin(theta) * r;
      const spd = burst ? 2.8 : 0.75;
      this.wispPool.vel[i3] = -Math.sin(theta) * spd + Math.cos(theta) * (burst ? 1.8 : 0.1);
      this.wispPool.vel[i3 + 1] = 0.35 + Math.random() * 0.55;
      this.wispPool.vel[i3 + 2] = Math.cos(theta) * spd + Math.sin(theta) * (burst ? 1.8 : 0.1);
      this.wispPool.life[idx] = 1.8 + Math.random() * 1.6;
    } else if (mode === 'beam') {
      // Shoot straight up inside the Astral Summoning Pillar
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * 1.15 * this.lastEmitter.scale;
      this.wispPool.pos[i3] = Math.cos(a) * r;
      this.wispPool.pos[i3 + 1] = randomAge ? 0.25 + Math.random() * 5.8 : 0.18 + Math.random() * 0.35;
      this.wispPool.pos[i3 + 2] = Math.sin(a) * r;
      this.wispPool.vel[i3] = Math.cos(a) * (burst ? 2.4 : 0.25);
      this.wispPool.vel[i3 + 1] = (burst ? 6.2 : 3.6) + Math.random() * 2.4;
      this.wispPool.vel[i3 + 2] = Math.sin(a) * (burst ? 2.4 : 0.25);
      this.wispPool.life[idx] = 1.4 + Math.random() * 1.2;
    } else if (mode === 'phoenix') {
      // Wide sweeping dual wing-arc ember feathers soaring outward & upward
      const side = Math.random() < 0.5 ? 1 : -1;
      const spread = 0.4 + Math.random() * 1.9;
      this.wispPool.pos[i3] = side * spread * 0.65 * this.lastEmitter.scale;
      this.wispPool.pos[i3 + 1] = 0.5 + spread * 0.55 + Math.random() * 0.4;
      this.wispPool.pos[i3 + 2] = (Math.random() - 0.5) * 0.85;
      this.wispPool.vel[i3] = side * (1.2 + Math.random() * (burst ? 3.2 : 1.6));
      this.wispPool.vel[i3 + 1] = (burst ? 3.8 : 2.1) + Math.random() * 1.8;
      this.wispPool.vel[i3 + 2] = -0.55 + (Math.random() - 0.5) * 1.2;
      this.wispPool.life[idx] = 1.6 + Math.random() * 1.5;
    } else {
      // Arcane / Frost / Eldritch emitter-driven wisps
      sampleEmitterSpawn(this.lastEmitter, _tmpPos, _tmpDir, 0.28);
      this.wispPool.pos[i3] = _tmpPos.x;
      this.wispPool.pos[i3 + 1] = randomAge ? 0.35 + Math.random() * 4.0 : _tmpPos.y;
      this.wispPool.pos[i3 + 2] = _tmpPos.z;

      const spd = burst ? 2.8 + Math.random() * 4.6 : 0.45 + Math.random() * 0.95;
      this.wispPool.vel[i3] = _tmpDir.x * spd + (Math.random() - 0.5) * 0.65;
      this.wispPool.vel[i3 + 1] = (mode === 'frost' ? 0.55 : burst ? 2.4 : 1.15) + Math.random() * 1.6;
      this.wispPool.vel[i3 + 2] = _tmpDir.z * spd + (Math.random() - 0.5) * 0.65;
      this.wispPool.life[idx] = burst ? 1.5 + Math.random() * 1.4 : 2.5 + Math.random() * 2.2;
    }

    this.wispPool.age[idx] = randomAge ? Math.random() * this.wispPool.life[idx] : 0;
    const isStar = Math.random() < 0.34;
    this.wispPool.baseSize[idx] = isStar ? 0.34 + Math.random() * 0.36 : 0.14 + Math.random() * 0.22;
    this.wispPool.growth[idx] = burst ? 0.22 : 0.08;
    this.wispPool.maxAlpha[idx] = isStar ? 0.95 : 0.82;
    this.wispPool.rot[idx] = Math.random() * Math.PI;
    this.wispPool.rotVel[idx] = (Math.random() - 0.5) * 1.8;
    this.wispPool.kind[idx] = 1;
  }

  private spawnAuraMist(randomAge = false) {
    const idx = this.auraMistPool.allocate();
    const i3 = idx * 3;
    sampleEmitterSpawn(this.lastEmitter, _tmpPos, _tmpDir, 0.35);
    this.auraMistPool.pos[i3] = _tmpPos.x * 0.85;
    this.auraMistPool.pos[i3 + 1] = randomAge ? 0.5 + Math.random() * 3.2 : _tmpPos.y;
    this.auraMistPool.pos[i3 + 2] = _tmpPos.z * 0.85;
    this.auraMistPool.vel[i3] = (Math.random() - 0.5) * 0.35;
    this.auraMistPool.vel[i3 + 1] = 0.85 + Math.random() * 0.75;
    this.auraMistPool.vel[i3 + 2] = (Math.random() - 0.5) * 0.35;
    this.auraMistPool.life[idx] = 3.0 + Math.random() * 2.0;
    this.auraMistPool.age[idx] = randomAge ? Math.random() * this.auraMistPool.life[idx] : 0;
    this.auraMistPool.baseSize[idx] = 1.3 + Math.random() * 0.85;
    this.auraMistPool.growth[idx] = 1.85;
    this.auraMistPool.maxAlpha[idx] = 0.14;
    this.auraMistPool.rot[idx] = Math.random() * Math.PI * 2;
    this.auraMistPool.rotVel[idx] = (Math.random() - 0.5) * 0.5;
    this.auraMistPool.kind[idx] = 1;
  }

  private prewarm() {
    for (let i = 0; i < 120; i++) this.spawnWisp(false, true);
    for (let i = 0; i < 42; i++) this.spawnAuraMist(true);
  }

  trigger() {
    this.castPulse = 1.0;
    this.shockProg = 0.0;
    this.flashIntensity = 16.5;
    for (let i = 0; i < 75; i++) this.spawnWisp(true, false);
    for (let i = 0; i < 14; i++) this.spawnAuraMist(false);
  }

  reset() {
    this.castPulse = 0;
    this.shockProg = 1.0;
    this.wispPool.clear();
    this.auraMistPool.clear();
    this.prewarm();
  }

  update(dt: number, elapsed: number, params: FXParams, env: ParticleEnvUniforms) {
    const { physics, fields, colors, emitter, magicElement } = params;
    this.lastEmitter = emitter;

    if (this.activeElement !== magicElement) {
      this.activeElement = magicElement;
      this.castPulse = 0.75;
      this.shockProg = 0.15;
    }

    const sigilStyle = magicStyleToSigilIndex(magicElement);
    this.castPulse = Math.max(0, this.castPulse - dt * 1.15);
    this.shockProg = Math.min(1.0, this.shockProg + dt * 1.15);

    _colCore.set(colors.coreColor);
    _colMid.set(colors.midColor);
    _colOuter.set(colors.outerColor);

    const pulseBeat = 0.88 + 0.12 * Math.sin(elapsed * 3.2) + this.castPulse * 0.78;
    this.flashIntensity = THREE.MathUtils.lerp(
      this.flashIntensity,
      (6.2 + this.castPulse * 9.5) * colors.intensity,
      Math.min(1, dt * 4.5)
    );
    this.flashColor.copy(_colMid).lerp(_colCore, 0.32 + this.castPulse * 0.38);
    this.flashPos.set(0, 2.0 + Math.sin(elapsed * 2.1) * 0.2, 0);

    // Toggle signature 3D spell architecture per Magic FX Type
    const isArcane = magicElement === 'arcane';
    const isPortal = magicElement === 'portal';
    const isShield = magicElement === 'shield';
    const isBeam = magicElement === 'beam';
    const isBlackhole = magicElement === 'blackhole';
    const isPhoenix = magicElement === 'phoenix';
    const isFrost = magicElement === 'frost';
    const isEldritch = magicElement === 'eldritch';

    this.groundSigil.visible = !isPortal;
    this.crownSigil.visible = isArcane || isBeam || isEldritch;
    this.ribbonGroup.visible = isArcane || isPhoenix || isEldritch || isBeam;
    this.haloGroup.visible = isArcane || isPhoenix || isEldritch;
    this.portalGroup.visible = isPortal;
    this.shieldDome.visible = isShield;
    this.beamGroup.visible = isBeam;
    this.voidGroup.visible = isBlackhole;

    const baseScale = THREE.MathUtils.clamp(emitter.scale * physics.particleSize, 0.45, 2.5);
    const isMatte = env.renderPassIndex === 3;

    // 1. Ground & Crown Rune Sigils
    this.groundSigil.scale.set(baseScale * (isShield ? 0.98 : 1.0), 1, baseScale * (isShield ? 0.98 : 1.0));
    this.crownSigil.scale.set(baseScale * (isBeam ? 0.65 : 0.82), 1, baseScale * (isBeam ? 0.65 : 0.82));
    this.crownSigil.position.y = (isBeam ? 3.8 : 2.6) + physics.buoyancy * 0.28 + Math.sin(elapsed * 1.8) * 0.16;

    const updateSigilUniforms = (mat: THREE.ShaderMaterial, timeSign: number) => {
      mat.uniforms.uTime.value = elapsed * timeSign;
      mat.uniforms.uPulse.value = this.castPulse;
      mat.uniforms.uStyle.value = sigilStyle;
      mat.uniforms.uCoreColor.value.copy(_colCore);
      mat.uniforms.uMidColor.value.copy(_colMid);
      mat.uniforms.uOuterColor.value.copy(_colOuter);
      mat.uniforms.uIntensity.value = colors.intensity * (0.95 + this.castPulse * 0.5);
      mat.uniforms.uRenderPass.value = env.renderPassIndex;
    };
    updateSigilUniforms(this.sigilMat, 1.0);
    updateSigilUniforms(this.crownSigilMat, -1.25);

    // 2. Helical Ascending Energy Ribbons
    const spinRate = (isEldritch ? -0.9 : isPhoenix ? 0.85 : 0.58) + fields.vortex * 0.18;
    this.ribbonGroup.rotation.y += spinRate * dt;
    const ribWidthMul = isBeam ? 0.62 : isPhoenix ? 1.42 : 1.0;
    const ribWidthScale = THREE.MathUtils.clamp(emitter.scale * (0.85 + physics.particleSize * 0.2) * ribWidthMul, 0.4, 2.6);
    const ribHeightScale = THREE.MathUtils.clamp((0.68 + physics.buoyancy * 0.16 + this.castPulse * 0.2) * physics.particleSize * (isBeam ? 1.35 : 1.0), 0.45, 2.6);
    this.ribbonGroup.scale.set(ribWidthScale, ribHeightScale, ribWidthScale);
    for (const mat of this.ribbonMats) {
      mat.uniforms.uTime.value = elapsed * (isPhoenix ? 1.45 : 1.0);
      mat.uniforms.uPulse.value = this.castPulse;
      mat.uniforms.uCoreColor.value.copy(_colCore);
      mat.uniforms.uMidColor.value.copy(_colMid);
      mat.uniforms.uOuterColor.value.copy(_colOuter);
      mat.uniforms.uIntensity.value = colors.intensity * Math.min(1.5, physics.density * 0.92);
      mat.uniforms.uRenderPass.value = env.renderPassIndex;
    }

    // 3. Precessing Gyroscopic Halo Rings & Spell Core Orb
    this.haloGroup.position.y = 1.65 + physics.buoyancy * 0.24 + Math.sin(elapsed * 2.0) * 0.14;
    const haloScale = THREE.MathUtils.clamp(physics.particleSize * emitter.scale * (0.85 + this.castPulse * 0.22), 0.45, 2.2);
    this.haloGroup.scale.setScalar(haloScale);
    this.haloOuter.rotation.set(
      Math.PI * (isPhoenix ? 0.48 : 0.34) + Math.sin(elapsed * 0.9) * 0.35,
      elapsed * (0.9 + fields.vortex * 0.15),
      Math.cos(elapsed * 0.7) * 0.28
    );
    this.haloInner.rotation.set(
      -Math.PI * 0.38 + Math.cos(elapsed * 1.15) * 0.4,
      -elapsed * (1.35 + fields.vortex * 0.2),
      Math.sin(elapsed * 1.05) * 0.32
    );
    this.coreOrb.scale.setScalar(pulseBeat * (isEldritch ? 1.2 : 0.95));
    this.coreOrb.rotation.y = elapsed * 1.4;
    this.coreOrb.rotation.x = elapsed * 0.9;

    this.haloMat.color.copy(isMatte ? _tmpColor.setHex(0xffffff) : _colMid).lerp(isMatte ? _tmpColor : _colCore, 0.35);
    this.haloMat.opacity = Math.min(0.95, (0.58 + this.castPulse * 0.35) * Math.min(1.3, colors.intensity));
    this.coreOrbMat.color.copy(isMatte ? _tmpColor.setHex(0xffffff) : _colCore);

    // 4A. Mystic Dimensional Portal
    if (isPortal) {
      this.portalGroup.position.y = 2.15 + physics.buoyancy * 0.12 + Math.sin(elapsed * 1.6) * 0.08;
      this.portalGroup.scale.setScalar(baseScale * (0.95 + this.castPulse * 0.14));
      this.portalGroup.rotation.y = Math.sin(elapsed * 0.4) * 0.22;
      this.portalRing.rotation.z = -elapsed * 2.2;
      this.portalMat.uniforms.uTime.value = elapsed;
      this.portalMat.uniforms.uPulse.value = this.castPulse;
      this.portalMat.uniforms.uCoreColor.value.copy(_colCore);
      this.portalMat.uniforms.uMidColor.value.copy(_colMid);
      this.portalMat.uniforms.uOuterColor.value.copy(_colOuter);
      this.portalMat.uniforms.uIntensity.value = colors.intensity * 1.15;
      this.portalMat.uniforms.uRenderPass.value = env.renderPassIndex;
    }

    // 4B. 3D Hexagonal Rune Barrier Dome
    if (isShield) {
      this.shieldDome.scale.setScalar(baseScale * (0.96 + this.castPulse * 0.08));
      this.shieldMat.uniforms.uTime.value = elapsed;
      this.shieldMat.uniforms.uPulse.value = this.castPulse;
      this.shieldMat.uniforms.uCoreColor.value.copy(_colCore);
      this.shieldMat.uniforms.uMidColor.value.copy(_colMid);
      this.shieldMat.uniforms.uOuterColor.value.copy(_colOuter);
      this.shieldMat.uniforms.uIntensity.value = colors.intensity * 1.15;
      this.shieldMat.uniforms.uRenderPass.value = env.renderPassIndex;
    }

    // 4C. Vertical Astral Summoning Pillar Beam
    if (isBeam) {
      const bScale = baseScale * (0.92 + this.castPulse * 0.22);
      this.beamGroup.scale.set(bScale, 1.0 + physics.buoyancy * 0.08, bScale);
      this.beamMat.uniforms.uTime.value = elapsed;
      this.beamMat.uniforms.uPulse.value = this.castPulse;
      this.beamMat.uniforms.uCoreColor.value.copy(_colCore);
      this.beamMat.uniforms.uMidColor.value.copy(_colMid);
      this.beamMat.uniforms.uOuterColor.value.copy(_colOuter);
      this.beamMat.uniforms.uIntensity.value = colors.intensity * 1.12;
      this.beamMat.uniforms.uRenderPass.value = env.renderPassIndex;

      for (let i = 0; i < this.beamRings.length; i++) {
        const phase = (elapsed * 0.72 + i / this.beamRings.length) % 1.0;
        this.beamRings[i].position.y = 0.25 + phase * 6.2;
        const rScale = 1.05 - phase * 0.32 + this.castPulse * 0.18;
        this.beamRings[i].scale.setScalar(rScale);
      }
    }

    // 4D. Void Singularity (Black-Hole Core + Relativistic Accretion Disk)
    if (isBlackhole) {
      this.voidGroup.position.y = 2.1 + physics.buoyancy * 0.1 + Math.sin(elapsed * 1.3) * 0.08;
      this.voidGroup.scale.setScalar(baseScale * (0.94 + this.castPulse * 0.14));
      this.voidCore.scale.setScalar(0.95 + 0.06 * Math.sin(elapsed * 4.0) + this.castPulse * 0.16);
      this.voidDisk.rotation.y = elapsed * (0.65 + fields.vortex * 0.12);

      const syncVoidMat = (m: THREE.ShaderMaterial) => {
        m.uniforms.uTime.value = elapsed;
        m.uniforms.uPulse.value = this.castPulse;
        m.uniforms.uCoreColor.value.copy(_colCore);
        m.uniforms.uMidColor.value.copy(_colMid);
        m.uniforms.uOuterColor.value.copy(_colOuter);
        m.uniforms.uIntensity.value = colors.intensity * 1.18;
        m.uniforms.uRenderPass.value = env.renderPassIndex;
      };
      syncVoidMat(this.voidCoreMat);
      syncVoidMat(this.voidDiskMat);
    }

    // 5. Levitating Faceted Crystals (adapts formation by Magic FX Type)
    this.crystalMesh.visible = !isMatte && !isPortal;
    if (this.crystalMesh.visible) {
      if (isBlackhole) {
        this.crystalMat.color.setHex(0x140d1c);
        this.crystalMat.emissive.copy(_colMid);
      } else {
        this.crystalMat.color.copy(_colMid).lerp(_colCore, 0.35);
        this.crystalMat.emissive.copy(_colOuter).lerp(_colMid, 0.55);
      }
      this.crystalMat.emissiveIntensity = (0.55 + this.castPulse * 1.1) * colors.intensity;

      const activeCrystals = Math.min(
        this.crystals.length,
        Math.max(8, Math.floor(this.crystals.length * Math.min(1.0, physics.density * 0.85)))
      );
      for (let i = 0; i < this.crystals.length; i++) {
        const c = this.crystals[i];
        if (i >= activeCrystals) {
          _tmpScale.set(0.0001, 0.0001, 0.0001);
          _tmpPos.set(0, -10, 0);
          _tmpMat.compose(_tmpPos, c.quat, _tmpScale);
          this.crystalMesh.setMatrixAt(i, _tmpMat);
          continue;
        }
        const vortexMul = 1.0 + fields.vortex * 0.22;
        c.angle += c.orbitSpeed * vortexMul * (isBlackhole ? 1.5 : 1.0) * dt;
        const radPulse = 1.0 + this.castPulse * 0.38 + Math.sin(elapsed * 2.2 + c.bobPhase) * 0.08;

        let rad = c.radius * emitter.scale * radPulse;
        let y = Math.max(
          0.35,
          c.baseY * (0.72 + physics.buoyancy * 0.14) + Math.sin(elapsed * 2.4 + c.bobPhase) * c.bobAmp
        );

        if (isFrost) {
          rad = (1.35 + (i % 3) * 0.52) * emitter.scale * radPulse;
          y = 0.45 + (i % 3) * 0.42 + Math.sin(elapsed * 1.8 + c.bobPhase) * 0.14;
        } else if (isShield) {
          rad = 2.92 * emitter.scale * radPulse;
          y = 0.75 + ((i % 4) / 4) * 1.7 + Math.sin(elapsed * 2.0 + c.bobPhase) * 0.18;
        } else if (isBlackhole) {
          rad = (1.25 + (i % 4) * 0.48) * emitter.scale * radPulse;
          y = 2.1 + Math.sin(c.angle) * rad * 0.26 + Math.sin(elapsed * 2.6 + c.bobPhase) * 0.12;
        } else if (isBeam) {
          rad = (1.35 + (i % 2) * 0.55) * emitter.scale;
          y = 0.5 + ((c.baseY + elapsed * 0.85) % 4.5);
        }

        const x = Math.cos(c.angle) * rad;
        const z = Math.sin(c.angle) * rad;

        _deltaQuat.setFromAxisAngle(c.spinAxis, c.spinSpeed * dt);
        c.quat.premultiply(_deltaQuat).normalize();
        _tmpPos.set(x, y, z);
        const frostStretch = isFrost ? 1.45 : 1.0;
        _tmpScale.set(
          c.scale.x * physics.particleSize * (0.85 + this.castPulse * 0.2),
          c.scale.y * frostStretch * physics.particleSize * (0.85 + this.castPulse * 0.2),
          c.scale.z * physics.particleSize * (0.85 + this.castPulse * 0.2)
        );
        _tmpMat.compose(_tmpPos, c.quat, _tmpScale);
        this.crystalMesh.setMatrixAt(i, _tmpMat);
      }
      this.crystalMesh.instanceMatrix.needsUpdate = true;
    }

    // 6. Emit & Simulate Starburst Mana Wisps & Ethereal Aura Mist
    const rate = (isPortal || isPhoenix ? 76 : 56) * physics.density;
    this.emitAcc += dt * rate;
    while (this.emitAcc >= 1) {
      this.spawnWisp(false, false);
      if (Math.random() < 0.24) this.spawnAuraMist(false);
      this.emitAcc -= 1;
    }

    const dragFactor = Math.exp(-physics.drag * 1.15 * dt);
    const wp = this.wispPool;
    for (let i = 0; i < wp.maxCount; i++) {
      if (wp.kind[i] === 0) continue;
      wp.age[i] += dt;
      const t = wp.age[i] / wp.life[i];
      if (t >= 1.0) {
        wp.kind[i] = 0;
        wp.alpha[i] = 0;
        continue;
      }
      const i3 = i * 3;
      const wx = wp.pos[i3];
      const wy = wp.pos[i3 + 1];
      const wz = wp.pos[i3 + 2];
      sampleForceField(wx, wy, wz, elapsed, fields, _fieldVec);

      if (isBlackhole) {
        const dx = -wx;
        const dy = 2.1 - wy;
        const dz = -wz;
        const dist = Math.max(0.35, Math.hypot(dx, dy, dz));
        const pull = 6.5 / (dist * dist * 0.25 + 0.45);
        wp.vel[i3] = (wp.vel[i3] + (dx / dist) * pull * dt + (-dz / dist) * 2.2 * dt) * dragFactor;
        wp.vel[i3 + 1] = (wp.vel[i3 + 1] + (dy / dist) * pull * dt) * dragFactor;
        wp.vel[i3 + 2] = (wp.vel[i3 + 2] + (dz / dist) * pull * dt + (dx / dist) * 2.2 * dt) * dragFactor;
        if (dist < 0.55) {
          wp.kind[i] = 0;
          wp.alpha[i] = 0;
          continue;
        }
      } else if (isPortal) {
        wp.vel[i3] = (wp.vel[i3] + _fieldVec.x * 0.5 * dt) * dragFactor;
        wp.vel[i3 + 1] = (wp.vel[i3 + 1] + (physics.gravity * 0.45 - 1.6) * dt) * dragFactor;
        wp.vel[i3 + 2] = (wp.vel[i3 + 2] + _fieldVec.z * 0.5 * dt) * dragFactor;
      } else {
        const lift = (isBeam ? physics.buoyancy * 1.15 : physics.buoyancy * 0.42) + physics.gravity * 0.08;
        wp.vel[i3] = (wp.vel[i3] + _fieldVec.x * 0.85 * dt) * dragFactor;
        wp.vel[i3 + 1] = (wp.vel[i3 + 1] + (lift + _fieldVec.y * 0.45) * dt) * dragFactor;
        wp.vel[i3 + 2] = (wp.vel[i3 + 2] + _fieldVec.z * 0.85 * dt) * dragFactor;
      }

      wp.pos[i3] += wp.vel[i3] * dt;
      wp.pos[i3 + 1] = Math.max(0.14, wp.pos[i3 + 1] + wp.vel[i3 + 1] * dt);
      wp.pos[i3 + 2] += wp.vel[i3 + 2] * dt;
      wp.rot[i] += wp.rotVel[i] * dt;

      wp.color[i3] = 1.0;
      wp.color[i3 + 1] = 1.0;
      wp.color[i3 + 2] = 1.0;
      wp.emissive[i] = 0.82 + this.castPulse * 0.55;
      wp.size[i] = (wp.baseSize[i] + wp.growth[i] * t) * physics.particleSize;
      wp.alpha[i] = wp.maxAlpha[i] * Math.min(1, t * 5.0) * Math.pow(1 - t, 1.35);
    }
    wp.markDirty();
    syncParticleMaterialEnv(wp.material, env, colors);

    const mp = this.auraMistPool;
    for (let i = 0; i < mp.maxCount; i++) {
      if (mp.kind[i] === 0) continue;
      mp.age[i] += dt;
      const t = mp.age[i] / mp.life[i];
      if (t >= 1.0) {
        mp.kind[i] = 0;
        mp.alpha[i] = 0;
        continue;
      }
      const i3 = i * 3;
      sampleForceField(mp.pos[i3], mp.pos[i3 + 1], mp.pos[i3 + 2], elapsed, fields, _fieldVec);
      mp.vel[i3] = (mp.vel[i3] + _fieldVec.x * 0.65 * dt) * dragFactor;
      mp.vel[i3 + 1] = (mp.vel[i3 + 1] + physics.buoyancy * 0.25 * dt) * dragFactor;
      mp.vel[i3 + 2] = (mp.vel[i3 + 2] + _fieldVec.z * 0.65 * dt) * dragFactor;
      mp.pos[i3] += mp.vel[i3] * dt;
      mp.pos[i3 + 1] = Math.max(0.22, mp.pos[i3 + 1] + mp.vel[i3 + 1] * dt);
      mp.pos[i3 + 2] += mp.vel[i3 + 2] * dt;
      mp.rot[i] += mp.rotVel[i] * dt;

      mp.color[i3] = 1.0;
      mp.color[i3 + 1] = 1.0;
      mp.color[i3 + 2] = 1.0;
      mp.emissive[i] = 0.4;
      mp.size[i] = (mp.baseSize[i] + mp.growth[i] * t) * physics.particleSize;
      mp.alpha[i] = mp.maxAlpha[i] * Math.sin(t * Math.PI) * Math.min(1.4, physics.density);
    }
    mp.markDirty();
    syncParticleMaterialEnv(mp.material, env, colors);

    // 7. Update Spell-Cast Shockwave Ring
    this.shockwaveMat.uniforms.uProgress.value = this.shockProg;
    this.shockwaveMat.uniforms.uColor.value.copy(_colMid);
    this.shockwaveMat.uniforms.uCoreColor.value.copy(_colCore);
    this.shockwaveMat.uniforms.uRenderPass.value = env.renderPassIndex;
    this.shockwaveMesh.visible = this.shockProg < 0.99;
  }

  getFlashIntensity() {
    return this.flashIntensity;
  }
  getFlashColor(out: THREE.Color) {
    out.copy(this.flashColor);
  }
  getFlashPosition(out: THREE.Vector3) {
    out.copy(this.flashPos);
  }
  setParticleTexture(texture: THREE.Texture, blending: BlendingMode) {
    this.wispPool.setTexture(texture, blending, true);
    this.auraMistPool.setTexture(texture, blending, true);
  }
  setVisible(visible: boolean) {
    this.group.visible = visible;
  }
  dispose() {
    this.groundSigil.geometry.dispose();
    this.crownSigil.geometry.dispose();
    this.sigilMat.dispose();
    this.crownSigilMat.dispose();
    this.ribbonGeo.dispose();
    for (const m of this.ribbonMats) m.dispose();
    this.haloOuter.geometry.dispose();
    this.haloInner.geometry.dispose();
    this.haloMat.dispose();
    this.coreOrb.geometry.dispose();
    this.coreOrbMat.dispose();
    this.portalDisk.geometry.dispose();
    this.portalMat.dispose();
    this.portalRing.geometry.dispose();
    this.shieldDome.geometry.dispose();
    this.shieldMat.dispose();
    this.beamOuter.geometry.dispose();
    this.beamInner.geometry.dispose();
    this.beamMat.dispose();
    if (this.beamRings[0]) this.beamRings[0].geometry.dispose();
    this.voidCore.geometry.dispose();
    this.voidCoreMat.dispose();
    this.voidDisk.geometry.dispose();
    this.voidDiskMat.dispose();
    this.crystalMesh.geometry.dispose();
    this.crystalMat.dispose();
    this.wispPool.dispose();
    this.auraMistPool.dispose();
    this.shockwaveMesh.geometry.dispose();
    this.shockwaveMat.dispose();
  }
}

// ---------------------------------------------------------------------------
// 5. RAIN SIMULATION (Emitter-Shaped Falling Streaks + Wet Floor Ripples + Spray)
// ---------------------------------------------------------------------------
export class RainSimulation implements FXSimulation {
  public group = new THREE.Group();
  private maxDrops = 1600;
  private dropPos: Float32Array;
  private dropVel: Float32Array;
  private linePositions: Float32Array;
  private lineGeo: THREE.BufferGeometry;
  private lineMat: THREE.LineBasicMaterial;
  private rainLines: THREE.LineSegments;

  private maxRings = 95;
  private ringMesh: THREE.InstancedMesh;
  private ringMat: THREE.MeshBasicMaterial;
  private ringAge: Float32Array;
  private ringPos: Float32Array;
  private ringCursor = 0;

  private sprayPool: ParticlePool;
  private gustBoost = 0;
  private lastEmitter: EmitterParams = { type: 'box', scale: 1.4, showGizmo: false };

  constructor(texture: THREE.Texture) {
    this.dropPos = new Float32Array(this.maxDrops * 3);
    this.dropVel = new Float32Array(this.maxDrops * 3);
    this.linePositions = new Float32Array(this.maxDrops * 6);

    this.lineGeo = new THREE.BufferGeometry();
    this.lineGeo.setAttribute('position', new THREE.BufferAttribute(this.linePositions, 3));
    this.lineMat = new THREE.LineBasicMaterial({
      color: 0xaad2f5,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.rainLines = new THREE.LineSegments(this.lineGeo, this.lineMat);
    this.rainLines.frustumCulled = false;

    const ringGeo = new THREE.RingGeometry(0.055, 0.085, 20);
    ringGeo.rotateX(-Math.PI / 2);
    this.ringMat = new THREE.MeshBasicMaterial({
      color: 0xb8dcff,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.ringMesh = new THREE.InstancedMesh(ringGeo, this.ringMat, this.maxRings);
    this.ringMesh.frustumCulled = false;
    this.ringAge = new Float32Array(this.maxRings).fill(99);
    this.ringPos = new Float32Array(this.maxRings * 2);

    this.sprayPool = new ParticlePool(320, texture, 'normal');
    this.group.add(this.rainLines, this.ringMesh, this.sprayPool.points);
    this.seedDrops();
  }

  private respawnDrop(i: number, randomHeight: boolean) {
    const i3 = i * 3;
    const s = Math.max(0.4, this.lastEmitter.scale);
    const type = this.lastEmitter.type;
    let x = 0;
    let z = 0;

    if (type === 'point') {
      const a = Math.random() * Math.PI * 2;
      const r = Math.sqrt(Math.random()) * 2.2 * s;
      x = Math.cos(a) * r;
      z = Math.sin(a) * r;
    } else if (type === 'ring') {
      const a = Math.random() * Math.PI * 2;
      const r = (2.1 + (Math.random() - 0.5) * 0.65) * s;
      x = Math.cos(a) * r;
      z = Math.sin(a) * r;
    } else if (type === 'line') {
      x = (Math.random() * 2 - 1) * 4.5 * s;
      z = (Math.random() - 0.5) * 0.9 * s;
    } else if (type === 'sphere' || type === 'cone') {
      const a = Math.random() * Math.PI * 2;
      const r = Math.sqrt(Math.random()) * 3.8 * s;
      x = Math.cos(a) * r;
      z = Math.sin(a) * r;
    } else {
      // box
      x = (Math.random() - 0.5) * 11.5 * s;
      z = (Math.random() - 0.5) * 8.5 * s;
    }

    this.dropPos[i3] = x;
    this.dropPos[i3 + 1] = randomHeight ? Math.random() * 12.0 : 9.8 + Math.random() * 2.8;
    this.dropPos[i3 + 2] = z;
    this.dropVel[i3] = 0;
    this.dropVel[i3 + 1] = -12.0 - Math.random() * 5.0;
    this.dropVel[i3 + 2] = 0;
  }

  private seedDrops() {
    for (let i = 0; i < this.maxDrops; i++) this.respawnDrop(i, true);
  }

  private spawnSplash(x: number, z: number, bounce: number) {
    const rIdx = this.ringCursor;
    this.ringCursor = (this.ringCursor + 1) % this.maxRings;
    this.ringAge[rIdx] = 0;
    this.ringPos[rIdx * 2] = x;
    this.ringPos[rIdx * 2 + 1] = z;

    for (let k = 0; k < 2; k++) {
      const sIdx = this.sprayPool.allocate();
      const s3 = sIdx * 3;
      const a = Math.random() * Math.PI * 2;
      const sp = 0.5 + Math.random() * 1.1;
      this.sprayPool.pos[s3] = x;
      this.sprayPool.pos[s3 + 1] = 0.05;
      this.sprayPool.pos[s3 + 2] = z;
      this.sprayPool.vel[s3] = Math.cos(a) * sp;
      this.sprayPool.vel[s3 + 1] = (1.1 + Math.random() * 1.6) * Math.max(0.25, bounce);
      this.sprayPool.vel[s3 + 2] = Math.sin(a) * sp;
      this.sprayPool.age[sIdx] = 0;
      this.sprayPool.life[sIdx] = 0.28 + Math.random() * 0.25;
      this.sprayPool.baseSize[sIdx] = 0.08 + Math.random() * 0.08;
      this.sprayPool.maxAlpha[sIdx] = 0.55;
      this.sprayPool.kind[sIdx] = 1;
    }
  }

  trigger() {
    this.gustBoost = 1.0;
  }

  reset() {
    this.gustBoost = 0;
    this.seedDrops();
    this.sprayPool.clear();
  }

  update(dt: number, elapsed: number, params: FXParams, env: ParticleEnvUniforms) {
    const { physics, fields, colors, emitter } = params;
    this.lastEmitter = emitter;
    this.gustBoost = Math.max(0, this.gustBoost - dt * 0.65);

    const activeDrops = Math.min(this.maxDrops, Math.floor(850 * physics.density));
    const angleRad = (fields.windAngle * Math.PI) / 180;
    const gustX = Math.cos(angleRad) * this.gustBoost * 9.0;
    const gustZ = Math.sin(angleRad) * this.gustBoost * 9.0;
    const streakScale = 0.032 * physics.particleSize;
    const gravY = Math.min(-2.5, physics.gravity * 1.15);

    for (let i = 0; i < this.maxDrops; i++) {
      const i6 = i * 6;
      if (i >= activeDrops) {
        this.linePositions[i6 + 1] = -50;
        this.linePositions[i6 + 4] = -50;
        continue;
      }

      const i3 = i * 3;
      sampleForceField(this.dropPos[i3], this.dropPos[i3 + 1], this.dropPos[i3 + 2], elapsed, fields, _fieldVec);
      const targetVx = _fieldVec.x * 0.85 + gustX;
      const targetVz = _fieldVec.z * 0.85 + gustZ;

      this.dropVel[i3] += (targetVx - this.dropVel[i3]) * Math.min(1, dt * 4.5);
      this.dropVel[i3 + 1] = Math.max(-28, this.dropVel[i3 + 1] + gravY * dt);
      this.dropVel[i3 + 2] += (targetVz - this.dropVel[i3 + 2]) * Math.min(1, dt * 4.5);

      this.dropPos[i3] += this.dropVel[i3] * dt;
      this.dropPos[i3 + 1] += this.dropVel[i3 + 1] * dt;
      this.dropPos[i3 + 2] += this.dropVel[i3 + 2] * dt;

      if (this.dropPos[i3 + 1] <= 0.03) {
        if (Math.random() < 0.24) {
          this.spawnSplash(this.dropPos[i3], this.dropPos[i3 + 2], physics.buoyancy);
        }
        this.respawnDrop(i, false);
      }

      const px = this.dropPos[i3];
      const py = this.dropPos[i3 + 1];
      const pz = this.dropPos[i3 + 2];
      this.linePositions[i6] = px;
      this.linePositions[i6 + 1] = py;
      this.linePositions[i6 + 2] = pz;
      this.linePositions[i6 + 3] = px - this.dropVel[i3] * streakScale;
      this.linePositions[i6 + 4] = py - this.dropVel[i3 + 1] * streakScale;
      this.linePositions[i6 + 5] = pz - this.dropVel[i3 + 2] * streakScale;
    }

    (this.lineGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;

    if (env.renderPassIndex === 3) {
      this.lineMat.color.set('#ffffff');
      this.ringMat.color.set('#ffffff');
    } else {
      _colCore.set(colors.coreColor);
      _colMid.set(colors.midColor);
      this.lineMat.color.copy(_colMid).lerp(_colCore, 0.4).multiplyScalar(Math.min(1.5, colors.intensity));
      this.ringMat.color.copy(_colCore);
    }

    for (let i = 0; i < this.maxRings; i++) {
      if (this.ringAge[i] >= 0.48) {
        _tmpScale.set(0.001, 0.001, 0.001);
        _tmpPos.set(0, -10, 0);
        _tmpQuat.identity();
        _tmpMat.compose(_tmpPos, _tmpQuat, _tmpScale);
        this.ringMesh.setMatrixAt(i, _tmpMat);
        continue;
      }
      this.ringAge[i] += dt;
      const t = this.ringAge[i] / 0.48;
      const sc = 0.6 + t * 3.6;
      _tmpPos.set(this.ringPos[i * 2], 0.025, this.ringPos[i * 2 + 1]);
      _tmpQuat.identity();
      _tmpScale.set(sc, 1, sc);
      _tmpMat.compose(_tmpPos, _tmpQuat, _tmpScale);
      this.ringMesh.setMatrixAt(i, _tmpMat);
    }
    this.ringMesh.instanceMatrix.needsUpdate = true;

    const sp = this.sprayPool;
    _colCore.set(colors.coreColor);
    _colOuter.set(colors.outerColor);
    for (let i = 0; i < sp.maxCount; i++) {
      if (sp.kind[i] === 0) continue;
      sp.age[i] += dt;
      const t = sp.age[i] / sp.life[i];
      if (t >= 1.0) {
        sp.kind[i] = 0;
        sp.alpha[i] = 0;
        continue;
      }
      const i3 = i * 3;
      sp.vel[i3 + 1] += physics.gravity * 0.7 * dt;
      sp.pos[i3] += sp.vel[i3] * dt;
      sp.pos[i3 + 1] = Math.max(0.03, sp.pos[i3 + 1] + sp.vel[i3 + 1] * dt);
      sp.pos[i3 + 2] += sp.vel[i3 + 2] * dt;
      _tmpColor.copy(_colCore).lerp(_colOuter, t * 0.5);
      sp.color[i3] = _tmpColor.r;
      sp.color[i3 + 1] = _tmpColor.g;
      sp.color[i3 + 2] = _tmpColor.b;
      sp.emissive[i] = 0.18;
      sp.size[i] = sp.baseSize[i] * physics.particleSize;
      sp.alpha[i] = sp.maxAlpha[i] * (1.0 - t);
    }
    sp.markDirty();
    syncParticleMaterialEnv(sp.material, env);
  }

  setParticleTexture(texture: THREE.Texture, blending: BlendingMode) {
    this.sprayPool.setTexture(texture, blending, false);
  }
  setVisible(visible: boolean) {
    this.group.visible = visible;
  }
  dispose() {
    this.lineGeo.dispose();
    this.lineMat.dispose();
    this.ringMesh.geometry.dispose();
    this.ringMat.dispose();
    this.sprayPool.dispose();
  }
}

// ---------------------------------------------------------------------------
// 6. SPARKS SIMULATION (Emitter-Driven Welding Shower + Custom Color Ramp)
// ---------------------------------------------------------------------------
export class SparksSimulation implements FXSimulation {
  public group = new THREE.Group();
  private maxSparks = 900;
  private pos: Float32Array;
  private vel: Float32Array;
  private age: Float32Array;
  private life: Float32Array;
  private active: Uint8Array;
  private canSplit: Uint8Array;
  private cursor = 0;

  private streakPos: Float32Array;
  private streakCol: Float32Array;
  private streakGeo: THREE.BufferGeometry;
  private streakMat: THREE.LineBasicMaterial;
  private streaks: THREE.LineSegments;

  private tipPool: ParticlePool;
  private emitAcc = 0;
  private burstFlash = 0;
  private flashPos = new THREE.Vector3(0, 0.55, 0);
  private flashColor = new THREE.Color('#ff9c33');
  private lastEmitter: EmitterParams = { type: 'point', scale: 1.0, showGizmo: false };

  constructor(texture: THREE.Texture) {
    this.pos = new Float32Array(this.maxSparks * 3);
    this.vel = new Float32Array(this.maxSparks * 3);
    this.age = new Float32Array(this.maxSparks);
    this.life = new Float32Array(this.maxSparks);
    this.active = new Uint8Array(this.maxSparks);
    this.canSplit = new Uint8Array(this.maxSparks);

    this.streakPos = new Float32Array(this.maxSparks * 6);
    this.streakCol = new Float32Array(this.maxSparks * 6);
    this.streakGeo = new THREE.BufferGeometry();
    this.streakGeo.setAttribute('position', new THREE.BufferAttribute(this.streakPos, 3));
    this.streakGeo.setAttribute('color', new THREE.BufferAttribute(this.streakCol, 3));

    this.streakMat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.streaks = new THREE.LineSegments(this.streakGeo, this.streakMat);
    this.streaks.frustumCulled = false;
    this.streaks.renderOrder = 3;

    this.tipPool = new ParticlePool(this.maxSparks, texture, 'additive');
    this.tipPool.points.renderOrder = 4;

    this.group.add(this.streaks, this.tipPool.points);
    this.prewarm();
  }

  private alloc(): number {
    for (let i = 0; i < this.maxSparks; i++) {
      const idx = (this.cursor + i) % this.maxSparks;
      if (this.active[idx] === 0) {
        this.cursor = (idx + 1) % this.maxSparks;
        return idx;
      }
    }
    const idx = this.cursor;
    this.cursor = (this.cursor + 1) % this.maxSparks;
    return idx;
  }

  private spawnSpark(
    ox: number,
    oy: number,
    oz: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    allowSplit: boolean
  ) {
    const idx = this.alloc();
    const i3 = idx * 3;
    this.pos[i3] = ox;
    this.pos[i3 + 1] = oy;
    this.pos[i3 + 2] = oz;
    this.vel[i3] = vx;
    this.vel[i3 + 1] = vy;
    this.vel[i3 + 2] = vz;
    this.age[idx] = 0;
    this.life[idx] = life;
    this.active[idx] = 1;
    this.canSplit[idx] = allowSplit ? 1 : 0;
  }

  private emitFromSource(emitter: EmitterParams, burst = false) {
    sampleEmitterSpawn(emitter, _tmpPos, _tmpDir, 0.4);
    const speed = burst ? 6.5 + Math.random() * 10.5 : 4.2 + Math.random() * 6.8;
    const vx = _tmpDir.x * speed + (Math.random() - 0.5) * 1.8;
    const vy = Math.max(1.2, _tmpDir.y * speed + 1.4);
    const vz = _tmpDir.z * speed + (Math.random() - 0.5) * 1.8;
    this.spawnSpark(_tmpPos.x, _tmpPos.y, _tmpPos.z, vx, vy, vz, 0.75 + Math.random() * 1.35, true);
  }

  private prewarm() {
    for (let i = 0; i < 120; i++) {
      this.emitFromSource(this.lastEmitter, false);
    }
  }

  trigger() {
    this.burstFlash = 1.0;
    for (let i = 0; i < 240; i++) {
      this.emitFromSource(this.lastEmitter, true);
    }
  }

  reset() {
    this.active.fill(0);
    this.tipPool.clear();
    this.prewarm();
  }

  update(dt: number, elapsed: number, params: FXParams, env: ParticleEnvUniforms) {
    const { physics, fields, colors, emitter } = params;
    this.lastEmitter = emitter;
    this.burstFlash = Math.max(0, this.burstFlash - dt * 2.4);

    const sputter = 0.72 + 0.28 * Math.sin(elapsed * 23.0) * Math.cos(elapsed * 9.7);
    const rate = 210 * physics.density * sputter;
    this.emitAcc += dt * rate;
    while (this.emitAcc >= 1) {
      this.emitFromSource(emitter, false);
      this.emitAcc -= 1;
    }

    _colCore.set(colors.coreColor);
    _colMid.set(colors.midColor);
    _colOuter.set(colors.outerColor);
    this.flashColor.copy(_colMid);

    const dragFactor = Math.exp(-physics.drag * 0.9 * dt);
    const bounce = THREE.MathUtils.clamp(physics.buoyancy, 0.05, 0.92);
    const streakLen = 0.044 * physics.particleSize;
    const tp = this.tipPool;
    const isMatte = env.renderPassIndex === 3;

    for (let i = 0; i < this.maxSparks; i++) {
      const i6 = i * 6;
      const i3 = i * 3;
      if (this.active[i] === 0) {
        this.streakPos[i6 + 1] = -50;
        this.streakPos[i6 + 4] = -50;
        tp.alpha[i] = 0;
        continue;
      }

      this.age[i] += dt;
      const t = this.age[i] / this.life[i];
      if (t >= 1.0) {
        this.active[i] = 0;
        this.streakPos[i6 + 1] = -50;
        this.streakPos[i6 + 4] = -50;
        tp.alpha[i] = 0;
        continue;
      }

      sampleForceField(this.pos[i3], this.pos[i3 + 1], this.pos[i3 + 2], elapsed, fields, _fieldVec);
      this.vel[i3] = (this.vel[i3] + _fieldVec.x * 0.75 * dt) * dragFactor;
      this.vel[i3 + 1] = (this.vel[i3 + 1] + (physics.gravity + _fieldVec.y * 0.5) * dt) * dragFactor;
      this.vel[i3 + 2] = (this.vel[i3 + 2] + _fieldVec.z * 0.75 * dt) * dragFactor;

      this.pos[i3] += this.vel[i3] * dt;
      this.pos[i3 + 1] += this.vel[i3 + 1] * dt;
      this.pos[i3 + 2] += this.vel[i3 + 2] * dt;

      if (this.pos[i3 + 1] <= 0.03) {
        this.pos[i3 + 1] = 0.03;
        const impactVy = Math.abs(this.vel[i3 + 1]);
        this.vel[i3 + 1] = impactVy * bounce * (0.75 + Math.random() * 0.4);
        this.vel[i3] *= 0.76;
        this.vel[i3 + 2] *= 0.76;

        if (this.canSplit[i] === 1 && impactVy > 2.8 && Math.random() < 0.36) {
          this.canSplit[i] = 0;
          for (let s = 0; s < 2; s++) {
            const sa = Math.random() * Math.PI * 2;
            const sSpd = 1.6 + Math.random() * 2.8;
            this.spawnSpark(
              this.pos[i3],
              0.05,
              this.pos[i3 + 2],
              this.vel[i3] * 0.5 + Math.cos(sa) * sSpd,
              1.4 + Math.random() * 2.4 * bounce,
              this.vel[i3 + 2] * 0.5 + Math.sin(sa) * sSpd,
              0.28 + Math.random() * 0.35,
              false
            );
          }
        }
      }

      const px = this.pos[i3];
      const py = this.pos[i3 + 1];
      const pz = this.pos[i3 + 2];

      this.streakPos[i6] = px;
      this.streakPos[i6 + 1] = py;
      this.streakPos[i6 + 2] = pz;
      this.streakPos[i6 + 3] = px - this.vel[i3] * streakLen;
      this.streakPos[i6 + 4] = Math.max(0.02, py - this.vel[i3 + 1] * streakLen);
      this.streakPos[i6 + 5] = pz - this.vel[i3 + 2] * streakLen;

      const fade = Math.pow(1.0 - t, 0.75);
      if (isMatte) {
        this.streakCol[i6] = fade;
        this.streakCol[i6 + 1] = fade;
        this.streakCol[i6 + 2] = fade;
        this.streakCol[i6 + 3] = fade * 0.35;
        this.streakCol[i6 + 4] = fade * 0.35;
        this.streakCol[i6 + 5] = fade * 0.35;
      } else {
        _tmpColor.copy(_colCore).lerp(_colMid, Math.min(1, t * 1.15));
        this.streakCol[i6] = _tmpColor.r * fade * colors.intensity;
        this.streakCol[i6 + 1] = _tmpColor.g * fade * colors.intensity;
        this.streakCol[i6 + 2] = _tmpColor.b * fade * colors.intensity;

        _tmpColor.copy(_colMid).lerp(_colOuter, Math.min(1, 0.35 + t * 0.65));
        this.streakCol[i6 + 3] = _tmpColor.r * fade * 0.55 * colors.intensity;
        this.streakCol[i6 + 4] = _tmpColor.g * fade * 0.55 * colors.intensity;
        this.streakCol[i6 + 5] = _tmpColor.b * fade * 0.55 * colors.intensity;
      }

      tp.pos[i3] = px;
      tp.pos[i3 + 1] = py;
      tp.pos[i3 + 2] = pz;
      _tmpColor.copy(_colCore).lerp(_colMid, Math.min(1, t * 1.25));
      tp.color[i3] = _tmpColor.r * colors.intensity;
      tp.color[i3 + 1] = _tmpColor.g * colors.intensity;
      tp.color[i3 + 2] = _tmpColor.b * colors.intensity;
      tp.emissive[i] = 1.0;
      tp.size[i] = (0.09 + (1.0 - t) * 0.08) * physics.particleSize;
      tp.alpha[i] = fade * 0.92;
    }

    (this.streakGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.streakGeo.attributes.color as THREE.BufferAttribute).needsUpdate = true;
    tp.markDirty();
    syncParticleMaterialEnv(tp.material, env);
  }

  getFlashIntensity() {
    return 3.8 + this.burstFlash * 10.5;
  }
  getFlashColor(out: THREE.Color) {
    out.copy(this.flashColor);
  }
  getFlashPosition(out: THREE.Vector3) {
    out.copy(this.flashPos);
  }
  setParticleTexture(texture: THREE.Texture, blending: BlendingMode) {
    this.tipPool.setTexture(texture, blending, true);
  }
  setVisible(visible: boolean) {
    this.group.visible = visible;
  }
  dispose() {
    this.streakGeo.dispose();
    this.streakMat.dispose();
    this.tipPool.dispose();
  }
}

// ---------------------------------------------------------------------------
// 7. LIGHTNING SIMULATION (3D Fractal Branching Plasma Ribbons + Strobe + Sparks)
// ---------------------------------------------------------------------------
interface LightningSegment {
  a: THREE.Vector3;
  b: THREE.Vector3;
  width: number;
  intensity: number;
}

interface LightningBolt {
  segments: LightningSegment[];
  age: number;
  life: number;
  impactPos: THREE.Vector3;
}

export class LightningSimulation implements FXSimulation {
  public group = new THREE.Group();
  private maxQuads = 2400;
  private positions: Float32Array;
  private crossAttr: Float32Array;
  private alphaAttr: Float32Array;
  private geo: THREE.BufferGeometry;
  private mat: THREE.ShaderMaterial;
  private mesh: THREE.Mesh;

  private bolts: LightningBolt[] = [];
  private sparkPool: ParticlePool;
  private strikeTimer = 0;
  private flashIntensity = 0;
  private flashPos = new THREE.Vector3(0, 2.4, 0);
  private flashColor = new THREE.Color('#7db8ff');
  private lastParams: FXParams | null = null;

  private _segDir = new THREE.Vector3();
  private _viewDir = new THREE.Vector3();
  private _sideVec = new THREE.Vector3();
  private _mid = new THREE.Vector3();

  constructor(texture: THREE.Texture) {
    const vertsPerQuad = 6;
    this.positions = new Float32Array(this.maxQuads * vertsPerQuad * 3);
    this.crossAttr = new Float32Array(this.maxQuads * vertsPerQuad);
    this.alphaAttr = new Float32Array(this.maxQuads * vertsPerQuad);

    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.geo.setAttribute('aCross', new THREE.BufferAttribute(this.crossAttr, 1));
    this.geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alphaAttr, 1));

    this.mat = createLightningArcMaterial();
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;

    this.sparkPool = new ParticlePool(260, texture, 'additive');
    this.sparkPool.points.renderOrder = 3;

    this.group.add(this.mesh, this.sparkPool.points);
    this.spawnBoltCluster(true);
  }

  private subdivideArc(
    out: LightningSegment[],
    start: THREE.Vector3,
    end: THREE.Vector3,
    jitter: number,
    width: number,
    intensity: number,
    depth: number,
    branchChance: number
  ) {
    if (depth <= 0) {
      out.push({ a: start.clone(), b: end.clone(), width, intensity });
      return;
    }

    const mid = new THREE.Vector3().addVectors(start, end).multiplyScalar(0.5);
    const len = start.distanceTo(end);
    const disp = len * 0.24 * jitter;
    mid.x += (Math.random() - 0.5) * 2 * disp;
    mid.y += (Math.random() - 0.5) * 0.85 * disp;
    mid.z += (Math.random() - 0.5) * 2 * disp;

    this.subdivideArc(out, start, mid, jitter, width, intensity, depth - 1, branchChance);
    this.subdivideArc(out, mid, end, jitter, width * 0.96, intensity, depth - 1, branchChance);

    // Spawn secondary/tertiary forked lightning branches
    if (depth >= 2 && Math.random() < branchChance && out.length < 320) {
      const dir = new THREE.Vector3().subVectors(end, start).normalize();
      const bLen = len * (0.42 + Math.random() * 0.45);
      const branchEnd = mid.clone().add(
        new THREE.Vector3(
          dir.x * bLen * 0.5 + (Math.random() - 0.5) * bLen * 1.15,
          dir.y * bLen * 0.72 - Math.random() * bLen * 0.35,
          dir.z * bLen * 0.5 + (Math.random() - 0.5) * bLen * 1.15
        )
      );
      branchEnd.y = Math.max(0.06, branchEnd.y);
      this.subdivideArc(
        out,
        mid,
        branchEnd,
        jitter * 1.15,
        width * 0.54,
        intensity * 0.74,
        depth - 2,
        branchChance * 0.45
      );
    }
  }

  private createBoltEndpoints(emitter: EmitterParams): [THREE.Vector3, THREE.Vector3] {
    const s = Math.max(0.4, emitter.scale);
    const start = new THREE.Vector3();
    const end = new THREE.Vector3();

    switch (emitter.type) {
      case 'point': {
        // Dramatic storm cloud -> plinth vertical strike
        start.set((Math.random() - 0.5) * 1.9 * s, 7.6 + Math.random() * 1.2, (Math.random() - 0.5) * 1.9 * s);
        end.set((Math.random() - 0.5) * 0.45 * s, 0.34, (Math.random() - 0.5) * 0.45 * s);
        break;
      }
      case 'sphere': {
        // Tesla plasma orb radiating bolts outward from center
        const centerY = 2.6;
        start.set(0, centerY, 0);
        const theta = Math.random() * Math.PI * 2;
        const phi = Math.acos(Math.random() * 2 - 1);
        const rad = (2.6 + Math.random() * 1.8) * s;
        end.set(
          Math.sin(phi) * Math.cos(theta) * rad,
          Math.max(0.06, centerY + Math.cos(phi) * rad),
          Math.sin(phi) * Math.sin(theta) * rad
        );
        break;
      }
      case 'ring': {
        // High-voltage toroidal coil jumping arcs around perimeter or down to floor
        const a1 = Math.random() * Math.PI * 2;
        const a2 = a1 + (Math.random() > 0.35 ? (Math.random() - 0.5) * 2.2 : Math.PI);
        const r = 2.0 * s;
        start.set(Math.cos(a1) * r, 0.45 + Math.random() * 0.25, Math.sin(a1) * r);
        end.set(
          Math.cos(a2) * r,
          Math.random() < 0.4 ? 0.35 + Math.random() * 3.8 : 0.45 + Math.random() * 0.3,
          Math.sin(a2) * r
        );
        break;
      }
      case 'box': {
        // Storm cell box discharging staggered cloud-to-ground bolts
        const x = (Math.random() * 2 - 1) * 2.4 * s;
        const z = (Math.random() * 2 - 1) * 1.5 * s;
        start.set(x + (Math.random() - 0.5) * 1.4, 7.2 + Math.random() * 1.4, z + (Math.random() - 0.5) * 1.4);
        end.set(x, 0.06, z);
        break;
      }
      case 'line': {
        // Plasma rail / Jacobs ladder snapping arcs across bar
        const x1 = -2.8 * s + Math.random() * 1.8 * s;
        const x2 = x1 + (1.8 + Math.random() * 3.4) * s;
        const h = 0.65 + Math.random() * 3.2;
        start.set(Math.max(-2.9 * s, x1), h, (Math.random() - 0.5) * 0.3);
        end.set(Math.min(2.9 * s, x2), h + (Math.random() - 0.5) * 1.4, (Math.random() - 0.5) * 0.3);
        break;
      }
      case 'cone': {
        // Directed upward plasma arc cannon
        const a = Math.random() * Math.PI * 2;
        const topR = (1.6 + Math.random() * 1.6) * s;
        start.set((Math.random() - 0.5) * 0.25, 0.42, (Math.random() - 0.5) * 0.25);
        end.set(Math.cos(a) * topR, 5.4 + Math.random() * 2.2, Math.sin(a) * topR);
        break;
      }
    }
    return [start, end];
  }

  private spawnImpactSparks(pos: THREE.Vector3, burst: boolean) {
    const count = burst ? 48 : 22;
    for (let i = 0; i < count; i++) {
      const idx = this.sparkPool.allocate();
      const i3 = idx * 3;
      const a = Math.random() * Math.PI * 2;
      const spd = 2.0 + Math.random() * (burst ? 7.2 : 4.2);
      this.sparkPool.pos[i3] = pos.x;
      this.sparkPool.pos[i3 + 1] = Math.max(0.06, pos.y);
      this.sparkPool.pos[i3 + 2] = pos.z;
      this.sparkPool.vel[i3] = Math.cos(a) * spd;
      this.sparkPool.vel[i3 + 1] = 1.6 + Math.random() * 4.5;
      this.sparkPool.vel[i3 + 2] = Math.sin(a) * spd;
      this.sparkPool.age[idx] = 0;
      this.sparkPool.life[idx] = 0.35 + Math.random() * 0.65;
      this.sparkPool.baseSize[idx] = 0.08 + Math.random() * 0.1;
      this.sparkPool.maxAlpha[idx] = 1.0;
      this.sparkPool.kind[idx] = 1;
    }
  }

  private spawnBoltCluster(megavolt = false) {
    const p = this.lastParams;
    const emitter: EmitterParams = p ? p.emitter : { type: 'point', scale: 1.0, showGizmo: false };
    const jitter = p ? THREE.MathUtils.clamp(0.45 + p.physics.buoyancy * 0.45 + p.fields.turbulence * 0.08, 0.4, 2.4) : 1.15;
    const density = p ? p.physics.density : 1.25;
    const widthScale = p ? p.physics.particleSize : 1.1;

    const boltCount = megavolt
      ? Math.max(2, Math.round(3 * density))
      : Math.max(1, Math.round(1.3 * density));
    const branchChance = THREE.MathUtils.clamp(0.32 * density, 0.15, 0.68);

    for (let b = 0; b < boltCount; b++) {
      const [start, end] = this.createBoltEndpoints(emitter);
      const segs: LightningSegment[] = [];
      this.subdivideArc(
        segs,
        start,
        end,
        jitter,
        (megavolt ? 0.14 : 0.1) * widthScale,
        megavolt ? 1.25 : 1.0,
        5,
        branchChance
      );
      this.bolts.push({
        segments: segs,
        age: 0,
        life: megavolt ? 0.38 + Math.random() * 0.18 : 0.24 + Math.random() * 0.16,
        impactPos: end.clone(),
      });
      this.spawnImpactSparks(end, megavolt);
      this.flashPos.copy(end).lerp(start, 0.35);
    }
    this.flashIntensity = megavolt ? 22.0 : 12.5;
  }

  trigger() {
    this.spawnBoltCluster(true);
  }

  reset() {
    this.bolts = [];
    this.sparkPool.clear();
    this.spawnBoltCluster(true);
  }

  update(dt: number, elapsed: number, params: FXParams, env: ParticleEnvUniforms) {
    this.lastParams = params;
    const { physics, fields, colors } = params;

    this.strikeTimer -= dt;
    const cadence = THREE.MathUtils.clamp(0.62 / Math.max(0.35, physics.density), 0.16, 1.4);
    if (this.strikeTimer <= 0) {
      this.spawnBoltCluster(false);
      this.strikeTimer = cadence * (0.55 + Math.random() * 0.9);
    }

    // Sync shader colors & render pass
    this.mat.uniforms.uCoreColor.value.set(colors.coreColor);
    this.mat.uniforms.uMidColor.value.set(colors.midColor);
    this.mat.uniforms.uOuterColor.value.set(colors.outerColor);
    this.mat.uniforms.uIntensity.value = colors.intensity;
    this.mat.uniforms.uRenderPass.value = env.renderPassIndex;

    this.flashIntensity = Math.max(0, this.flashIntensity - dt * 52.0);
    this.flashColor.set(colors.midColor).lerp(_colOuter.set(colors.outerColor), 0.35);

    // Build camera-facing 3D plasma ribbons for all active bolts
    let quadIdx = 0;
    const camPos = env.cameraPosition;
    const windRad = (fields.windAngle * Math.PI) / 180;
    const windDriftX = Math.cos(windRad) * fields.windStrength * 0.04;
    const windDriftZ = Math.sin(windRad) * fields.windStrength * 0.04;

    for (let b = this.bolts.length - 1; b >= 0; b--) {
      const bolt = this.bolts[b];
      bolt.age += dt;
      if (bolt.age >= bolt.life) {
        this.bolts.splice(b, 1);
        continue;
      }

      const t = bolt.age / bolt.life;
      // High-voltage re-strike strobe flicker
      const strobe = 0.68 + 0.32 * Math.sin(elapsed * 85.0 + b * 17.0);
      const boltAlpha = Math.pow(1.0 - t, 1.35) * strobe;

      for (let s = 0; s < bolt.segments.length && quadIdx < this.maxQuads; s++) {
        const seg = bolt.segments[s];
        const ax = seg.a.x + windDriftX * t;
        const ay = seg.a.y;
        const az = seg.a.z + windDriftZ * t;
        const bx = seg.b.x + windDriftX * t;
        const by = seg.b.y;
        const bz = seg.b.z + windDriftZ * t;

        this._segDir.set(bx - ax, by - ay, bz - az);
        this._mid.set((ax + bx) * 0.5, (ay + by) * 0.5, (az + bz) * 0.5);
        this._viewDir.subVectors(camPos, this._mid);
        this._sideVec.crossVectors(this._segDir, this._viewDir);
        if (this._sideVec.lengthSq() < 1e-6) {
          this._sideVec.set(1, 0, 0);
        } else {
          this._sideVec.normalize();
        }

        const halfW = seg.width * (0.65 + boltAlpha * 0.55);
        const sx = this._sideVec.x * halfW;
        const sy = this._sideVec.y * halfW;
        const sz = this._sideVec.z * halfW;

        const baseV = quadIdx * 6;
        const baseP = baseV * 3;
        const alpha = seg.intensity * boltAlpha;

        // Triangle 1: A-, A+, B+
        this.positions[baseP + 0] = ax - sx;
        this.positions[baseP + 1] = ay - sy;
        this.positions[baseP + 2] = az - sz;
        this.positions[baseP + 3] = ax + sx;
        this.positions[baseP + 4] = ay + sy;
        this.positions[baseP + 5] = az + sz;
        this.positions[baseP + 6] = bx + sx;
        this.positions[baseP + 7] = by + sy;
        this.positions[baseP + 8] = bz + sz;

        // Triangle 2: A-, B+, B-
        this.positions[baseP + 9] = ax - sx;
        this.positions[baseP + 10] = ay - sy;
        this.positions[baseP + 11] = az - sz;
        this.positions[baseP + 12] = bx + sx;
        this.positions[baseP + 13] = by + sy;
        this.positions[baseP + 14] = bz + sz;
        this.positions[baseP + 15] = bx - sx;
        this.positions[baseP + 16] = by - sy;
        this.positions[baseP + 17] = bz - sz;

        this.crossAttr[baseV + 0] = -1;
        this.crossAttr[baseV + 1] = 1;
        this.crossAttr[baseV + 2] = 1;
        this.crossAttr[baseV + 3] = -1;
        this.crossAttr[baseV + 4] = 1;
        this.crossAttr[baseV + 5] = -1;

        for (let k = 0; k < 6; k++) {
          this.alphaAttr[baseV + k] = alpha;
        }
        quadIdx++;
      }
    }

    this.geo.setDrawRange(0, quadIdx * 6);
    (this.geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.geo.attributes.aCross as THREE.BufferAttribute).needsUpdate = true;
    (this.geo.attributes.aAlpha as THREE.BufferAttribute).needsUpdate = true;

    // Update impact ozone sparks
    const sp = this.sparkPool;
    _colCore.set(colors.coreColor);
    _colMid.set(colors.midColor);
    for (let i = 0; i < sp.maxCount; i++) {
      if (sp.kind[i] === 0) continue;
      sp.age[i] += dt;
      const t = sp.age[i] / sp.life[i];
      if (t >= 1.0) {
        sp.kind[i] = 0;
        sp.alpha[i] = 0;
        continue;
      }
      const i3 = i * 3;
      sp.vel[i3 + 1] += physics.gravity * dt;
      sp.pos[i3] += sp.vel[i3] * dt;
      sp.pos[i3 + 1] += sp.vel[i3 + 1] * dt;
      sp.pos[i3 + 2] += sp.vel[i3 + 2] * dt;
      if (sp.pos[i3 + 1] < 0.04) {
        sp.pos[i3 + 1] = 0.04;
        sp.vel[i3 + 1] = Math.abs(sp.vel[i3 + 1]) * 0.45;
      }
      _tmpColor.copy(_colCore).lerp(_colMid, t);
      sp.color[i3] = _tmpColor.r * colors.intensity;
      sp.color[i3 + 1] = _tmpColor.g * colors.intensity;
      sp.color[i3 + 2] = _tmpColor.b * colors.intensity;
      sp.emissive[i] = 1.0;
      sp.size[i] = sp.baseSize[i] * (1.0 - t * 0.5) * physics.particleSize;
      sp.alpha[i] = 1.0 - t;
    }
    sp.markDirty();
    syncParticleMaterialEnv(sp.material, env);
  }

  getFlashIntensity() {
    return this.flashIntensity;
  }
  getFlashColor(out: THREE.Color) {
    out.copy(this.flashColor);
  }
  getFlashPosition(out: THREE.Vector3) {
    out.copy(this.flashPos);
  }
  setParticleTexture(texture: THREE.Texture, blending: BlendingMode) {
    this.sparkPool.setTexture(texture, blending, true);
  }
  setVisible(visible: boolean) {
    this.group.visible = visible;
  }
  dispose() {
    this.geo.dispose();
    this.mat.dispose();
    this.sparkPool.dispose();
  }
}

// ---------------------------------------------------------------------------
// 8. PARTICLE INSTANCING SIMULATION (6 3D Geometries + Emitters + Color Tint)
// ---------------------------------------------------------------------------
function createLeafGeometry(): THREE.BufferGeometry {
  const segL = 8;
  const segW = 4;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let iy = 0; iy <= segL; iy++) {
    const v = iy / segL;
    const widthProfile = Math.sin(Math.pow(v, 0.72) * Math.PI) * (1.0 - 0.18 * v);
    const archY = Math.sin(v * Math.PI) * 0.065;
    for (let ix = 0; ix <= segW; ix++) {
      const u = ix / segW;
      const sx = (u - 0.5) * 2.0;
      const x = sx * widthProfile * 0.16;
      const z = (v - 0.45) * 0.44;
      const y = archY - Math.abs(sx) * 0.032 + sx * sx * 0.018;
      positions.push(x, y, z);
      uvs.push(u, v);
    }
  }

  const row = segW + 1;
  for (let iy = 0; iy < segL; iy++) {
    for (let ix = 0; ix < segW; ix++) {
      const a = iy * row + ix;
      const b = a + 1;
      const c = a + row;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function createWoodChipGeometry(): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(0.32, 0.055, 0.14, 3, 1, 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const endFactor = Math.abs(x) / 0.16;
    const jag = Math.sin(z * 38.0 + x * 19.0) * 0.024 * endFactor;
    pos.setXYZ(i, x + jag, y * (1.0 - endFactor * 0.35), z * (1.0 - endFactor * 0.22));
  }
  geo.computeVertexNormals();
  return geo;
}

function createStoneDebrisGeometry(): THREE.BufferGeometry {
  const base = new THREE.DodecahedronGeometry(0.16, 0).toNonIndexed();
  const pos = base.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const h = Math.sin(x * 17.3 + y * 29.1 + z * 13.7) * 0.28 + 1.0;
    pos.setXYZ(i, x * h * 1.15, y * h * 0.82, z * h * 0.96);
  }
  base.computeVertexNormals();
  return base;
}

function createGrassBladeGeometry(): THREE.BufferGeometry {
  const segL = 6;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let iy = 0; iy <= segL; iy++) {
    const v = iy / segL;
    const halfW = (1.0 - Math.pow(v, 1.25)) * 0.036 + 0.002;
    const bendY = v * 0.42 - 0.2;
    const bendZ = v * v * 0.14;
    positions.push(-halfW, bendY, bendZ, halfW, bendY, bendZ);
    uvs.push(0, v, 1, v);
  }
  for (let iy = 0; iy < segL; iy++) {
    const a = iy * 2;
    indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function createMetalShardGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.18, -0.05);
  shape.lineTo(0.2, -0.09);
  shape.lineTo(0.11, 0.12);
  shape.lineTo(-0.08, 0.08);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.032,
    bevelEnabled: true,
    bevelThickness: 0.01,
    bevelSize: 0.01,
    bevelSegments: 1,
  });
  geo.center();
  return geo;
}

function createAshFlakeGeometry(): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(0.22, 0.17, 3, 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    pos.setZ(i, (x * x + y * y) * 3.8 + Math.sin(x * 22.0) * 0.015);
  }
  geo.computeVertexNormals();
  return geo;
}

interface InstanceParticle {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  quat: THREE.Quaternion;
  angVel: THREE.Vector3;
  scale: THREE.Vector3;
  age: number;
  life: number;
  phase: number;
  active: boolean;
}

export class ParticleInstancingSimulation implements FXSimulation {
  public group = new THREE.Group();
  private maxInstances = 460;
  private items: InstanceParticle[] = [];
  private meshes: Record<InstanceMeshType, THREE.InstancedMesh>;
  private materials: Record<InstanceMeshType, THREE.MeshStandardMaterial>;
  private activeType: InstanceMeshType = 'leaf';
  private dustPool: ParticlePool;
  private textures: THREE.Texture[] = [];
  private emitAcc = 0;
  private cursor = 0;
  private lastEmitter: EmitterParams = { type: 'ring', scale: 1.0, showGizmo: false };

  constructor(particleTexture: THREE.Texture, maxAnisotropy: number) {
    const leafTex = createSurfaceTexture('leaf', maxAnisotropy);
    const woodTex = createSurfaceTexture('wood', maxAnisotropy);
    const stoneTex = createSurfaceTexture('basalt', maxAnisotropy);
    const steelTex = createSurfaceTexture('brushedSteel', maxAnisotropy);
    this.textures.push(leafTex, woodTex, stoneTex, steelTex);

    this.materials = {
      leaf: new THREE.MeshStandardMaterial({ map: leafTex, roughness: 0.62, metalness: 0.02, side: THREE.DoubleSide }),
      woodChips: new THREE.MeshStandardMaterial({ map: woodTex, roughness: 0.84, metalness: 0.04 }),
      stoneDebris: new THREE.MeshStandardMaterial({ map: stoneTex, roughness: 0.9, metalness: 0.08 }),
      grass: new THREE.MeshStandardMaterial({ map: leafTex, roughness: 0.68, metalness: 0.02, side: THREE.DoubleSide }),
      metalShards: new THREE.MeshStandardMaterial({ map: steelTex, color: 0xd0d9e6, roughness: 0.22, metalness: 0.94 }),
      ashFlakes: new THREE.MeshStandardMaterial({
        color: 0x262426,
        emissive: 0x5c1c05,
        emissiveIntensity: 0.35,
        roughness: 0.95,
        metalness: 0.05,
        side: THREE.DoubleSide,
      }),
    };

    const geos: Record<InstanceMeshType, THREE.BufferGeometry> = {
      leaf: createLeafGeometry(),
      woodChips: createWoodChipGeometry(),
      stoneDebris: createStoneDebrisGeometry(),
      grass: createGrassBladeGeometry(),
      metalShards: createMetalShardGeometry(),
      ashFlakes: createAshFlakeGeometry(),
    };

    const palettes: Record<InstanceMeshType, number[]> = {
      leaf: [0xd96b27, 0xc4431d, 0xe8a02e, 0x8c2e16, 0x7a8a32],
      woodChips: [0xc49562, 0xa87948, 0xd4aa78, 0x8c5e34],
      stoneDebris: [0x6d7178, 0x545861, 0x868a91, 0x45484f],
      grass: [0x5ea339, 0x4b872a, 0x7cb848, 0x3b6e22, 0x8fb846],
      metalShards: [0xc8d2de, 0x9aa6b5, 0xe0e8f2, 0xb8a382],
      ashFlakes: [0x2e2b2d, 0x474345, 0x1c1a1c, 0x6b4534],
    };

    this.meshes = {} as Record<InstanceMeshType, THREE.InstancedMesh>;
    (Object.keys(geos) as InstanceMeshType[]).forEach((key) => {
      const m = new THREE.InstancedMesh(geos[key], this.materials[key], this.maxInstances);
      m.castShadow = true;
      m.receiveShadow = true;
      m.frustumCulled = false;
      m.visible = key === this.activeType;

      const pal = palettes[key];
      for (let i = 0; i < this.maxInstances; i++) {
        _tmpColor.setHex(pal[i % pal.length]);
        _tmpColor.offsetHSL((Math.random() - 0.5) * 0.04, (Math.random() - 0.5) * 0.08, (Math.random() - 0.5) * 0.08);
        m.setColorAt(i, _tmpColor);
      }
      if (m.instanceColor) m.instanceColor.needsUpdate = true;

      this.meshes[key] = m;
      this.group.add(m);
    });

    this.dustPool = new ParticlePool(160, particleTexture, 'normal');
    this.dustPool.points.renderOrder = 2;
    this.group.add(this.dustPool.points);

    for (let i = 0; i < this.maxInstances; i++) {
      this.items.push({
        pos: new THREE.Vector3(0, -10, 0),
        vel: new THREE.Vector3(),
        quat: new THREE.Quaternion(),
        angVel: new THREE.Vector3(),
        scale: new THREE.Vector3(1, 1, 1),
        age: 0,
        life: 6,
        phase: Math.random() * Math.PI * 2,
        active: false,
      });
    }

    this.prewarm();
  }

  private getMaterialPhysics(type: InstanceMeshType) {
    switch (type) {
      case 'leaf':
        return { gravMul: 0.28, dragMul: 1.55, windMul: 1.45, flutter: 2.6, bounce: 0.14, lift: 0.55 };
      case 'grass':
        return { gravMul: 0.36, dragMul: 1.4, windMul: 1.5, flutter: 2.1, bounce: 0.18, lift: 0.45 };
      case 'ashFlakes':
        return { gravMul: 0.12, dragMul: 1.85, windMul: 1.65, flutter: 1.8, bounce: 0.08, lift: 1.35 };
      case 'woodChips':
        return { gravMul: 0.95, dragMul: 0.65, windMul: 0.72, flutter: 0.25, bounce: 0.44, lift: 0.0 };
      case 'stoneDebris':
        return { gravMul: 1.45, dragMul: 0.28, windMul: 0.32, flutter: 0.0, bounce: 0.38, lift: 0.0 };
      case 'metalShards':
        return { gravMul: 1.32, dragMul: 0.32, windMul: 0.38, flutter: 0.05, bounce: 0.56, lift: 0.0 };
    }
  }

  private spawnOne(emitter: EmitterParams, burst = false, randomPos = false) {
    const idx = this.cursor;
    this.cursor = (this.cursor + 1) % this.maxInstances;
    const it = this.items[idx];
    const isHeavy =
      this.activeType === 'stoneDebris' ||
      this.activeType === 'woodChips' ||
      this.activeType === 'metalShards';

    sampleEmitterSpawn(emitter, _tmpPos, _tmpDir, 0.48);

    if (randomPos) {
      it.pos.set(_tmpPos.x + (Math.random() - 0.5) * 3.5, 0.5 + Math.random() * 4.5, _tmpPos.z + (Math.random() - 0.5) * 3.5);
      it.vel.set((Math.random() - 0.5) * 2.2, (Math.random() - 0.5) * 1.4, (Math.random() - 0.5) * 2.2);
    } else if (burst) {
      const spd = isHeavy ? 3.8 + Math.random() * 5.8 : 2.6 + Math.random() * 4.6;
      it.pos.copy(_tmpPos);
      it.vel.set(
        _tmpDir.x * spd + (Math.random() - 0.5) * 2.2,
        (isHeavy ? 4.4 : 2.9) + Math.random() * 4.0,
        _tmpDir.z * spd + (Math.random() - 0.5) * 2.2
      );
    } else {
      const spd = isHeavy ? 1.8 + Math.random() * 3.0 : 1.1 + Math.random() * 2.0;
      it.pos.copy(_tmpPos);
      it.vel.set(
        _tmpDir.x * spd + (Math.random() - 0.5) * 1.1,
        (isHeavy ? 4.2 : 2.4) + Math.random() * 2.6,
        _tmpDir.z * spd + (Math.random() - 0.5) * 1.1
      );
    }

    it.quat.setFromEuler(
      new THREE.Euler(Math.random() * Math.PI * 2, Math.random() * Math.PI * 2, Math.random() * Math.PI * 2)
    );
    const spin = isHeavy ? 8.5 : 5.2;
    it.angVel.set((Math.random() - 0.5) * spin, (Math.random() - 0.5) * spin, (Math.random() - 0.5) * spin);
    const s = 0.72 + Math.random() * 0.72;
    it.scale.set(s, s * (0.85 + Math.random() * 0.3), s);
    it.age = randomPos ? Math.random() * 4.5 : 0;
    it.life = 5.5 + Math.random() * 4.5;
    it.phase = Math.random() * Math.PI * 2;
    it.active = true;
  }

  private prewarm() {
    for (let i = 0; i < 180; i++) {
      this.spawnOne(this.lastEmitter, false, true);
    }
  }

  trigger() {
    for (let i = 0; i < 150; i++) {
      this.spawnOne(this.lastEmitter, true, false);
    }
  }

  reset() {
    for (const it of this.items) it.active = false;
    this.dustPool.clear();
    this.prewarm();
  }

  update(dt: number, elapsed: number, params: FXParams, env: ParticleEnvUniforms) {
    const { physics, fields, instanceType, colors, emitter } = params;
    this.lastEmitter = emitter;

    if (instanceType !== this.activeType) {
      this.meshes[this.activeType].visible = false;
      this.activeType = instanceType;
      this.meshes[this.activeType].visible = true;
      this.trigger();
    }

    // Apply user element color tint directly to active instanced material
    const activeMat = this.materials[this.activeType];
    if (env.renderPassIndex === 3) {
      activeMat.color.set('#ffffff');
      activeMat.emissive.set('#ffffff');
      activeMat.emissiveIntensity = 1.0;
    } else {
      activeMat.color.set(colors.coreColor);
      if (this.activeType === 'ashFlakes') {
        activeMat.emissive.set(colors.midColor);
        activeMat.emissiveIntensity = 0.45 * colors.intensity;
      } else {
        activeMat.emissive.set('#000000');
        activeMat.emissiveIntensity = 0.0;
      }
    }

    const mp = this.getMaterialPhysics(this.activeType);
    const rate = 44 * physics.density;
    this.emitAcc += dt * rate;
    while (this.emitAcc >= 1) {
      this.spawnOne(emitter, false, false);
      this.emitAcc -= 1;
    }

    const activeMesh = this.meshes[this.activeType];
    const dragFactor = Math.exp(-physics.drag * mp.dragMul * dt);
    const activeBudget = Math.min(this.maxInstances, Math.floor(290 * physics.density));

    for (let i = 0; i < this.maxInstances; i++) {
      const it = this.items[i];
      if (!it.active || i >= activeBudget) {
        _tmpScale.set(0.0001, 0.0001, 0.0001);
        _tmpPos.set(0, -10, 0);
        _tmpMat.compose(_tmpPos, it.quat, _tmpScale);
        activeMesh.setMatrixAt(i, _tmpMat);
        continue;
      }

      it.age += dt;
      const t = it.age / it.life;
      if (t >= 1.0) {
        it.active = false;
        _tmpScale.set(0.0001, 0.0001, 0.0001);
        _tmpPos.set(0, -10, 0);
        _tmpMat.compose(_tmpPos, it.quat, _tmpScale);
        activeMesh.setMatrixAt(i, _tmpMat);
        continue;
      }

      sampleForceField(it.pos.x, it.pos.y, it.pos.z, elapsed, fields, _fieldVec);
      const flutterX = Math.sin(elapsed * 4.4 + it.phase) * mp.flutter;
      const flutterZ = Math.cos(elapsed * 3.9 + it.phase * 1.3) * mp.flutter;

      it.vel.x = (it.vel.x + (_fieldVec.x * mp.windMul + flutterX) * dt) * dragFactor;
      it.vel.y = (it.vel.y + (physics.gravity * mp.gravMul + physics.buoyancy * mp.lift + _fieldVec.y * 0.55) * dt) * dragFactor;
      it.vel.z = (it.vel.z + (_fieldVec.z * mp.windMul + flutterZ) * dt) * dragFactor;

      it.pos.addScaledVector(it.vel, dt);

      if (it.pos.y < 0.06) {
        it.pos.y = 0.06;
        const impact = Math.abs(it.vel.y);
        if (impact > 2.2 && (this.activeType === 'stoneDebris' || this.activeType === 'woodChips')) {
          const dIdx = this.dustPool.allocate();
          this.dustPool.pos[dIdx * 3] = it.pos.x;
          this.dustPool.pos[dIdx * 3 + 1] = 0.14;
          this.dustPool.pos[dIdx * 3 + 2] = it.pos.z;
          this.dustPool.vel[dIdx * 3] = (Math.random() - 0.5) * 1.1;
          this.dustPool.vel[dIdx * 3 + 1] = 0.45 + Math.random() * 0.65;
          this.dustPool.vel[dIdx * 3 + 2] = (Math.random() - 0.5) * 1.1;
          this.dustPool.age[dIdx] = 0;
          this.dustPool.life[dIdx] = 0.75 + Math.random() * 0.5;
          this.dustPool.baseSize[dIdx] = 0.45;
          this.dustPool.maxAlpha[dIdx] = 0.28;
          this.dustPool.kind[dIdx] = 1;
        }
        it.vel.y = impact * mp.bounce * Math.max(0.25, Math.min(1.3, physics.buoyancy * 0.65));
        it.vel.x *= 0.78;
        it.vel.z *= 0.78;
        it.angVel.multiplyScalar(0.75);
      }

      const angSpd = it.angVel.length();
      if (angSpd > 0.001) {
        _tmpAxis.copy(it.angVel).divideScalar(angSpd);
        _deltaQuat.setFromAxisAngle(_tmpAxis, angSpd * dt);
        it.quat.premultiply(_deltaQuat).normalize();
      }

      const fadeScale = Math.min(1.0, t * 7.0) * (1.0 - Math.max(0, (t - 0.82) / 0.18));
      _tmpScale.copy(it.scale).multiplyScalar(fadeScale * physics.particleSize);
      _tmpMat.compose(it.pos, it.quat, _tmpScale);
      activeMesh.setMatrixAt(i, _tmpMat);
    }

    activeMesh.instanceMatrix.needsUpdate = true;

    const dp = this.dustPool;
    _colOuter.set(colors.outerColor);
    for (let i = 0; i < dp.maxCount; i++) {
      if (dp.kind[i] === 0) continue;
      dp.age[i] += dt;
      const t = dp.age[i] / dp.life[i];
      if (t >= 1.0) {
        dp.kind[i] = 0;
        dp.alpha[i] = 0;
        continue;
      }
      const i3 = i * 3;
      dp.pos[i3] += dp.vel[i3] * dt;
      dp.pos[i3 + 1] += dp.vel[i3 + 1] * dt;
      dp.pos[i3 + 2] += dp.vel[i3 + 2] * dt;
      dp.color[i3] = _colOuter.r;
      dp.color[i3 + 1] = _colOuter.g;
      dp.color[i3 + 2] = _colOuter.b;
      dp.emissive[i] = 0;
      dp.size[i] = dp.baseSize[i] * (1.0 + t * 2.2) * physics.particleSize;
      dp.alpha[i] = dp.maxAlpha[i] * (1.0 - t);
    }
    dp.markDirty();
    syncParticleMaterialEnv(dp.material, env);
  }

  setParticleTexture(texture: THREE.Texture, blending: BlendingMode) {
    this.dustPool.setTexture(texture, blending, false);
  }
  setVisible(visible: boolean) {
    this.group.visible = visible;
  }
  dispose() {
    (Object.keys(this.meshes) as InstanceMeshType[]).forEach((k) => {
      this.meshes[k].geometry.dispose();
      this.materials[k].dispose();
    });
    for (const t of this.textures) t.dispose();
    this.dustPool.dispose();
  }
}
