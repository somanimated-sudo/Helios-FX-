import * as THREE from 'three';
import { sampleForceField } from './noise';
import { createStageFloorTextures, createSurfaceTexture } from './proceduralTextures';
import { EmitterParams, EmitterType, FieldParams, FXType, SkyAtmosphereState } from './types';

export interface StudioStage {
  root: THREE.Group;
  floorMesh: THREE.Mesh;
  floorMaterial: THREE.MeshStandardMaterial;
  emitterPlinth: THREE.Group;
  lookdevRig: THREE.Group;
  fieldVisualizer: FieldVectorVisualizer;
  emitterGizmo: EmitterGizmo;
  skyDome: ProceduralSkyDome;
  setMode: (fx: FXType) => void;
  setWetness: (wetness: number) => void;
  setIsolated: (isolated: boolean, fx: FXType) => void;
  dispose: () => void;
}

const _vecField = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _quat = new THREE.Quaternion();
const _pos = new THREE.Vector3();
const _scale = new THREE.Vector3();
const _mat = new THREE.Matrix4();
const _color = new THREE.Color();

export class ProceduralSkyDome {
  public mesh: THREE.Mesh;
  public material: THREE.ShaderMaterial;

  constructor() {
    const geo = new THREE.SphereGeometry(78, 48, 32);
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uSunDir: { value: new THREE.Vector3(0.5, 0.4, 0.6).normalize() },
        uZenithColor: { value: new THREE.Color('#1d4b8c') },
        uHorizonColor: { value: new THREE.Color('#d8a882') },
        uGroundColor: { value: new THREE.Color('#1b1d24') },
        uSunColor: { value: new THREE.Color('#ffd294') },
        uStarVis: { value: 0.0 },
        uHaze: { value: 0.25 },
      },
      vertexShader: /* glsl */ `
        varying vec3 vWorldDir;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldDir = normalize(position);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform vec3 uZenithColor;
        uniform vec3 uHorizonColor;
        uniform vec3 uGroundColor;
        uniform vec3 uSunColor;
        uniform float uStarVis;
        uniform float uHaze;

        varying vec3 vWorldDir;

        float hash21(vec2 p) {
          p = fract(p * vec2(127.1, 311.7));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }

        float vnoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
            mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }

        float fbm(vec2 p) {
          float v = 0.0;
          float a = 0.5;
          mat2 m = mat2(0.8, 0.6, -0.6, 0.8);
          for (int i = 0; i < 4; i++) {
            v += a * vnoise(p);
            p = m * p * 2.04;
            a *= 0.5;
          }
          return v;
        }

        void main() {
          vec3 dir = normalize(vWorldDir);
          float y = dir.y;

          // Atmospheric zenith -> horizon -> ground gradient
          float horizonMix = pow(1.0 - clamp(y, 0.0, 1.0), 2.35 - uHaze * 0.7);
          vec3 sky = mix(uZenithColor, uHorizonColor, horizonMix);

          if (y < 0.0) {
            sky = mix(uHorizonColor, uGroundColor, smoothstep(0.0, -0.22, y));
          }

          // Mie forward scattering solar halo + crisp sun/moon disc
          float sunDot = max(0.0, dot(dir, normalize(uSunDir)));
          float halo = pow(sunDot, 12.0) * 0.34 + pow(sunDot, 96.0) * 0.55;
          float disc = smoothstep(0.9986, 0.99945, sunDot) * (1.0 - uStarVis * 0.55);
          sky += uSunColor * (halo + disc * 3.2) * smoothstep(-0.08, 0.06, y);

          // Procedural sunlit sky clouds above horizon
          if (y > 0.02) {
            vec2 cloudUv = dir.xz / (y + 0.22) * 0.62 + vec2(uTime * 0.008, uTime * 0.004);
            float n1 = fbm(cloudUv * 1.4);
            float n2 = fbm(cloudUv * 2.8 + vec2(n1 * 0.8, -uTime * 0.005));
            float cloudMask = smoothstep(0.46, 0.78, n1 * 0.65 + n2 * 0.35);
            float horizFade = smoothstep(0.02, 0.24, y);
            vec3 cloudDark = mix(uHorizonColor * 0.65, uZenithColor * 0.85, 0.5);
            vec3 cloudLit = mix(vec3(0.92, 0.95, 1.0), uSunColor * 1.25, 0.45 + pow(sunDot, 4.0) * 0.45);
            vec3 cloudCol = mix(cloudDark, cloudLit, clamp(0.42 + n2 * 0.55 + pow(sunDot, 6.0) * 0.45, 0.0, 1.0));
            sky = mix(sky, cloudCol, cloudMask * horizFade * (0.48 - uStarVis * 0.32));
          }

          // Subtle crisp starfield at dusk/night
          if (uStarVis > 0.01 && y > 0.04) {
            vec2 starCell = floor(dir.xz / (y + 0.35) * 140.0);
            float rnd = hash21(starCell);
            if (rnd > 0.993) {
              float twinkle = 0.65 + 0.35 * sin(uTime * 2.5 + rnd * 90.0);
              sky += vec3(0.82, 0.89, 1.0) * uStarVis * twinkle * smoothstep(0.04, 0.32, y) * 0.95;
            }
          }

          gl_FragColor = vec4(sky, 1.0);
        }
      `,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });

    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.visible = false;
    this.mesh.renderOrder = -10;
  }

  update(
    visible: boolean,
    elapsed: number,
    sunDir: THREE.Vector3,
    sky: SkyAtmosphereState,
    haze: number
  ) {
    this.mesh.visible = visible;
    if (!visible) return;
    this.material.uniforms.uTime.value = elapsed;
    this.material.uniforms.uSunDir.value.copy(sunDir);
    this.material.uniforms.uZenithColor.value.set(sky.zenithColor);
    this.material.uniforms.uHorizonColor.value.set(sky.horizonColor);
    this.material.uniforms.uGroundColor.value.set(sky.groundColor);
    this.material.uniforms.uSunColor.value.set(sky.sunColor);
    this.material.uniforms.uStarVis.value = sky.starVisibility;
    this.material.uniforms.uHaze.value = haze;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}

export class FieldVectorVisualizer {
  public group: THREE.Group;
  private shaftMesh: THREE.InstancedMesh;
  private headMesh: THREE.InstancedMesh;
  private points: Array<[number, number, number]> = [];

  constructor() {
    this.group = new THREE.Group();
    this.group.visible = false;

    for (let ix = -2; ix <= 2; ix++) {
      for (let iy = 0; iy < 3; iy++) {
        for (let iz = -2; iz <= 2; iz++) {
          this.points.push([ix * 2.1, 0.8 + iy * 1.75, iz * 2.1]);
        }
      }
    }

    const count = this.points.length;
    const shaftGeo = new THREE.CylinderGeometry(0.018, 0.018, 0.72, 6);
    shaftGeo.translate(0, 0.36, 0);
    const headGeo = new THREE.ConeGeometry(0.055, 0.18, 8);
    headGeo.translate(0, 0.78, 0);

    const mat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
    });

    this.shaftMesh = new THREE.InstancedMesh(shaftGeo, mat, count);
    this.headMesh = new THREE.InstancedMesh(headGeo, mat, count);
    this.shaftMesh.frustumCulled = false;
    this.headMesh.frustumCulled = false;

    this.group.add(this.shaftMesh, this.headMesh);
  }

  update(time: number, fields: FieldParams) {
    this.group.visible = fields.showVectors;
    if (!fields.showVectors) return;

    for (let i = 0; i < this.points.length; i++) {
      const [x, y, z] = this.points[i];
      sampleForceField(x, y, z, time, fields, _vecField);
      const mag = _vecField.length();

      if (mag < 0.05) {
        _scale.set(0.001, 0.001, 0.001);
        _pos.set(x, y, z);
        _quat.identity();
        _mat.compose(_pos, _quat, _scale);
        this.shaftMesh.setMatrixAt(i, _mat);
        this.headMesh.setMatrixAt(i, _mat);
        continue;
      }

      _vecField.divideScalar(mag);
      _quat.setFromUnitVectors(_up, _vecField);
      const len = THREE.MathUtils.clamp(mag * 0.13, 0.25, 1.35);
      _pos.set(x, y, z);
      _scale.set(1, len, 1);
      _mat.compose(_pos, _quat, _scale);
      this.shaftMesh.setMatrixAt(i, _mat);
      this.headMesh.setMatrixAt(i, _mat);

      const t = THREE.MathUtils.clamp(mag / 10, 0, 1);
      _color.setHSL(0.56 - t * 0.45, 0.85, 0.58);
      this.shaftMesh.setColorAt(i, _color);
      this.headMesh.setColorAt(i, _color);
    }

    this.shaftMesh.instanceMatrix.needsUpdate = true;
    this.headMesh.instanceMatrix.needsUpdate = true;
    if (this.shaftMesh.instanceColor) this.shaftMesh.instanceColor.needsUpdate = true;
    if (this.headMesh.instanceColor) this.headMesh.instanceColor.needsUpdate = true;
  }

  dispose() {
    this.shaftMesh.geometry.dispose();
    this.headMesh.geometry.dispose();
    (this.shaftMesh.material as THREE.Material).dispose();
  }
}

export class EmitterGizmo {
  public group = new THREE.Group();
  private lineMat: THREE.LineBasicMaterial;
  private shapes: Record<EmitterType, THREE.Object3D>;
  private disposables: Array<{ dispose: () => void }> = [];

  constructor() {
    this.group.visible = false;
    this.lineMat = new THREE.LineBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    this.disposables.push(this.lineMat);

    const makeWire = (geo: THREE.BufferGeometry) => {
      const edges = new THREE.EdgesGeometry(geo);
      geo.dispose();
      this.disposables.push(edges);
      return new THREE.LineSegments(edges, this.lineMat);
    };

    // 1. Point crosshair + small ring
    const pointGroup = new THREE.Group();
    const pRing = makeWire(new THREE.RingGeometry(0.45, 0.48, 24));
    pRing.rotation.x = -Math.PI / 2;
    pRing.position.y = 0.42;
    const crossGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-0.65, 0.42, 0), new THREE.Vector3(0.65, 0.42, 0),
      new THREE.Vector3(0, 0.42, -0.65), new THREE.Vector3(0, 0.42, 0.65),
      new THREE.Vector3(0, 0.1, 0), new THREE.Vector3(0, 1.05, 0),
    ]);
    this.disposables.push(crossGeo);
    pointGroup.add(pRing, new THREE.LineSegments(crossGeo, this.lineMat));

    // 2. Sphere wireframe
    const sphereMesh = makeWire(new THREE.IcosahedronGeometry(1.3, 1));
    sphereMesh.position.y = 1.55;

    // 3. Torus ring
    const ringGeo = new THREE.RingGeometry(1.75, 2.15, 40);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMesh = makeWire(ringGeo);
    ringMesh.position.y = 0.45;

    // 4. Box bed
    const boxMesh = makeWire(new THREE.BoxGeometry(4.4, 0.85, 2.7));
    boxMesh.position.y = 0.68;

    // 5. Linear bar
    const lineMesh = makeWire(new THREE.BoxGeometry(5.8, 0.35, 0.45));
    lineMesh.position.y = 0.45;

    // 6. Flared cone jet
    const coneMesh = makeWire(new THREE.CylinderGeometry(1.15, 0.38, 2.2, 16, 1, true));
    coneMesh.position.y = 1.5;

    this.shapes = {
      point: pointGroup,
      sphere: sphereMesh,
      ring: ringMesh,
      box: boxMesh,
      line: lineMesh,
      cone: coneMesh,
    };

    (Object.keys(this.shapes) as EmitterType[]).forEach((k) => {
      this.shapes[k].visible = false;
      this.group.add(this.shapes[k]);
    });
  }

  update(emitter: EmitterParams, forceHide = false) {
    const show = emitter.showGizmo && !forceHide;
    this.group.visible = show;
    if (!show) return;

    (Object.keys(this.shapes) as EmitterType[]).forEach((k) => {
      const obj = this.shapes[k];
      obj.visible = k === emitter.type;
      if (obj.visible) {
        const s = Math.max(0.35, emitter.scale);
        obj.scale.set(s, k === 'sphere' ? s : 1, s);
      }
    });
  }

  dispose() {
    for (const d of this.disposables) d.dispose();
  }
}

export function createStudioStage(maxAnisotropy: number): StudioStage {
  const root = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];

  const floorTex = createStageFloorTextures(maxAnisotropy);
  const basaltTex = createSurfaceTexture('basalt', maxAnisotropy);
  const steelTex = createSurfaceTexture('brushedSteel', maxAnisotropy);
  disposables.push(floorTex.map, floorTex.roughnessMap, basaltTex, steelTex);

  // 1. Procedural Physical Sky Dome (toggled by backdropMode = 'sky')
  const skyDome = new ProceduralSkyDome();
  root.add(skyDome.mesh);

  // 2. Large circular architectural lookdev floor
  const floorGeo = new THREE.CircleGeometry(42, 96);
  floorGeo.rotateX(-Math.PI / 2);
  const floorMaterial = new THREE.MeshStandardMaterial({
    map: floorTex.map,
    roughnessMap: floorTex.roughnessMap,
    roughness: 0.86,
    metalness: 0.12,
  });
  const floorMesh = new THREE.Mesh(floorGeo, floorMaterial);
  floorMesh.receiveShadow = true;
  floorMesh.position.y = 0;
  root.add(floorMesh);
  disposables.push(floorGeo, floorMaterial);

  const basaltMat = new THREE.MeshStandardMaterial({
    map: basaltTex,
    roughness: 0.86,
    metalness: 0.08,
  });
  const darkAlloyMat = new THREE.MeshStandardMaterial({
    map: steelTex,
    color: 0x5c6675,
    roughness: 0.36,
    metalness: 0.85,
  });
  const brushedSteelMat = new THREE.MeshStandardMaterial({
    map: steelTex,
    color: 0xc2ccd9,
    roughness: 0.22,
    metalness: 0.94,
  });
  const brassMat = new THREE.MeshStandardMaterial({
    color: 0xd4a359,
    roughness: 0.28,
    metalness: 0.9,
  });
  const emberRingMat = new THREE.MeshStandardMaterial({
    color: 0x3b2615,
    emissive: 0xf59e0b,
    emissiveIntensity: 0.55,
    roughness: 0.4,
    metalness: 0.3,
  });
  disposables.push(basaltMat, darkAlloyMat, brushedSteelMat, brassMat, emberRingMat);

  // 3. Composite 8-Part Industrial Emitter Plinth (bottom-center pivot flush on y=0)
  const emitterPlinth = new THREE.Group();

  const baseGeo = new THREE.CylinderGeometry(1.12, 1.28, 0.16, 8);
  const baseMesh = new THREE.Mesh(baseGeo, basaltMat);
  baseMesh.position.y = 0.08;
  baseMesh.castShadow = true;
  baseMesh.receiveShadow = true;
  emitterPlinth.add(baseMesh);

  const collarGeo = new THREE.CylinderGeometry(0.84, 0.96, 0.14, 16);
  const collarMesh = new THREE.Mesh(collarGeo, darkAlloyMat);
  collarMesh.position.y = 0.23;
  collarMesh.castShadow = true;
  collarMesh.receiveShadow = true;
  emitterPlinth.add(collarMesh);

  const bezelGeo = new THREE.TorusGeometry(0.68, 0.065, 12, 32);
  bezelGeo.rotateX(Math.PI / 2);
  const bezelMesh = new THREE.Mesh(bezelGeo, brushedSteelMat);
  bezelMesh.position.y = 0.31;
  bezelMesh.castShadow = true;
  emitterPlinth.add(bezelMesh);

  const cavityGeo = new THREE.CylinderGeometry(0.64, 0.64, 0.06, 24);
  const cavityMat = new THREE.MeshStandardMaterial({ color: 0x0a0c10, roughness: 0.95, metalness: 0.1 });
  const cavityMesh = new THREE.Mesh(cavityGeo, cavityMat);
  cavityMesh.position.y = 0.285;
  emitterPlinth.add(cavityMesh);

  const glowRingGeo = new THREE.TorusGeometry(0.86, 0.015, 8, 32);
  glowRingGeo.rotateX(Math.PI / 2);
  const glowRing = new THREE.Mesh(glowRingGeo, emberRingMat);
  glowRing.position.y = 0.165;
  emitterPlinth.add(glowRing);

  const lugGeo = new THREE.BoxGeometry(0.24, 0.16, 0.32);
  const boltGeo = new THREE.CylinderGeometry(0.032, 0.032, 0.05, 6);
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + Math.PI / 4;
    const lug = new THREE.Mesh(lugGeo, darkAlloyMat);
    lug.position.set(Math.cos(a) * 1.04, 0.09, Math.sin(a) * 1.04);
    lug.rotation.y = -a + Math.PI / 2;
    lug.castShadow = true;
    lug.receiveShadow = true;
    emitterPlinth.add(lug);

    const bolt = new THREE.Mesh(boltGeo, brassMat);
    bolt.position.set(Math.cos(a) * 1.08, 0.18, Math.sin(a) * 1.08);
    emitterPlinth.add(bolt);
  }

  const louverGeo = new THREE.BoxGeometry(1.12, 0.025, 0.055);
  for (let i = -2; i <= 2; i++) {
    const lenScale = Math.sqrt(Math.max(0.2, 1 - (i * 0.22) * (i * 0.22)));
    const louver = new THREE.Mesh(louverGeo, darkAlloyMat);
    louver.scale.x = lenScale;
    louver.position.set(0, 0.31, i * 0.18);
    louver.rotation.x = 0.22;
    emitterPlinth.add(louver);
  }

  root.add(emitterPlinth);
  disposables.push(baseGeo, collarGeo, bezelGeo, cavityGeo, cavityMat, glowRingGeo, lugGeo, boltGeo, louverGeo);

  // 4. Composite 6-Part VFX Lookdev Reference Sphere Rig (Chrome + 18% Matte Gray)
  const lookdevRig = new THREE.Group();
  lookdevRig.position.set(-4.8, 0, -3.5);
  lookdevRig.rotation.y = 0.48;

  const legGeo = new THREE.CylinderGeometry(0.022, 0.028, 0.75, 8);
  for (let i = 0; i < 3; i++) {
    const a = (i * Math.PI * 2) / 3;
    const leg = new THREE.Mesh(legGeo, darkAlloyMat);
    leg.position.set(Math.cos(a) * 0.24, 0.34, Math.sin(a) * 0.24);
    leg.rotation.z = Math.cos(a) * 0.34;
    leg.rotation.x = -Math.sin(a) * 0.34;
    leg.castShadow = true;
    lookdevRig.add(leg);
  }

  const mastGeo = new THREE.CylinderGeometry(0.032, 0.038, 1.15, 12);
  const mast = new THREE.Mesh(mastGeo, brushedSteelMat);
  mast.position.y = 0.92;
  mast.castShadow = true;
  lookdevRig.add(mast);

  const barGeo = new THREE.CylinderGeometry(0.022, 0.022, 0.92, 10);
  barGeo.rotateZ(Math.PI / 2);
  const bar = new THREE.Mesh(barGeo, darkAlloyMat);
  bar.position.y = 1.48;
  bar.castShadow = true;
  lookdevRig.add(bar);

  const sphereGeo = new THREE.SphereGeometry(0.24, 32, 24);
  const chromeMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    metalness: 1.0,
    roughness: 0.03,
    clearcoat: 1.0,
  });
  const grayMat = new THREE.MeshStandardMaterial({
    color: 0x767a82,
    metalness: 0.0,
    roughness: 0.88,
  });

  const chromeBall = new THREE.Mesh(sphereGeo, chromeMat);
  chromeBall.position.set(-0.38, 1.72, 0);
  chromeBall.castShadow = true;
  chromeBall.receiveShadow = true;

  const grayBall = new THREE.Mesh(sphereGeo, grayMat);
  grayBall.position.set(0.38, 1.72, 0);
  grayBall.castShadow = true;
  grayBall.receiveShadow = true;

  lookdevRig.add(chromeBall, grayBall);
  root.add(lookdevRig);
  disposables.push(legGeo, mastGeo, barGeo, sphereGeo, chromeMat, grayMat);

  // 5. Force Field Vector Visualizer & 3D Source Emitter Gizmo
  const fieldVisualizer = new FieldVectorVisualizer();
  const emitterGizmo = new EmitterGizmo();
  root.add(fieldVisualizer.group, emitterGizmo.group);

  let isIsolated = false;

  const setMode = (fx: FXType) => {
    emitterPlinth.visible = !isIsolated && fx !== 'rain';
    emberRingMat.emissive.set(
      fx === 'lightning' ? 0x60a5fa : fx === 'magic' ? 0xa855f7 : 0xf59e0b
    );
    emberRingMat.emissiveIntensity =
      fx === 'fire'
        ? 1.4
        : fx === 'sparks'
        ? 1.25
        : fx === 'lightning'
        ? 1.55
        : fx === 'magic'
        ? 1.45
        : fx === 'explosion'
        ? 0.95
        : 0.45;
  };

  const setIsolated = (isolated: boolean, fx: FXType) => {
    isIsolated = isolated;
    floorMesh.visible = !isolated;
    lookdevRig.visible = !isolated;
    emitterPlinth.visible = !isolated && fx !== 'rain';
    if (isolated) {
      skyDome.mesh.visible = false;
      fieldVisualizer.group.visible = false;
      emitterGizmo.group.visible = false;
    }
  };

  const setWetness = (wetness: number) => {
    floorMaterial.roughness = THREE.MathUtils.lerp(0.86, 0.24, wetness);
    floorMaterial.metalness = THREE.MathUtils.lerp(0.12, 0.35, wetness);
  };

  const dispose = () => {
    skyDome.dispose();
    fieldVisualizer.dispose();
    emitterGizmo.dispose();
    for (const d of disposables) {
      d.dispose();
    }
  };

  return {
    root,
    floorMesh,
    floorMaterial,
    emitterPlinth,
    lookdevRig,
    fieldVisualizer,
    emitterGizmo,
    skyDome,
    setMode,
    setWetness,
    setIsolated,
    dispose,
  };
}
