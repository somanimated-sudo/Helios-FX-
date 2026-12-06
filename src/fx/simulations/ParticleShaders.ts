import * as THREE from 'three';
import { BlendingMode, ElementColorParams } from '../types';

export interface ParticleEnvUniforms {
  keyDirWorld: THREE.Vector3;
  keyColor: THREE.Color;
  keyIntensity: number;
  rimDirWorld: THREE.Vector3;
  rimColor: THREE.Color;
  ambientColor: THREE.Color;
  fogColor: THREE.Color;
  fogDensity: number;
  flashPos: THREE.Vector3;
  flashColor: THREE.Color;
  flashIntensity: number;
  viewportHeight: number;
  pixelRatio: number;
  time: number;
  cameraPosition: THREE.Vector3;
  renderPassIndex: number; // 0=composite, 1=isolatedAlpha, 2=isolatedBlack, 3=matte
}

// Shader modes:
// 0 = Standard Lit Particle (spray, sparks, embers)
// 1 = High-Relief Pyroclastic Cauliflower Explosion (multi-scale billow lobes + analytic normals + internal fire crevices)
// 2 = Silky Domain-Warped Fluid Smoke (double-warped lacy tendrils + analytic fold lighting + zero hard circular edges)
// 3 = Sinuous Flame Tongue (licking tapered blackbody fire ribbons)
// 4 = Magical Arcane Starburst & Mana Wisp (4-point optical glints + glowing aura orbs)
export type ParticleShaderMode = 0 | 1 | 2 | 3 | 4;

export function createLitParticleMaterial(
  texture: THREE.Texture,
  blending: BlendingMode = 'normal',
  shaderMode: ParticleShaderMode = 0
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: texture },
      uScale: { value: 360.0 },
      uTime: { value: 0.0 },
      uMode: { value: shaderMode },
      uKeyDir: { value: new THREE.Vector3(0.5, 0.8, 0.4).normalize() },
      uKeyColor: { value: new THREE.Color(0xfff1dc) },
      uKeyIntensity: { value: 2.2 },
      uRimDir: { value: new THREE.Vector3(-0.6, 0.4, -0.7).normalize() },
      uRimColor: { value: new THREE.Color(0x7eb8ff) },
      uAmbientColor: { value: new THREE.Color(0x3a4658) },
      uFogColor: { value: new THREE.Color(0x0b0e14) },
      uFogDensity: { value: 0.02 },
      uFlashPos: { value: new THREE.Vector3(0, 1.5, 0) },
      uFlashColor: { value: new THREE.Color(0xff8c2b) },
      uFlashIntensity: { value: 0.0 },
      uCoreColor: { value: new THREE.Color('#ffbe42') },
      uMidColor: { value: new THREE.Color('#d94b0e') },
      uOuterColor: { value: new THREE.Color('#3d2a20') },
      uColorIntensity: { value: 1.06 },
      uRenderPass: { value: 0 },
    },
    vertexShader: /* glsl */ `
      attribute float aSize;
      attribute float aAlpha;
      attribute float aRotation;
      attribute vec3 aColor;
      attribute float aEmissive;
      attribute float aSeed;

      uniform float uScale;

      varying float vAlpha;
      varying float vRotation;
      varying vec3 vColor;
      varying float vEmissive;
      varying float vSeed;
      varying vec3 vWorldPos;
      varying float vViewDist;

      void main() {
        vAlpha = aAlpha;
        vRotation = aRotation;
        vColor = aColor;
        vEmissive = aEmissive;
        vSeed = aSeed;

        vec4 worldPosition = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPosition.xyz;
        vec4 mvPosition = viewMatrix * worldPosition;
        vViewDist = -mvPosition.z;

        float pointSize = aSize * uScale / max(0.35, vViewDist);
        gl_PointSize = clamp(pointSize, 0.0, 560.0);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform float uTime;
      uniform int uMode;
      uniform vec3 uKeyDir;
      uniform vec3 uKeyColor;
      uniform float uKeyIntensity;
      uniform vec3 uRimDir;
      uniform vec3 uRimColor;
      uniform vec3 uAmbientColor;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      uniform vec3 uFlashPos;
      uniform vec3 uFlashColor;
      uniform float uFlashIntensity;
      uniform vec3 uCoreColor;
      uniform vec3 uMidColor;
      uniform vec3 uOuterColor;
      uniform float uColorIntensity;
      uniform int uRenderPass;

      varying float vAlpha;
      varying float vRotation;
      varying vec3 vColor;
      varying float vEmissive;
      varying float vSeed;
      varying vec3 vWorldPos;
      varying float vViewDist;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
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

      // Billowy cauliflower lobe field (creates puffed rounded smoke domes & sharp dark crevices)
      float billowFbm(vec2 p) {
        float v = 0.0;
        float a = 0.54;
        mat2 m = mat2(0.8, 0.6, -0.6, 0.8);
        for (int i = 0; i < 4; i++) {
          float n = vnoise(p);
          float lobe = 1.0 - abs(n * 2.0 - 1.0);
          v += a * lobe * lobe;
          p = m * p * 2.08;
          a *= 0.48;
        }
        return v;
      }

      // User-customizable incandescent blackbody ramp
      vec3 customBlackbody(float t) {
        vec3 c0 = uMidColor * vec3(0.45, 0.14, 0.08);
        vec3 c1 = uMidColor;
        vec3 c2 = mix(uMidColor, uCoreColor, 0.56);
        vec3 c3 = uCoreColor;
        if (t < 0.34) return mix(c0, c1, t / 0.34);
        if (t < 0.72) return mix(c1, c2, (t - 0.34) / 0.38);
        return mix(c2, c3, clamp((t - 0.72) / 0.28, 0.0, 1.0));
      }

      void main() {
        if (vAlpha <= 0.002) discard;

        vec2 centered = gl_PointCoord - 0.5;
        float c = cos(vRotation);
        float s = sin(vRotation);
        vec2 rotUv = vec2(
          centered.x * c - centered.y * s,
          centered.x * s + centered.y * c
        ) + 0.5;

        if (rotUv.x < 0.0 || rotUv.x > 1.0 || rotUv.y < 0.0 || rotUv.y > 1.0) discard;

        vec4 tex = texture2D(uMap, rotUv);
        vec2 p = centered * 2.0;
        float r = length(p);
        if (r > 1.0) discard;

        vec2 seedOff = vec2(vSeed * 19.7, vSeed * 37.3);
        vec3 finalRgb = vec3(0.0);
        float outAlpha = 0.0;

        if (uMode == 1) {
          // SOFTLY BLENDED PYROCLASTIC CAULIFLOWER EXPLOSION
          // Warm earthy brown-umber billowing smoke seamlessly blending into golden-amber heat (no pure white clipping)
          vec2 np = (rotUv - 0.5) * 3.2 + seedOff;
          float drift = uTime * 0.24;
          vec2 warp = vec2(
            fbm(np * 0.8 + vec2(0.0, -drift)),
            fbm(np * 0.8 + vec2(4.3, 2.1 - drift * 0.8))
          ) - 0.5;
          vec2 wp = np + warp * 0.82;

          // Blend smooth fbm with rounded billow lobes so transitions are plush rather than sharp
          float softBody = fbm(wp + vec2(0.0, -drift * 0.55));
          float hCenter = mix(softBody, billowFbm(wp + vec2(0.0, -drift * 0.6)), 0.54);
          float hDx = mix(fbm(wp + vec2(0.16, -drift * 0.55)), billowFbm(wp + vec2(0.16, -drift * 0.6)), 0.54);
          float hDy = mix(fbm(wp + vec2(0.0, 0.16 - drift * 0.55)), billowFbm(wp + vec2(0.0, 0.16 - drift * 0.6)), 0.54);
          float fineDetail = fbm(wp * 2.1 + vec2(hCenter * 0.8, -drift * 0.95));

          // Organic softly-feathered billowing cloud silhouette
          float erodedR = r + (0.48 - hCenter) * 0.52 + (0.48 - fineDetail) * 0.18;
          float cloudMask = smoothstep(0.98, 0.22, erodedR);
          outAlpha = cloudMask * mix(0.65, 1.0, tex.a) * vAlpha;
          if (outAlpha <= 0.01) discard;

          if (uRenderPass == 3) {
            gl_FragColor = vec4(vec3(outAlpha), outAlpha);
            return;
          }

          // Gentle sculptural 3D cauliflower normals (avoids harsh crisp bump seams)
          float bumpX = (hCenter - hDx) * 2.25 + p.x * 0.72;
          float bumpY = (hDy - hCenter) * 2.25 - p.y * 0.72;
          float bumpZ = sqrt(max(0.12, 1.0 - min(0.92, r * r * 0.88)));
          vec3 N = normalize(vec3(bumpX, bumpY, bumpZ));

          // Warm studio/sun lighting + soft ambient occlusion in cloud folds
          vec3 keyDir = normalize(vec3(uKeyDir.x, uKeyDir.y, max(0.25, uKeyDir.z + 0.35)));
          float keyDiff = max(0.0, dot(N, keyDir));
          float wrapLight = keyDiff * 0.62 + 0.38;
          float ao = clamp(0.38 + hCenter * 0.52 + fineDetail * 0.18, 0.24, 1.02);
          float rimDiff = pow(max(0.0, 1.0 - N.z), 2.3) * 0.32;

          // Internal blast core illumination (soft radial falloff + gentle crevice bleed)
          vec3 toCore = uFlashPos - vWorldPos;
          float coreDist = length(toCore);
          vec3 coreDir = toCore / max(0.001, coreDist);
          float coreFacing = max(0.0, dot(N, normalize(vec3(coreDir.x, coreDir.y, 0.35))) * 0.55 + 0.45);

          // Smooth, wide temperature field so heat blends organically through brown smoke
          float softCrevice = smoothstep(0.84, 0.16, hCenter) * (0.42 + (1.0 - r) * 0.58);
          float radialCoreHeat = (uFlashIntensity * 0.095) / (coreDist * coreDist * 0.18 + 0.62);
          float internalHeat = clamp(
            vEmissive * (0.58 + softCrevice * 0.52) +
            radialCoreHeat * (0.38 + softCrevice * 0.48) * (0.55 + coreFacing * 0.6),
            0.0,
            1.12
          );

          // Rich earthy dark-brown / burnt-umber smoke shading (never cold black, never stark white)
          vec3 warmUmber = mix(uOuterColor, vec3(0.32, 0.20, 0.13), 0.38);
          vec3 deepSoot = uOuterColor * 0.52;
          vec3 dustyBrown = warmUmber * 1.48;
          vec3 sootAlbedo = mix(deepSoot, dustyBrown, clamp(ao * 0.78 + fineDetail * 0.22, 0.0, 1.0));

          // Neutralize cool blue ambient on brown blast smoke
          float ambLum = dot(uAmbientColor, vec3(0.299, 0.587, 0.114));
          vec3 warmAmbient = mix(uAmbientColor, vec3(ambLum) * vec3(1.08, 0.96, 0.86), 0.65);
          vec3 litSoot = sootAlbedo * (
            warmAmbient * 0.56 * ao +
            uKeyColor * wrapLight * uKeyIntensity * 0.54 * ao +
            uRimColor * rimDiff * 0.28
          );

          // Smooth burnt-brown -> deep amber-orange -> golden yellow thermal gradient (compressed to avoid white clipping)
          vec3 rawFire = customBlackbody(clamp(internalHeat * 0.86, 0.0, 0.96));
          vec3 softFire = rawFire / (1.0 + rawFire * 0.24);
          vec3 warmBrownGlow = mix(warmUmber * 1.35, uMidColor * 0.78, 0.52);

          float warmBlend = smoothstep(0.05, 0.68, internalHeat);
          float fireBlend = smoothstep(0.26, 1.05, internalHeat);
          vec3 heatedSmoke = mix(litSoot, litSoot + warmBrownGlow * 0.75 + softFire * (0.42 + softCrevice * 0.35) * uColorIntensity, warmBlend);
          vec3 coreFire = softFire * (0.88 + internalHeat * 0.62) * uColorIntensity;

          finalRgb = mix(heatedSmoke, coreFire, fireBlend);
        } else if (uMode == 2) {
          // SUBTLE NEUTRAL SILKY FLUID SMOKE (soft vapor curls, neutral ash-grey lighting without blue cast)
          vec2 np = (rotUv - 0.5) * 2.35 + seedOff;
          float tSlow = uTime * 0.13;

          vec2 q = vec2(
            fbm(np + vec2(tSlow, -tSlow * 1.15)),
            fbm(np + vec2(5.2, 1.3) + vec2(-tSlow * 0.8, tSlow * 0.9))
          );
          vec2 w = vec2(
            fbm(np + 1.85 * q + vec2(1.7, 9.2) - tSlow * 0.95),
            fbm(np + 1.85 * q + vec2(8.3, 2.8) + tSlow * 0.7)
          );
          float f = fbm(np + 1.65 * w);
          float fDx = fbm(np + 1.65 * w + vec2(0.12, 0.0));
          float fDy = fbm(np + 1.65 * w + vec2(0.0, 0.12));

          // Soft atmospheric vapor with subtle silk curling filaments
          float ridge = 1.0 - abs(f * 2.0 - 1.0);
          float silkFilament = pow(ridge, 1.32);
          float veil = mix(f * 0.68, silkFilament, 0.44);

          // Quintic radial envelope warped by fluid noise so sprites melt seamlessly together
          float warpedR = clamp(r + (0.48 - f) * 0.30, 0.0, 1.0);
          float smoothEnvelope = pow(1.0 - warpedR * warpedR, 2.2);

          outAlpha = smoothEnvelope * (0.18 + veil * 0.92) * mix(0.6, 1.0, tex.a) * vAlpha;
          if (outAlpha <= 0.004) discard;

          if (uRenderPass == 3) {
            gl_FragColor = vec4(vec3(outAlpha), outAlpha);
            return;
          }

          // Gentle fold normal along smoke curls
          vec3 foldN = normalize(vec3((f - fDx) * 2.6 + p.x * 0.28, (fDy - f) * 2.6 - p.y * 0.28, 0.82));
          float foldKey = max(0.0, dot(foldN, normalize(vec3(uKeyDir.x, uKeyDir.y, 0.55))) * 0.55 + 0.45);
          float silkCrest = smoothstep(0.32, 0.92, silkFilament);

          vec3 shadowTone = uOuterColor;
          vec3 midTone = uMidColor;
          vec3 crestTone = uCoreColor;
          vec3 vaporColor = mix(shadowTone, midTone, clamp(f * 0.78 + foldKey * 0.32, 0.0, 1.0));
          vaporColor = mix(vaporColor, crestTone, silkCrest * (0.35 + foldKey * 0.45));

          // Neutralize bluish ambient/rim spill so smoke stays crisp neutral grey unless user tints it
          vec3 ambNeutral = mix(uAmbientColor, vec3(dot(uAmbientColor, vec3(0.299, 0.587, 0.114))), 0.78);
          vec3 rimNeutral = mix(uRimColor, vec3(dot(uRimColor, vec3(0.299, 0.587, 0.114))), 0.82);
          vec3 keyNeutral = mix(uKeyColor, vec3(dot(uKeyColor, vec3(0.299, 0.587, 0.114))), 0.35);

          vec3 lightSum = ambNeutral * 0.72 + keyNeutral * uKeyIntensity * (0.32 + foldKey * 0.44) + rimNeutral * (0.08 + silkCrest * 0.16);
          finalRgb = vaporColor * lightSum * mix(0.92, 1.08, tex.r) * uColorIntensity;
        } else if (uMode == 3) {
          // SINUOUS LICKING FLAME TONGUES (subtle golden-yellow flame texture without white blowout)
          vec2 fp = centered * 2.0;
          float heightT = clamp(0.5 - centered.y, 0.0, 1.0);
          float sway = sin(heightT * 5.2 - uTime * 4.4 + vSeed * 20.0) * 0.24 * heightT;
          float width = mix(0.95, 0.20, pow(heightT, 0.82));
          float xNorm = (fp.x - sway) / max(0.16, width);
          float shape = 1.0 - smoothstep(0.18, 1.05, length(vec2(xNorm, (fp.y + 0.12) * 0.95)));

          vec2 np = vec2(xNorm * 2.0, heightT * 3.1 - uTime * 2.35) + seedOff;
          float warp = fbm(np * 1.25);
          float f = fbm(np * 1.9 + vec2(warp * 1.35, -uTime * 1.25));
          float fineVein = fbm(np * vec2(3.3, 2.2) + vec2(f * 1.4, -uTime * 2.65));
          float ridge = pow(1.0 - abs(f * 2.0 - 1.0), 1.35);
          float yellowTex = smoothstep(0.26, 0.86, ridge * (0.55 + fineVein * 0.7));

          float flameIntensity = shape * (0.34 + ridge * 0.88 + fineVein * 0.28) * mix(0.55, 1.1, tex.a);
          outAlpha = clamp(flameIntensity * vAlpha * 1.08, 0.0, 0.92);
          if (outAlpha <= 0.008) discard;

          if (uRenderPass == 3) {
            gl_FragColor = vec4(vec3(outAlpha), outAlpha);
            return;
          }

          float temp = clamp(flameIntensity * (0.86 - heightT * 0.36) + yellowTex * 0.34 + vEmissive * 0.16, 0.0, 0.96);
          vec3 rawCol = customBlackbody(temp);
          vec3 warmYellow = mix(uMidColor, uCoreColor, 0.78);
          rawCol = mix(rawCol, warmYellow, yellowTex * 0.38 * (1.0 - heightT * 0.35));
          vec3 softCol = rawCol / (1.0 + rawCol * 0.26);
          finalRgb = softCol * (0.78 + temp * 0.56) * uColorIntensity;
        } else if (uMode == 4) {
          // MAGICAL ARCANE STARBURST & LUMINOUS MANA WISP
          vec2 rp = (rotUv - 0.5) * 2.0;
          float dist = length(rp);
          float twinkle = 0.72 + 0.28 * sin(uTime * 5.5 + vSeed * 41.0);

          // Crisp 4-point optical star flare + diagonal micro-glint + soft plasma aura orb
          float core = exp(-dist * dist * 22.0);
          float crossH = exp(-abs(rp.y) * 18.0 - abs(rp.x) * 3.4);
          float crossV = exp(-abs(rp.x) * 18.0 - abs(rp.y) * 3.4);
          vec2 diag = vec2(rp.x + rp.y, rp.x - rp.y) * 0.7071;
          float diagFlare = (exp(-abs(diag.y) * 22.0 - abs(diag.x) * 5.5) + exp(-abs(diag.x) * 22.0 - abs(diag.y) * 5.5)) * 0.42;
          float halo = pow(max(0.0, 1.0 - dist), 2.4) * 0.62;
          float ring = exp(-pow((dist - 0.52) * 9.0, 2.0)) * 0.22 * step(0.65, vSeed);

          float energy = (core * 1.45 + (crossH + crossV) * 0.75 * twinkle + diagFlare * twinkle + halo + ring);
          outAlpha = clamp(energy * mix(0.65, 1.0, tex.a) * vAlpha, 0.0, 1.0);
          if (outAlpha <= 0.005) discard;

          if (uRenderPass == 3) {
            gl_FragColor = vec4(vec3(outAlpha), outAlpha);
            return;
          }

          vec3 col = uOuterColor * (halo * 0.95 + ring * 1.2)
            + uMidColor * ((crossH + crossV + diagFlare) * 0.85 + halo * 0.75)
            + uCoreColor * (core * 1.9 + (crossH + crossV) * 0.45);
          finalRgb = col * vColor * uColorIntensity * (0.95 + vEmissive * 0.6);
        } else {
          // STANDARD LIT VOLUMETRIC PARTICLE (sparks, embers, rain spray)
          outAlpha = tex.a * vAlpha;
          if (outAlpha <= 0.005) discard;

          if (uRenderPass == 3) {
            gl_FragColor = vec4(vec3(outAlpha), outAlpha);
            return;
          }

          float nz = sqrt(max(0.08, 1.0 - min(1.0, r * r)));
          vec3 N = normalize(vec3(p.x, -p.y, nz));
          float keyLight = pow(dot(N, normalize(vec3(uKeyDir.x, uKeyDir.y, 0.4))) * 0.5 + 0.5, 1.3) * uKeyIntensity * 0.55;
          vec3 lit = vColor * tex.rgb * (uAmbientColor * 0.72 + uKeyColor * keyLight + uRimColor * 0.35);
          vec3 glow = vColor * tex.rgb * (1.35 + vEmissive * 1.65);
          finalRgb = mix(lit, glow, clamp(vEmissive, 0.0, 1.0));
        }

        if (uRenderPass == 0) {
          float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vViewDist * vViewDist);
          finalRgb = mix(finalRgb, uFogColor, clamp(fogFactor * (1.0 - clamp(vEmissive, 0.0, 1.0) * 0.8), 0.0, 1.0));
        }

        gl_FragColor = vec4(finalRgb, outAlpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: blending === 'additive' ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
}

export function syncParticleMaterialEnv(
  mat: THREE.ShaderMaterial,
  env: ParticleEnvUniforms,
  colors?: ElementColorParams
) {
  mat.uniforms.uScale.value = env.viewportHeight * env.pixelRatio * 0.48;
  mat.uniforms.uTime.value = env.time;
  mat.uniforms.uKeyDir.value.copy(env.keyDirWorld);
  mat.uniforms.uKeyColor.value.copy(env.keyColor);
  mat.uniforms.uKeyIntensity.value = env.keyIntensity;
  mat.uniforms.uRimDir.value.copy(env.rimDirWorld);
  mat.uniforms.uRimColor.value.copy(env.rimColor);
  mat.uniforms.uAmbientColor.value.copy(env.ambientColor);
  mat.uniforms.uFogColor.value.copy(env.fogColor);
  mat.uniforms.uFogDensity.value = env.fogDensity;
  mat.uniforms.uFlashPos.value.copy(env.flashPos);
  mat.uniforms.uFlashColor.value.copy(env.flashColor);
  mat.uniforms.uFlashIntensity.value = env.flashIntensity;
  mat.uniforms.uRenderPass.value = env.renderPassIndex;
  if (colors) {
    mat.uniforms.uCoreColor.value.set(colors.coreColor);
    mat.uniforms.uMidColor.value.set(colors.midColor);
    mat.uniforms.uOuterColor.value.set(colors.outerColor);
    mat.uniforms.uColorIntensity.value = colors.intensity;
  }
}

// Sculpted 3D flame ribbon shader for fast, realistic sinuous licking tongues with user color controls
export function createFlameRibbonMaterial(seed = 0): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uSeed: { value: seed },
      uWind: { value: new THREE.Vector2(0, 0) },
      uTurb: { value: 1.0 },
      uTurbFreq: { value: 1.0 },
      uVortex: { value: 0.0 },
      uIntensity: { value: 1.04 },
      uCoreColor: { value: new THREE.Color('#ffd04d') },
      uMidColor: { value: new THREE.Color('#e8520c') },
      uOuterColor: { value: new THREE.Color('#4a1808') },
      uRenderPass: { value: 0 },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uSeed;
      uniform vec2 uWind;
      uniform float uTurb;
      uniform float uVortex;

      varying vec2 vUv;
      varying float vViewAlign;

      void main() {
        vUv = uv;
        vec3 p = position;
        float h = uv.y;

        float waveA = sin(h * 4.8 - uTime * 5.2 + uSeed * 6.28) * 0.24 * h * (0.45 + uTurb * 0.14);
        float waveB = cos(h * 7.2 - uTime * 6.8 + uSeed * 11.4) * 0.12 * h * h * (0.35 + uTurb * 0.14);
        p.x += waveA + uWind.x * h * h * 0.26;
        p.z += waveB + uWind.y * h * h * 0.26;

        float twist = uVortex * h * 0.28;
        float ct = cos(twist);
        float st = sin(twist);
        p.xz = vec2(p.x * ct - p.z * st, p.x * st + p.z * ct);

        vec4 wp = modelMatrix * vec4(p, 1.0);
        vec3 worldNormal = normalize(mat3(modelMatrix) * normal);
        vec3 viewDir = normalize(cameraPosition - wp.xyz);
        vViewAlign = abs(dot(worldNormal, viewDir));

        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uSeed;
      uniform float uTurb;
      uniform float uTurbFreq;
      uniform float uIntensity;
      uniform vec3 uCoreColor;
      uniform vec3 uMidColor;
      uniform vec3 uOuterColor;
      uniform int uRenderPass;

      varying vec2 vUv;
      varying float vViewAlign;

      float hash21(vec2 p) {
        p = fract(p * vec2(127.1, 311.7));
        p += dot(p, p + 34.23);
        return fract(p.x * p.y);
      }

      float noise(vec2 p) {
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
          v += a * noise(p);
          p = m * p * 2.03;
          a *= 0.5;
        }
        return v;
      }

      void main() {
        float h = vUv.y;
        float x = (vUv.x - 0.5) * 2.0;

        float curl = sin(h * 5.6 - uTime * 4.6 + uSeed * 9.1) * 0.28 * pow(h, 0.8);
        float taper = mix(0.88, 0.14, pow(h, 0.85));
        float distFromSpine = abs(x - curl) / max(0.12, taper);

        vec2 uvN = vec2((x - curl) * 2.35 * uTurbFreq + uSeed * 5.7, h * 3.05 * uTurbFreq - uTime * 2.45);
        float w1 = fbm(uvN);
        float w2 = fbm(uvN * 1.85 + vec2(w1 * 1.42, -uTime * 1.35));
        float w3 = fbm(uvN * vec2(3.6, 2.2) + vec2(w2 * 1.3, -uTime * 2.9));
        float filament = pow(1.0 - abs(w2 * 2.0 - 1.0), 1.32);
        float yellowStreaks = smoothstep(0.28, 0.88, filament * (0.52 + w3 * 0.72));

        float bodyMask = smoothstep(1.14, 0.06, distFromSpine + (0.46 - w1) * (0.44 + uTurb * 0.055));
        float topFade = smoothstep(1.0, 0.24, h + (0.45 - w2) * 0.52);
        float baseFade = smoothstep(0.0, 0.13, h);
        float angleFade = smoothstep(0.08, 0.48, vViewAlign);

        float density = bodyMask * topFade * baseFade * (0.34 + filament * 0.78 + w3 * 0.22) * angleFade * uIntensity;
        if (density <= 0.014) discard;

        float outAlpha = clamp(density * 0.72, 0.0, 0.86);
        if (uRenderPass == 3) {
          gl_FragColor = vec4(vec3(outAlpha), outAlpha);
          return;
        }

        // Subtle golden-yellow flame veining inside rich ember-orange body (no white blowout)
        float temp = clamp(density * (0.82 - h * 0.36) + yellowStreaks * 0.42 * (1.0 - h * 0.35), 0.0, 0.96);
        vec3 cEdge = mix(uOuterColor, uMidColor * 0.55, 0.55);
        vec3 cOrange = uMidColor;
        vec3 cGold = mix(uMidColor, uCoreColor, 0.62);
        vec3 cYellow = uCoreColor;

        vec3 col = cEdge;
        if (temp < 0.34) col = mix(cEdge, cOrange, temp / 0.34);
        else if (temp < 0.70) col = mix(cOrange, cGold, (temp - 0.34) / 0.36);
        else col = mix(cGold, cYellow, (temp - 0.70) / 0.30);

        // Weave subtle bright yellow inner streaks across the flame tongues
        col = mix(col, mix(cGold, cYellow, 0.72), yellowStreaks * 0.42 * (1.0 - h * 0.42));
        vec3 softCol = col / (1.0 + col * 0.26);

        gl_FragColor = vec4(softCol * (0.78 + temp * 0.58), outAlpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    side: THREE.DoubleSide,
  });
}

// Fast 3D Silky Fluid Smoke Veil Sheet Shader (continuous domain-warped curling vapor curtains)
export function createSmokeVeilMaterial(seed = 0): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uSeed: { value: seed },
      uWind: { value: new THREE.Vector2(0, 0) },
      uTurb: { value: 3.5 },
      uTurbFreq: { value: 1.0 },
      uVortex: { value: 1.5 },
      uDensity: { value: 1.0 },
      uKeyDir: { value: new THREE.Vector3(0.5, 0.8, 0.4).normalize() },
      uKeyColor: { value: new THREE.Color(0xfff1dc) },
      uKeyIntensity: { value: 2.2 },
      uRimColor: { value: new THREE.Color(0xc6c8cc) },
      uAmbientColor: { value: new THREE.Color(0x47494e) },
      uCoreColor: { value: new THREE.Color('#dcdcd8') },
      uMidColor: { value: new THREE.Color('#8d8e90') },
      uOuterColor: { value: new THREE.Color('#2b2b2d') },
      uColorIntensity: { value: 1.02 },
      uRenderPass: { value: 0 },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uSeed;
      uniform vec2 uWind;
      uniform float uTurb;
      uniform float uVortex;

      varying vec2 vUv;
      varying float vViewAlign;

      void main() {
        vUv = uv;
        vec3 p = position;
        float h = uv.y;

        float swayA = sin(h * 3.4 - uTime * 1.25 + uSeed * 6.28) * 0.42 * h * (0.45 + uTurb * 0.11);
        float swayB = cos(h * 4.8 - uTime * 1.55 + uSeed * 10.3) * 0.28 * h * (0.4 + uTurb * 0.1);
        p.x += swayA + uWind.x * h * h * 0.34;
        p.z += swayB + uWind.y * h * h * 0.34;

        float twist = uVortex * h * 0.26 + sin(uTime * 0.45 + uSeed) * 0.25 * h;
        float ct = cos(twist);
        float st = sin(twist);
        p.xz = vec2(p.x * ct - p.z * st, p.x * st + p.z * ct);

        vec4 wp = modelMatrix * vec4(p, 1.0);
        vec3 worldNormal = normalize(mat3(modelMatrix) * normal);
        vec3 viewDir = normalize(cameraPosition - wp.xyz);
        vViewAlign = abs(dot(worldNormal, viewDir));

        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uSeed;
      uniform float uTurb;
      uniform float uTurbFreq;
      uniform float uDensity;
      uniform vec3 uKeyDir;
      uniform vec3 uKeyColor;
      uniform float uKeyIntensity;
      uniform vec3 uRimColor;
      uniform vec3 uAmbientColor;
      uniform vec3 uCoreColor;
      uniform vec3 uMidColor;
      uniform vec3 uOuterColor;
      uniform float uColorIntensity;
      uniform int uRenderPass;

      varying vec2 vUv;
      varying float vViewAlign;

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
        float h = vUv.y;
        float x = (vUv.x - 0.5) * 2.0;

        // Expanding plume column shape (narrower near emitter, wide silky clouds higher up)
        float spread = mix(0.45, 1.0, pow(h, 0.58));
        float xNorm = x / spread;
        float sideFade = smoothstep(1.08, 0.12, abs(xNorm));
        float baseFade = smoothstep(0.0, 0.16, h);
        float topFade = smoothstep(1.0, 0.58, h);
        float angleFade = smoothstep(0.08, 0.52, vViewAlign);

        vec2 uvN = vec2(xNorm * 1.45 * uTurbFreq + uSeed * 7.3, h * 2.15 * uTurbFreq - uTime * 0.42);
        vec2 q = vec2(
          fbm(uvN + vec2(uTime * 0.11, -uTime * 0.22)),
          fbm(uvN + vec2(4.7, 1.9) + vec2(-uTime * 0.09, -uTime * 0.18))
        );
        float warpAmt = 1.15 + uTurb * 0.14;
        vec2 w = vec2(
          fbm(uvN + warpAmt * q + vec2(1.7, 8.2) - uTime * 0.14),
          fbm(uvN + warpAmt * q + vec2(7.9, 2.5) + uTime * 0.11)
        );
        float f = fbm(uvN + 1.55 * w);
        float fDx = fbm(uvN + 1.55 * w + vec2(0.09, 0.0));
        float fDy = fbm(uvN + 1.55 * w + vec2(0.0, 0.09));

        float silk = pow(1.0 - abs(f * 2.0 - 1.0), 1.3);
        float lacyDensity = mix(f * 0.66, silk, 0.46);
        float alpha = sideFade * baseFade * topFade * angleFade * lacyDensity * 0.42 * uDensity;
        if (alpha <= 0.005) discard;

        if (uRenderPass == 3) {
          gl_FragColor = vec4(vec3(alpha), alpha);
          return;
        }

        vec3 foldN = normalize(vec3((f - fDx) * 2.5, (fDy - f) * 2.5, 0.84));
        float keyLit = max(0.0, dot(foldN, normalize(vec3(uKeyDir.x, uKeyDir.y, 0.55))) * 0.55 + 0.45);
        float highlight = smoothstep(0.36, 0.92, silk);

        vec3 baseCol = mix(uOuterColor, uMidColor, clamp(f * 0.78 + keyLit * 0.3, 0.0, 1.0));
        baseCol = mix(baseCol, uCoreColor, highlight * (0.36 + keyLit * 0.42));

        vec3 ambNeutral = mix(uAmbientColor, vec3(dot(uAmbientColor, vec3(0.299, 0.587, 0.114))), 0.78);
        vec3 rimNeutral = mix(uRimColor, vec3(dot(uRimColor, vec3(0.299, 0.587, 0.114))), 0.82);
        vec3 keyNeutral = mix(uKeyColor, vec3(dot(uKeyColor, vec3(0.299, 0.587, 0.114))), 0.35);

        vec3 lighting = ambNeutral * 0.7 + keyNeutral * uKeyIntensity * (0.32 + keyLit * 0.44) + rimNeutral * (0.08 + highlight * 0.16);
        gl_FragColor = vec4(baseCol * lighting * uColorIntensity, clamp(alpha, 0.0, 0.82));
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    side: THREE.DoubleSide,
  });
}

// Procedural Animated Arcane Magic Sigil / Rune Circle Shader
export function createMagicSigilMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uPulse: { value: 0 },
      uStyle: { value: 0 }, // 0=arcane, 1=celestial, 2=frost, 3=eldritch
      uCoreColor: { value: new THREE.Color('#fff5ff') },
      uMidColor: { value: new THREE.Color('#a855f7') },
      uOuterColor: { value: new THREE.Color('#38bdf8') },
      uIntensity: { value: 1.35 },
      uRenderPass: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uPulse;
      uniform int uStyle;
      uniform vec3 uCoreColor;
      uniform vec3 uMidColor;
      uniform vec3 uOuterColor;
      uniform float uIntensity;
      uniform int uRenderPass;

      varying vec2 vUv;

      const float PI = 3.14159265359;

      // Signed distance to a regular N-sided polygon outline
      float sdPoly(vec2 p, float r, float n) {
        float a = atan(p.y, p.x) + PI;
        float seg = (2.0 * PI) / n;
        float d = cos(floor(0.5 + a / seg) * seg - a) * length(p);
        return abs(d - r);
      }

      mat2 rot2(float a) {
        float c = cos(a);
        float s = sin(a);
        return mat2(c, -s, s, c);
      }

      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        if (r > 1.0) discard;

        float angle = atan(p.y, p.x);

        // Outer concentric arcane rings
        float ring1 = exp(-pow((r - 0.92) * 52.0, 2.0));
        float ring2 = exp(-pow((r - 0.82) * 65.0, 2.0));
        float ring3 = exp(-pow((r - 0.54) * 58.0, 2.0));
        float ring4 = exp(-pow((r - 0.26) * 48.0, 2.0));

        // Animated rune glyph ticks between ring1 & ring2
        float runeAngle = angle + uTime * 0.32;
        float runeBand = smoothstep(0.83, 0.845, r) * (1.0 - smoothstep(0.895, 0.91, r));
        float sector = fract(runeAngle / (2.0 * PI) * 24.0);
        float runeId = floor(runeAngle / (2.0 * PI) * 24.0);
        float glyphHash = fract(sin(runeId * 127.1 + float(uStyle) * 19.3) * 43758.5453);
        float glyphBar = smoothstep(0.18, 0.25, sector) * (1.0 - smoothstep(0.75, 0.82, sector));
        float glyphSplit = abs(fract(sector * (2.0 + floor(glyphHash * 3.0))) - 0.5);
        float runes = runeBand * glyphBar * smoothstep(0.14, 0.24, glyphSplit) * 0.95;

        // Sacred interlocking star geometry (changes symmetry by Magic Element style!)
        float sides = uStyle == 1 ? 4.0 : (uStyle == 2 ? 6.0 : (uStyle == 3 ? 5.0 : 3.0));
        vec2 pRotA = rot2(uTime * 0.24) * p;
        vec2 pRotB = rot2(-uTime * 0.24 + PI / sides) * p;
        float polyA = exp(-sdPoly(pRotA, 0.56, sides) * 46.0);
        float polyB = exp(-sdPoly(pRotB, 0.56, sides) * 46.0);

        // Inner radial spokes / lotus rays
        float spokeCount = uStyle == 2 ? 12.0 : (uStyle == 1 ? 16.0 : 8.0);
        float spokeWave = pow(max(0.0, cos((angle - uTime * 0.45) * spokeCount)), 16.0);
        float spokes = spokeWave * smoothstep(0.26, 0.34, r) * (1.0 - smoothstep(0.52, 0.56, r)) * 0.72;

        // Pulsing energy wave on trigger / spell cast
        float castRingPos = clamp(1.0 - uPulse, 0.0, 1.0) * 0.96;
        float castWave = exp(-pow((r - castRingPos) * 16.0, 2.0)) * uPulse * 1.9;

        // Soft glowing arcane floor aura
        float centerGlow = exp(-r * r * 5.2) * (0.42 + uPulse * 0.65);
        float rimAura = exp(-pow((r - 0.87) * 9.5, 2.0)) * 0.32;

        float lineMask = clamp(ring1 + ring2 * 0.85 + ring3 * 0.9 + ring4 * 0.75 + polyA * 0.85 + polyB * 0.85 + runes + spokes + castWave, 0.0, 2.2);
        float totalEnergy = lineMask + centerGlow + rimAura;
        float alpha = clamp(totalEnergy * 0.82 * (1.0 - smoothstep(0.94, 1.0, r)), 0.0, 1.0);
        if (alpha <= 0.005) discard;

        if (uRenderPass == 3) {
          gl_FragColor = vec4(vec3(alpha), alpha);
          return;
        }

        vec3 col = uOuterColor * (rimAura * 1.3 + centerGlow * 0.9 + ring1 * 0.5)
          + uMidColor * (lineMask * 0.85 + centerGlow * 0.8)
          + uCoreColor * (pow(clamp(lineMask, 0.0, 1.5), 1.65) * 0.95 + castWave * 1.4);

        gl_FragColor = vec4(col * uIntensity, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

// Helical Ascending Magical Energy Ribbon Shader
export function createMagicRibbonMaterial(seed = 0): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uSeed: { value: seed },
      uPulse: { value: 0 },
      uCoreColor: { value: new THREE.Color('#fff5ff') },
      uMidColor: { value: new THREE.Color('#a855f7') },
      uOuterColor: { value: new THREE.Color('#38bdf8') },
      uIntensity: { value: 1.35 },
      uRenderPass: { value: 0 },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uSeed;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec3 p = position;
        float wave = sin(uv.y * 8.0 - uTime * 3.8 + uSeed * 6.28) * 0.08 * uv.y;
        p.x += wave;
        p.z += cos(uv.y * 7.0 - uTime * 3.2 + uSeed * 9.4) * 0.08 * uv.y;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uSeed;
      uniform float uPulse;
      uniform vec3 uCoreColor;
      uniform vec3 uMidColor;
      uniform vec3 uOuterColor;
      uniform float uIntensity;
      uniform int uRenderPass;

      varying vec2 vUv;

      void main() {
        float across = abs(vUv.x - 0.5) * 2.0;
        float along = vUv.y;

        // Flowing luminous energy strands running upward along the ribbon
        float flow1 = 0.5 + 0.5 * sin(along * 18.0 - uTime * 5.8 + uSeed * 12.0);
        float flow2 = 0.5 + 0.5 * sin(along * 31.0 - uTime * 8.4 + vUv.x * 5.0 + uSeed * 7.0);
        float spine = exp(-across * across * 14.0);
        float edgeGlow = pow(max(0.0, 1.0 - across), 1.85);
        float endFade = smoothstep(0.0, 0.14, along) * smoothstep(1.0, 0.72, along);

        float strand = (spine * (0.75 + flow1 * 0.65) + edgeGlow * (0.28 + flow2 * 0.45)) * endFade * (1.0 + uPulse * 0.75);
        float alpha = clamp(strand * 0.85, 0.0, 1.0);
        if (alpha <= 0.006) discard;

        if (uRenderPass == 3) {
          gl_FragColor = vec4(vec3(alpha), alpha);
          return;
        }

        vec3 col = uOuterColor * edgeGlow * 0.85
          + uMidColor * (edgeGlow * 0.65 + spine * 0.9)
          + uCoreColor * spine * (1.1 + flow1 * 0.85);
        gl_FragColor = vec4(col * uIntensity, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

// 1. Vertical Mystic Dimensional Portal Shader (fiery sparking rim + swirling astral vortex interior)
export function createMagicPortalMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uPulse: { value: 0 },
      uCoreColor: { value: new THREE.Color('#ffe299') },
      uMidColor: { value: new THREE.Color('#f97316') },
      uOuterColor: { value: new THREE.Color('#b45309') },
      uIntensity: { value: 1.25 },
      uRenderPass: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uPulse;
      uniform vec3 uCoreColor;
      uniform vec3 uMidColor;
      uniform vec3 uOuterColor;
      uniform float uIntensity;
      uniform int uRenderPass;

      varying vec2 vUv;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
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
        for (int i = 0; i < 4; i++) {
          v += a * vnoise(p);
          p *= 2.05;
          a *= 0.5;
        }
        return v;
      }

      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        if (r > 1.0) discard;

        float angle = atan(p.y, p.x);
        float spin = angle + uTime * 2.6 + (1.0 - r) * 3.8;
        float n1 = fbm(vec2(cos(spin) * 2.2, sin(spin) * 2.2) + vec2(r * 4.0 - uTime * 1.8, uTime * 0.4));
        float n2 = fbm(vec2(angle * 3.5 + uTime * 3.4, r * 6.5 - uTime * 2.4));

        // Crackling glowing spark-ring perimeter
        float ringDist = abs(r - (0.76 + (n1 - 0.5) * 0.09));
        float outerRing = exp(-ringDist * ringDist * 140.0) * (0.75 + n2 * 0.85);
        float haloRing = exp(-ringDist * ringDist * 26.0) * (0.42 + n1 * 0.55);

        // Swirling translucent inner dimensional rift vortex
        float interiorMask = smoothstep(0.79, 0.56, r);
        float swirlArms = pow(0.5 + 0.5 * sin(angle * 5.0 + r * 11.0 - uTime * 4.2 + n1 * 3.0), 2.4);
        float centerVoid = smoothstep(0.02, 0.58, r);
        float riftEnergy = interiorMask * (0.16 + swirlArms * 0.34 * centerVoid + n2 * 0.14);

        float pulseWave = exp(-pow((r - (1.0 - uPulse) * 0.88) * 14.0, 2.0)) * uPulse * 1.4;
        float alpha = clamp((outerRing * 1.15 + haloRing * 0.72 + riftEnergy + pulseWave) * (1.0 - smoothstep(0.92, 1.0, r)), 0.0, 0.96);
        if (alpha <= 0.008) discard;

        if (uRenderPass == 3) {
          gl_FragColor = vec4(vec3(alpha), alpha);
          return;
        }

        vec3 col = uOuterColor * (riftEnergy * 1.15 + haloRing * 0.95)
          + uMidColor * (haloRing * 1.1 + outerRing * 0.85 + swirlArms * interiorMask * 0.45)
          + uCoreColor * (outerRing * 1.25 + pulseWave * 1.15);
        col = col / (1.0 + col * 0.25);

        gl_FragColor = vec4(col * uIntensity, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

// 2. 3D Hexagonal Arcane Barrier Dome Shader (Fresnel energy shell + crisp hex honeycomb grid + cast ripple)
export function createMagicShieldMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uPulse: { value: 0 },
      uCoreColor: { value: new THREE.Color('#ccf7ff') },
      uMidColor: { value: new THREE.Color('#22d3ee') },
      uOuterColor: { value: new THREE.Color('#2563eb') },
      uIntensity: { value: 1.25 },
      uRenderPass: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalWorld;
      varying vec3 vWorldPos;

      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vNormalWorld = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uPulse;
      uniform vec3 uCoreColor;
      uniform vec3 uMidColor;
      uniform vec3 uOuterColor;
      uniform float uIntensity;
      uniform int uRenderPass;

      varying vec2 vUv;
      varying vec3 vNormalWorld;
      varying vec3 vWorldPos;

      // Exact hexagonal grid edge distance
      float hexDist(vec2 p) {
        p = abs(p);
        float c = dot(p, normalize(vec2(1.0, 1.7320508)));
        return max(c, p.x);
      }

      float hexEdge(vec2 uv) {
        vec2 r = vec2(1.0, 1.7320508);
        vec2 h = r * 0.5;
        vec2 a = mod(uv, r) - h;
        vec2 b = mod(uv - h, r) - h;
        vec2 gv = dot(a, a) < dot(b, b) ? a : b;
        float d = 0.5 - hexDist(gv);
        return smoothstep(0.06, 0.012, d);
      }

      void main() {
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 N = normalize(vNormalWorld);
        float ndotv = abs(dot(N, V));
        float fresnel = pow(1.0 - ndotv, 2.35);

        // Seamless hex lattice mapped across the dome
        vec2 hexUv = vec2(vUv.x * 22.0 + uTime * 0.14, vUv.y * 11.0);
        float hexLine = hexEdge(hexUv);

        // Traveling protective scan band & cast-spell impact ripple
        float scan = exp(-pow((vUv.y - fract(uTime * 0.24)) * 9.0, 2.0)) * 0.72;
        float castRipple = exp(-pow((vUv.y - (1.0 - uPulse)) * 12.0, 2.0)) * uPulse * 1.45;

        // Ground contact seam glow
        float baseRing = smoothstep(0.14, 0.0, vUv.y) * 0.85;
        float topFade = smoothstep(1.0, 0.88, vUv.y);

        float shellEnergy = (fresnel * 0.92 + hexLine * (0.28 + fresnel * 0.85 + scan * 0.75 + castRipple) + scan * 0.22 + baseRing) * topFade;
        float alpha = clamp(shellEnergy * 0.78, 0.0, 0.92);
        if (alpha <= 0.008) discard;

        if (uRenderPass == 3) {
          gl_FragColor = vec4(vec3(alpha), alpha);
          return;
        }

        vec3 col = uOuterColor * (fresnel * 0.95 + baseRing * 0.8)
          + uMidColor * (hexLine * 0.85 + fresnel * 0.75 + scan * 0.7)
          + uCoreColor * (hexLine * (fresnel * 0.8 + castRipple * 1.1) + castRipple * 0.85);
        col = col / (1.0 + col * 0.25);

        gl_FragColor = vec4(col * uIntensity, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

// 3. Vertical Astral Summoning Pillar Beam Shader
export function createMagicBeamMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uPulse: { value: 0 },
      uCoreColor: { value: new THREE.Color('#fff0b8') },
      uMidColor: { value: new THREE.Color('#f59e0b') },
      uOuterColor: { value: new THREE.Color('#ea580c') },
      uIntensity: { value: 1.25 },
      uRenderPass: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying float vViewAlign;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vec3 N = normalize(mat3(modelMatrix) * normal);
        vec3 V = normalize(cameraPosition - wp.xyz);
        vViewAlign = abs(dot(N, V));
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uPulse;
      uniform vec3 uCoreColor;
      uniform vec3 uMidColor;
      uniform vec3 uOuterColor;
      uniform float uIntensity;
      uniform int uRenderPass;

      varying vec2 vUv;
      varying float vViewAlign;

      void main() {
        float h = vUv.y;
        float theta = vUv.x * 6.2831853;

        // Rising vertical celestial plasma streaks & helical energy pulses
        float streak1 = pow(0.5 + 0.5 * sin(theta * 6.0 + h * 10.0 - uTime * 5.2), 2.4);
        float streak2 = pow(0.5 + 0.5 * sin(theta * 11.0 - h * 14.0 - uTime * 6.8), 3.0);
        float ringWave = pow(0.5 + 0.5 * sin(h * 16.0 - uTime * 7.5), 5.0) * (0.45 + uPulse * 0.9);

        float edgeSoft = pow(clamp(vViewAlign, 0.0, 1.0), 1.35);
        float baseHot = exp(-h * 3.8) * 0.72;
        float vFade = smoothstep(0.0, 0.05, h) * smoothstep(1.0, 0.72, h);

        float energy = (0.28 + streak1 * 0.52 + streak2 * 0.36 + ringWave * 0.55 + baseHot) * edgeSoft * vFade * (1.0 + uPulse * 0.65);
        float alpha = clamp(energy * 0.72, 0.0, 0.9);
        if (alpha <= 0.008) discard;

        if (uRenderPass == 3) {
          gl_FragColor = vec4(vec3(alpha), alpha);
          return;
        }

        vec3 col = uOuterColor * (0.45 + streak2 * 0.65)
          + uMidColor * (0.65 + streak1 * 0.8 + ringWave * 0.6)
          + uCoreColor * (edgeSoft * 0.55 + baseHot * 0.85 + ringWave * 0.55);
        col = col / (1.0 + col * 0.28);

        gl_FragColor = vec4(col * uIntensity, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

// 4. Void Singularity Core (jet-black event horizon with glowing gravitational-lens Fresnel rim)
export function createVoidCoreMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uPulse: { value: 0 },
      uCoreColor: { value: new THREE.Color('#f3d1ff') },
      uMidColor: { value: new THREE.Color('#9333ea') },
      uOuterColor: { value: new THREE.Color('#ec4899') },
      uIntensity: { value: 1.25 },
      uRenderPass: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormalWorld;
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vNormalWorld = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uPulse;
      uniform vec3 uCoreColor;
      uniform vec3 uMidColor;
      uniform vec3 uOuterColor;
      uniform float uIntensity;
      uniform int uRenderPass;

      varying vec3 vNormalWorld;
      varying vec3 vWorldPos;

      void main() {
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 N = normalize(vNormalWorld);
        float ndotv = clamp(dot(N, V), 0.0, 1.0);
        float rim = pow(1.0 - ndotv, 3.2);
        float photonRing = smoothstep(0.32, 0.04, ndotv);

        if (uRenderPass == 3) {
          gl_FragColor = vec4(vec3(1.0), 1.0);
          return;
        }

        // Abyssal black center surrounded by fiery violet-magenta photon ring
        vec3 rimCol = uOuterColor * rim * 1.15
          + uMidColor * photonRing * 1.2
          + uCoreColor * pow(rim, 2.2) * (1.35 + uPulse * 0.9);
        vec3 finalCol = rimCol * uIntensity * (0.95 + 0.1 * sin(uTime * 4.5));
        gl_FragColor = vec4(finalCol, 1.0);
      }
    `,
    transparent: false,
    depthWrite: true,
  });
}

// 5. Relativistic Swirling Accretion Disk Shader for Void Singularity
export function createVoidAccretionMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uPulse: { value: 0 },
      uCoreColor: { value: new THREE.Color('#f3d1ff') },
      uMidColor: { value: new THREE.Color('#9333ea') },
      uOuterColor: { value: new THREE.Color('#ec4899') },
      uIntensity: { value: 1.25 },
      uRenderPass: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uPulse;
      uniform vec3 uCoreColor;
      uniform vec3 uMidColor;
      uniform vec3 uOuterColor;
      uniform float uIntensity;
      uniform int uRenderPass;

      varying vec2 vUv;

      float hash21(vec2 p) {
        p = fract(p * vec2(127.1, 311.7));
        p += dot(p, p + 34.23);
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

      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        if (r < 0.24 || r > 1.0) discard;

        float angle = atan(p.y, p.x);
        float spiral = angle + (1.4 / max(0.22, r)) - uTime * 2.8;
        float n1 = vnoise(vec2(cos(spiral) * 3.0 + r * 5.0, sin(spiral) * 3.0 - uTime * 1.4));
        float n2 = vnoise(vec2(spiral * 2.2, r * 9.0 + uTime * 2.1));
        float arms = pow(0.5 + 0.5 * sin(spiral * 3.0 + n1 * 2.6), 1.9);

        float innerHot = smoothstep(0.24, 0.36, r) * smoothstep(0.68, 0.28, r);
        float diskBand = smoothstep(0.24, 0.35, r) * smoothstep(1.0, 0.44, r);
        float density = diskBand * (0.32 + arms * 0.62 + n2 * 0.25) * (1.0 + uPulse * 0.55);

        float alpha = clamp(density * 0.85, 0.0, 0.94);
        if (alpha <= 0.008) discard;

        if (uRenderPass == 3) {
          gl_FragColor = vec4(vec3(alpha), alpha);
          return;
        }

        vec3 col = uOuterColor * (diskBand * 0.78 + n2 * 0.35)
          + uMidColor * (arms * 0.95 + innerHot * 0.7)
          + uCoreColor * (innerHot * 1.25 + pow(arms, 2.2) * innerHot * 0.8);
        col = col / (1.0 + col * 0.25);

        gl_FragColor = vec4(col * uIntensity, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

export function createShockwaveMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uProgress: { value: 1.0 },
      uColor: { value: new THREE.Color(0xff9b3d) },
      uCoreColor: { value: new THREE.Color(0xfff4d4) },
      uRenderPass: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uProgress;
      uniform vec3 uColor;
      uniform vec3 uCoreColor;
      uniform int uRenderPass;
      varying vec2 vUv;

      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        float ringPos = uProgress * 0.95;
        float ringWidth = 0.07 + uProgress * 0.11;
        float band = smoothstep(ringPos - ringWidth, ringPos, r) * (1.0 - smoothstep(ringPos, ringPos + ringWidth * 0.5, r));
        float fade = pow(max(0.0, 1.0 - uProgress), 1.65);
        float alpha = band * fade * 0.78;
        if (alpha <= 0.004) discard;
        if (uRenderPass == 3) {
          gl_FragColor = vec4(vec3(alpha), alpha);
          return;
        }
        vec3 col = mix(uCoreColor, uColor, uProgress);
        gl_FragColor = vec4(col * 1.5, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

// High-voltage Lightning Arc Ribbon Shader
export function createLightningArcMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uCoreColor: { value: new THREE.Color('#ffffff') },
      uMidColor: { value: new THREE.Color('#7db8ff') },
      uOuterColor: { value: new THREE.Color('#6a40ff') },
      uIntensity: { value: 1.55 },
      uRenderPass: { value: 0 },
    },
    vertexShader: /* glsl */ `
      attribute float aCross;
      attribute float aAlpha;

      varying float vCross;
      varying float vAlpha;

      void main() {
        vCross = aCross;
        vAlpha = aAlpha;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uCoreColor;
      uniform vec3 uMidColor;
      uniform vec3 uOuterColor;
      uniform float uIntensity;
      uniform int uRenderPass;

      varying float vCross;
      varying float vAlpha;

      void main() {
        if (vAlpha <= 0.004) discard;
        float dist = abs(vCross);
        float core = exp(-dist * dist * 22.0);
        float midGlow = exp(-dist * dist * 4.5);
        float outerGlow = pow(max(0.0, 1.0 - dist), 1.65);

        float alpha = clamp((outerGlow * 0.75 + core * 0.5) * vAlpha, 0.0, 1.0);
        if (alpha <= 0.004) discard;

        if (uRenderPass == 3) {
          gl_FragColor = vec4(vec3(alpha), alpha);
          return;
        }

        vec3 col = uOuterColor * outerGlow * 0.9
          + uMidColor * midGlow * 1.65
          + uCoreColor * core * 3.1;
        gl_FragColor = vec4(col * uIntensity * vAlpha, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}
