import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { generateParticleTexture } from '../fx/proceduralTextures';
import {
  ExplosionSimulation,
  FireSimulation,
  FXSimulation,
  LightningSimulation,
  MagicSimulation,
  ParticleInstancingSimulation,
  RainSimulation,
  SmokeSimulation,
  SparksSimulation,
} from '../fx/simulations/FXSimulations';
import { ParticleEnvUniforms } from '../fx/simulations/ParticleShaders';
import { createStudioStage } from '../fx/studioStage';
import {
  evaluateTimeOfDay,
  FX_LIST,
  FXParams,
  FXType,
  LIGHTING_PRESETS,
  RenderPassMode,
} from '../fx/types';

export interface FXViewportHandle {
  trigger: () => void;
  resetSim: () => void;
  resetCamera: () => void;
  renderStill: (width: number, height: number, pass: RenderPassMode) => Promise<string | null>;
  renderFlipbook: (sheetSize: number, pass: RenderPassMode) => Promise<string | null>;
  recordClip: (
    width: number,
    height: number,
    durationSec: number,
    pass: RenderPassMode,
    onProgress: (ratio: number) => void
  ) => Promise<Blob | null>;
}

interface FXViewportProps {
  activeFX: FXType;
  params: FXParams;
  isPlaying: boolean;
  renderPass: RenderPassMode;
  onTexturePreview: (dataUrl: string) => void;
}

const _camTargetPos = new THREE.Vector3();
const _camTargetLook = new THREE.Vector3();
const _flashColor = new THREE.Color(0xff8e2b);
const _flashPos = new THREE.Vector3(0, 1.3, 0);

function passModeToIndex(mode: RenderPassMode): number {
  switch (mode) {
    case 'composite': return 0;
    case 'isolatedAlpha': return 1;
    case 'isolatedBlack': return 2;
    case 'matte': return 3;
  }
}

export const FXViewport = forwardRef<FXViewportHandle, FXViewportProps>(
  function FXViewport({ activeFX, params, isPlaying, renderPass, onTexturePreview }, ref) {
    const mountRef = useRef<HTMLDivElement | null>(null);
    const [contextLost, setContextLost] = useState(false);

    // Live mutable refs so React UI updates never tear down the WebGL canvas
    const activeFXRef = useRef<FXType>(activeFX);
    const paramsRef = useRef<FXParams>(params);
    const isPlayingRef = useRef<boolean>(isPlaying);
    const renderPassRef = useRef<RenderPassMode>(renderPass);

    activeFXRef.current = activeFX;
    paramsRef.current = params;
    isPlayingRef.current = isPlaying;
    renderPassRef.current = renderPass;

    const simsRef = useRef<Record<FXType, FXSimulation> | null>(null);
    const stageRef = useRef<ReturnType<typeof createStudioStage> | null>(null);
    const activeTextureRef = useRef<THREE.CanvasTexture | null>(null);

    // Export hooks populated by mount effect
    const exportApiRef = useRef<{
      renderStill: (w: number, h: number, pass: RenderPassMode) => Promise<string | null>;
      renderFlipbook: (size: number, pass: RenderPassMode) => Promise<string | null>;
      recordClip: (
        w: number,
        h: number,
        sec: number,
        pass: RenderPassMode,
        onProgress: (r: number) => void
      ) => Promise<Blob | null>;
    } | null>(null);

    const cameraTransitionRef = useRef<{
      active: boolean;
      pos: THREE.Vector3;
      target: THREE.Vector3;
    }>({
      active: false,
      pos: new THREE.Vector3(6.8, 3.9, 9.2),
      target: new THREE.Vector3(0.85, 2.5, 0),
    });

    const triggerActive = () => {
      simsRef.current?.[activeFXRef.current]?.trigger();
    };

    const resetActive = () => {
      simsRef.current?.[activeFXRef.current]?.reset();
    };

    const flyCameraToFX = (fx: FXType) => {
      const meta = FX_LIST.find((m) => m.id === fx) ?? FX_LIST[0];
      cameraTransitionRef.current.pos.set(...meta.cameraPos);
      cameraTransitionRef.current.target.set(...meta.cameraTarget);
      cameraTransitionRef.current.active = true;
    };

    useImperativeHandle(ref, () => ({
      trigger: triggerActive,
      resetSim: resetActive,
      resetCamera: () => flyCameraToFX(activeFXRef.current),
      renderStill: async (w, h, pass) =>
        exportApiRef.current ? exportApiRef.current.renderStill(w, h, pass) : null,
      renderFlipbook: async (size, pass) =>
        exportApiRef.current ? exportApiRef.current.renderFlipbook(size, pass) : null,
      recordClip: async (w, h, sec, pass, onProgress) =>
        exportApiRef.current ? exportApiRef.current.recordClip(w, h, sec, pass, onProgress) : null,
    }));

    // Switch visible FX mode & camera framing smoothly
    useEffect(() => {
      const sims = simsRef.current;
      const stage = stageRef.current;
      if (!sims || !stage) return;

      (Object.keys(sims) as FXType[]).forEach((key) => {
        sims[key].setVisible(key === activeFX);
      });
      stage.setMode(activeFX);
      stage.setWetness(activeFX === 'rain' ? 0.92 : 0.0);
      flyCameraToFX(activeFX);
    }, [activeFX]);

    // Regenerate procedural particle texture in real time when texture sliders change
    useEffect(() => {
      const generated = generateParticleTexture(params.textures);
      onTexturePreview(generated.previewDataUrl);

      const prevTex = activeTextureRef.current;
      activeTextureRef.current = generated.texture;

      const sims = simsRef.current;
      if (sims) {
        (Object.keys(sims) as FXType[]).forEach((key) => {
          sims[key].setParticleTexture(generated.texture, params.textures.blending);
        });
      }

      if (prevTex) {
        prevTex.dispose();
      }
    }, [
      params.textures.preset,
      params.textures.softness,
      params.textures.detail,
      params.textures.contrast,
      params.textures.blending,
      onTexturePreview,
    ]);

    // Mount WebGLRenderer & Three.js scene exactly once
    useEffect(() => {
      const container = mountRef.current;
      if (!container) return;

      const isSoftwareGl = (() => {
        try {
          const probeCanvas = document.createElement('canvas');
          const gl = probeCanvas.getContext('webgl2');
          if (!gl) return true;
          const ext = gl.getExtension('WEBGL_debug_renderer_info');
          const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
          const gpu = String(gl.getParameter(param));
          gl.getExtension('WEBGL_lose_context')?.loseContext();
          return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
        } catch {
          return true;
        }
      })();

      let renderer: THREE.WebGLRenderer;
      try {
        renderer = new THREE.WebGLRenderer({
          antialias: !isSoftwareGl,
          alpha: true,
          preserveDrawingBuffer: true,
          powerPreference: 'high-performance',
        });
      } catch {
        setContextLost(true);
        return;
      }

      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = paramsRef.current.lighting.exposure;
      renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
      renderer.shadowMap.enabled = !isSoftwareGl;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);

      container.innerHTML = '';
      container.appendChild(renderer.domElement);

      const onContextLost = (e: Event) => {
        e.preventDefault();
        setContextLost(true);
      };
      const onContextRestored = () => {
        setContextLost(false);
      };
      renderer.domElement.addEventListener('webglcontextlost', onContextLost);
      renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

      const scene = new THREE.Scene();
      const initialPreset = LIGHTING_PRESETS[paramsRef.current.lighting.preset];
      const bgColor = new THREE.Color(initialPreset.bgColor);
      const blackColor = new THREE.Color(0x000000);
      scene.background = bgColor;
      const sceneFog = new THREE.FogExp2(bgColor.getHex(), 0.018);
      scene.fog = sceneFog;

      // Studio environment reflections (PMREM + RoomEnvironment)
      const pmremGenerator = new THREE.PMREMGenerator(renderer);
      const envRT = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
      scene.environment = envRT.texture;
      pmremGenerator.dispose();

      // Camera & OrbitControls
      const initialMeta = FX_LIST.find((m) => m.id === activeFXRef.current) ?? FX_LIST[0];
      const camera = new THREE.PerspectiveCamera(
        46,
        (container.clientWidth || window.innerWidth) / Math.max(1, container.clientHeight || window.innerHeight),
        0.1,
        140
      );
      camera.position.set(...initialMeta.cameraPos);

      const controls = new OrbitControls(camera, renderer.domElement);
      controls.target.set(...initialMeta.cameraTarget);
      controls.enableDamping = !isSoftwareGl;
      controls.dampingFactor = 0.07;
      controls.maxPolarAngle = Math.PI * 0.485;
      controls.minDistance = 2.6;
      controls.maxDistance = 26.0;
      controls.update();

      const stopCameraTransition = () => {
        cameraTransitionRef.current.active = false;
      };
      controls.addEventListener('start', stopCameraTransition);

      // 3-Point Studio Lighting Rig + Dynamic FX Flash Light
      const hemiLight = new THREE.HemisphereLight(initialPreset.hemiSky, initialPreset.hemiGround, 0.72);
      scene.add(hemiLight);

      const keyLight = new THREE.DirectionalLight(initialPreset.keyColor, initialPreset.keyIntensity);
      keyLight.position.set(8, 12, 8);
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.width = 2048;
      keyLight.shadow.mapSize.height = 2048;
      keyLight.shadow.camera.near = 1.0;
      keyLight.shadow.camera.far = 38;
      const d = 10.5;
      keyLight.shadow.camera.left = -d;
      keyLight.shadow.camera.right = d;
      keyLight.shadow.camera.top = d;
      keyLight.shadow.camera.bottom = -d;
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.02;
      scene.add(keyLight);

      const rimLight = new THREE.DirectionalLight(initialPreset.rimColor, 1.15);
      rimLight.position.set(-9, 6, -10);
      scene.add(rimLight);

      const fxFlashLight = new THREE.PointLight(0xff8e2b, 0, 22, 1.6);
      fxFlashLight.position.set(0, 1.4, 0);
      scene.add(fxFlashLight);

      // Build grounded studio lookdev stage
      const maxAniso = renderer.capabilities.getMaxAnisotropy();
      const stage = createStudioStage(maxAniso);
      stage.setMode(activeFXRef.current);
      stage.setWetness(activeFXRef.current === 'rain' ? 0.92 : 0.0);
      scene.add(stage.root);
      stageRef.current = stage;

      // Initial procedural particle texture
      if (!activeTextureRef.current) {
        const gen = generateParticleTexture(paramsRef.current.textures);
        activeTextureRef.current = gen.texture;
        onTexturePreview(gen.previewDataUrl);
      }
      const tex = activeTextureRef.current;

      // Instantiate all 8 FX simulation engines
      const sims: Record<FXType, FXSimulation> = {
        explosion: new ExplosionSimulation(tex),
        fire: new FireSimulation(tex),
        smoke: new SmokeSimulation(tex),
        magic: new MagicSimulation(tex),
        rain: new RainSimulation(tex),
        sparks: new SparksSimulation(tex),
        lightning: new LightningSimulation(tex),
        instancing: new ParticleInstancingSimulation(tex, maxAniso),
      };

      (Object.keys(sims) as FXType[]).forEach((key) => {
        sims[key].setParticleTexture(tex, paramsRef.current.textures.blending);
        sims[key].setVisible(key === activeFXRef.current);
        scene.add(sims[key].group);
      });
      simsRef.current = sims;

      // Pre-warm shaders on hardware GPU
      if (!isSoftwareGl) {
        renderer.compile(scene, camera);
      }

      // Reusable shader lighting uniform package
      const envUniforms: ParticleEnvUniforms = {
        keyDirWorld: new THREE.Vector3(),
        keyColor: new THREE.Color(),
        keyIntensity: 2.4,
        rimDirWorld: new THREE.Vector3(),
        rimColor: new THREE.Color(),
        ambientColor: new THREE.Color(),
        fogColor: new THREE.Color(),
        fogDensity: 0.018,
        flashPos: new THREE.Vector3(0, 1.3, 0),
        flashColor: new THREE.Color(0xff8e2b),
        flashIntensity: 0,
        viewportHeight: container.clientHeight || window.innerHeight,
        pixelRatio: renderer.getPixelRatio(),
        time: 0,
        cameraPosition: new THREE.Vector3(),
        renderPassIndex: 0,
      };

      const onResize = () => {
        if (!container) return;
        const w = Math.max(1, container.clientWidth);
        const h = Math.max(1, container.clientHeight);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
        envUniforms.viewportHeight = h;
        envUniforms.pixelRatio = renderer.getPixelRatio();
      };
      const resizeObserver = new ResizeObserver(onResize);
      resizeObserver.observe(container);

      const onDblClick = () => {
        sims[activeFXRef.current].trigger();
      };
      renderer.domElement.addEventListener('dblclick', onDblClick);

      let frameId = 0;
      let disposed = false;
      let lastTime = performance.now();
      let simElapsed = 0;

      // Helper to configure scene lighting & pass isolation cleanly for both live loop & high-res exports
      const applySceneState = (
        p: FXParams,
        currentFX: FXType,
        passMode: RenderPassMode,
        elapsed: number
      ) => {
        const passIdx = passModeToIndex(passMode);
        const isolated = passIdx !== 0;
        const isSky = p.lighting.backdropMode === 'sky' && !isolated;

        const az = (p.lighting.keyAzimuth * Math.PI) / 180;
        const el = (p.lighting.keyElevation * Math.PI) / 180;
        const lightDist = 15;
        keyLight.position.set(
          Math.cos(el) * Math.cos(az) * lightDist,
          Math.sin(el) * lightDist,
          Math.cos(el) * Math.sin(az) * lightDist
        );
        keyLight.intensity = p.lighting.keyIntensity;
        keyLight.color.set(p.lighting.keyColor);

        rimLight.position.set(
          -Math.cos(az) * 11,
          5.5 + (1 - Math.sin(el)) * 4,
          -Math.sin(az) * 11
        );
        rimLight.color.set(p.lighting.rimColor);
        rimLight.intensity = isSky
          ? 0.65 + p.lighting.keyIntensity * 0.14
          : 0.85 + p.lighting.keyIntensity * 0.18;

        envUniforms.keyDirWorld.copy(keyLight.position).normalize();
        envUniforms.cameraPosition.copy(camera.position);
        envUniforms.renderPassIndex = passIdx;

        stage.setIsolated(isolated, currentFX);

        if (isolated) {
          scene.fog = null;
          if (passIdx === 1) {
            scene.background = null;
            renderer.setClearColor(0x000000, 0);
          } else {
            scene.background = blackColor;
            renderer.setClearColor(0x000000, 1);
          }
          const presetCfg = LIGHTING_PRESETS[p.lighting.preset];
          hemiLight.color.set(presetCfg.hemiSky);
          hemiLight.groundColor.set(presetCfg.hemiGround);
          hemiLight.intensity = 0.78;
          bgColor.set('#000000');
          sceneFog.density = 0;
        } else if (isSky) {
          const sky = evaluateTimeOfDay(p.lighting.timeOfDay);
          stage.skyDome.update(true, elapsed, envUniforms.keyDirWorld, sky, p.lighting.haze);
          bgColor.set(sky.horizonColor);
          hemiLight.color.set(sky.zenithColor).lerp(bgColor, 0.38);
          hemiLight.groundColor.set(sky.groundColor);
          hemiLight.intensity = 0.85;
          scene.background = bgColor;
          renderer.setClearColor(bgColor, 1);
          scene.fog = sceneFog;
          sceneFog.color.copy(bgColor);
          sceneFog.density = 0.004 + p.lighting.haze * 0.032;
        } else {
          const presetCfg = LIGHTING_PRESETS[p.lighting.preset];
          const fallbackSky = evaluateTimeOfDay(p.lighting.timeOfDay);
          stage.skyDome.update(false, elapsed, envUniforms.keyDirWorld, fallbackSky, p.lighting.haze);
          hemiLight.color.set(presetCfg.hemiSky);
          hemiLight.groundColor.set(presetCfg.hemiGround);
          hemiLight.intensity = 0.72;
          bgColor.set(presetCfg.bgColor);
          scene.background = bgColor;
          renderer.setClearColor(bgColor, 1);
          scene.fog = sceneFog;
          sceneFog.color.copy(bgColor);
          sceneFog.density = 0.005 + p.lighting.haze * 0.048;
        }

        renderer.toneMappingExposure = p.lighting.exposure;

        envUniforms.time = elapsed;
        envUniforms.keyColor.copy(keyLight.color);
        envUniforms.keyIntensity = keyLight.intensity;
        envUniforms.rimDirWorld.copy(rimLight.position).normalize();
        envUniforms.rimColor.copy(rimLight.color);
        envUniforms.ambientColor.copy(hemiLight.color).multiplyScalar(isSky ? 0.65 : 0.55);
        envUniforms.fogColor.copy(bgColor);
        envUniforms.fogDensity = sceneFog.density;
      };

      // High-Resolution Production Render & Export Engine
      const getSafeRenderDimensions = (reqW: number, reqH: number): [number, number] => {
        const gl = renderer.getContext();
        const maxDims = gl.getParameter(gl.MAX_VIEWPORT_DIMS) as Int32Array | number[];
        const maxCap = Math.min(isSoftwareGl ? 1920 : 4096, maxDims ? maxDims[0] : 2048);
        const scale = Math.min(1, maxCap / Math.max(reqW, reqH));
        return [Math.max(64, Math.round(reqW * scale)), Math.max(64, Math.round(reqH * scale))];
      };

      const renderAtResolutionToCanvas = (
        targetW: number,
        targetH: number,
        pass: RenderPassMode,
        stepDt = 0
      ): HTMLCanvasElement => {
        const [renderW, renderH] = getSafeRenderDimensions(targetW, targetH);
        const prevW = container.clientWidth || window.innerWidth;
        const prevH = container.clientHeight || window.innerHeight;
        const prevPR = renderer.getPixelRatio();
        const prevAspect = camera.aspect;

        const p = paramsRef.current;
        const currentFX = activeFXRef.current;

        renderer.setPixelRatio(1);
        renderer.setSize(renderW, renderH, false);
        camera.aspect = targetW / targetH;
        camera.updateProjectionMatrix();
        envUniforms.viewportHeight = renderH;
        envUniforms.pixelRatio = 1;

        if (stepDt > 0) {
          simElapsed += stepDt * p.physics.timeScale;
        }
        applySceneState(p, currentFX, pass, simElapsed);
        sims[currentFX].update(stepDt > 0 ? stepDt * p.physics.timeScale : 0.00001, simElapsed, p, envUniforms);
        stage.fieldVisualizer.update(simElapsed, { ...p.fields, showVectors: pass === 'composite' && p.fields.showVectors });
        stage.emitterGizmo.update(p.emitter, pass !== 'composite');

        renderer.clear();
        renderer.render(scene, camera);

        const outCanvas = document.createElement('canvas');
        outCanvas.width = targetW;
        outCanvas.height = targetH;
        const ctx = outCanvas.getContext('2d');
        if (ctx) {
          ctx.clearRect(0, 0, targetW, targetH);
          ctx.drawImage(renderer.domElement, 0, 0, targetW, targetH);
        }

        // Immediately restore live viewport before next paint
        renderer.setPixelRatio(prevPR);
        renderer.setSize(prevW, prevH, false);
        camera.aspect = prevAspect;
        camera.updateProjectionMatrix();
        envUniforms.viewportHeight = prevH;
        envUniforms.pixelRatio = prevPR;
        applySceneState(p, currentFX, renderPassRef.current, simElapsed);
        renderer.render(scene, camera);

        return outCanvas;
      };

      exportApiRef.current = {
        renderStill: async (w, h, pass) => {
          if (disposed) return null;
          const canvas = renderAtResolutionToCanvas(w, h, pass, 0);
          return canvas.toDataURL('image/png');
        },

        renderFlipbook: async (sheetSize, pass) => {
          if (disposed) return null;
          const grid = 4;
          const tile = Math.floor(sheetSize / grid);
          const sheet = document.createElement('canvas');
          sheet.width = tile * grid;
          sheet.height = tile * grid;
          const ctx = sheet.getContext('2d');
          if (!ctx) return null;
          ctx.clearRect(0, 0, sheet.width, sheet.height);

          const currentFX = activeFXRef.current;
          // Trigger fresh detonation/strike/burst/spell at frame 0 for dramatic flipbooks
          if (
            currentFX === 'explosion' ||
            currentFX === 'lightning' ||
            currentFX === 'sparks' ||
            currentFX === 'magic'
          ) {
            sims[currentFX].trigger();
          }

          for (let i = 0; i < grid * grid; i++) {
            const frameCanvas = renderAtResolutionToCanvas(tile, tile, pass, i === 0 ? 0.08 : 0.14);
            const col = i % grid;
            const row = Math.floor(i / grid);
            ctx.drawImage(frameCanvas, col * tile, row * tile, tile, tile);
          }
          return sheet.toDataURL('image/png');
        },

        recordClip: async (w, h, durationSec, pass, onProgress) => {
          if (disposed || typeof MediaRecorder === 'undefined') return null;

          // Cap real-time recording resolution to 1920x1080 so MediaRecorder encodes smoothly
          const recScale = Math.min(1, 1920 / Math.max(w, h));
          const recW = Math.round((w * recScale) / 2) * 2;
          const recH = Math.round((h * recScale) / 2) * 2;

          const recCanvas = document.createElement('canvas');
          recCanvas.width = recW;
          recCanvas.height = recH;
          const recCtx = recCanvas.getContext('2d');
          if (!recCtx) return null;

          const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
            ? 'video/webm;codecs=vp9'
            : 'video/webm';
          const stream = recCanvas.captureStream(30);
          const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 8_000_000 });
          const chunks: BlobPart[] = [];

          return new Promise<Blob | null>((resolve) => {
            recorder.ondataavailable = (ev) => {
              if (ev.data.size > 0) chunks.push(ev.data);
            };
            recorder.onstop = () => {
              resolve(chunks.length ? new Blob(chunks, { type: mime }) : null);
            };

            recorder.start();
            const totalFrames = Math.max(15, Math.round(durationSec * 24));
            let frameIdx = 0;

            const stepFrame = () => {
              if (disposed || frameIdx >= totalFrames) {
                onProgress(1);
                recorder.stop();
                return;
              }
              const frameCanvas = renderAtResolutionToCanvas(recW, recH, pass, 1 / 24);
              recCtx.clearRect(0, 0, recW, recH);
              if (pass !== 'isolatedAlpha') {
                recCtx.fillStyle = '#000000';
                recCtx.fillRect(0, 0, recW, recH);
              }
              recCtx.drawImage(frameCanvas, 0, 0, recW, recH);
              frameIdx++;
              onProgress(frameIdx / totalFrames);
              window.setTimeout(stepFrame, 36);
            };

            stepFrame();
          });
        },
      };

      const afterDraw = (cb: () => void) => {
        const gl = renderer.getContext() as WebGL2RenderingContext;
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (disposed) {
            if (sync) gl.deleteSync(sync);
            return;
          }
          const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (state === gl.UNSIGNALED) {
            frameId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            frameId = window.setTimeout(cb, 75);
          }
        };
        frameId = window.setTimeout(poll, 5);
      };

      const tick = () => {
        if (disposed) return;

        const now = performance.now();
        const rawDt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
        lastTime = now;

        const p = paramsRef.current;
        const currentFX = activeFXRef.current;
        const playing = isPlayingRef.current;
        const simDt = playing ? rawDt * p.physics.timeScale : 0;
        simElapsed += simDt;

        applySceneState(p, currentFX, renderPassRef.current, simElapsed);

        const activeSim = sims[currentFX];
        if (activeSim.getFlashIntensity && activeSim.getFlashColor && activeSim.getFlashPosition) {
          const fi = activeSim.getFlashIntensity();
          activeSim.getFlashColor(_flashColor);
          activeSim.getFlashPosition(_flashPos);
          fxFlashLight.intensity = fi * 1.45;
          fxFlashLight.color.copy(_flashColor);
          fxFlashLight.position.copy(_flashPos);
          envUniforms.flashIntensity = fi;
          envUniforms.flashColor.copy(_flashColor);
          envUniforms.flashPos.copy(_flashPos);
        } else {
          fxFlashLight.intensity = 0;
          envUniforms.flashIntensity = 0;
        }

        if (simDt > 0) {
          activeSim.update(simDt, simElapsed, p, envUniforms);
        } else {
          activeSim.update(0.00001, simElapsed, p, envUniforms);
        }

        const isComposite = renderPassRef.current === 'composite';
        stage.fieldVisualizer.update(simElapsed, { ...p.fields, showVectors: isComposite && p.fields.showVectors });
        stage.emitterGizmo.update(p.emitter, !isComposite);

        if (cameraTransitionRef.current.active) {
          _camTargetPos.copy(cameraTransitionRef.current.pos);
          _camTargetLook.copy(cameraTransitionRef.current.target);
          camera.position.x = THREE.MathUtils.damp(camera.position.x, _camTargetPos.x, 5.5, rawDt);
          camera.position.y = THREE.MathUtils.damp(camera.position.y, _camTargetPos.y, 5.5, rawDt);
          camera.position.z = THREE.MathUtils.damp(camera.position.z, _camTargetPos.z, 5.5, rawDt);
          controls.target.x = THREE.MathUtils.damp(controls.target.x, _camTargetLook.x, 5.5, rawDt);
          controls.target.y = THREE.MathUtils.damp(controls.target.y, _camTargetLook.y, 5.5, rawDt);
          controls.target.z = THREE.MathUtils.damp(controls.target.z, _camTargetLook.z, 5.5, rawDt);

          if (
            camera.position.distanceToSquared(_camTargetPos) < 0.002 &&
            controls.target.distanceToSquared(_camTargetLook) < 0.002
          ) {
            cameraTransitionRef.current.active = false;
          }
        }

        controls.update();
        renderer.clear();
        renderer.render(scene, camera);

        if (isSoftwareGl) {
          afterDraw(tick);
        } else {
          frameId = requestAnimationFrame(tick);
        }
      };

      tick();

      return () => {
        disposed = true;
        cancelAnimationFrame(frameId);
        clearTimeout(frameId);
        resizeObserver.disconnect();
        controls.removeEventListener('start', stopCameraTransition);
        controls.dispose();
        renderer.domElement.removeEventListener('dblclick', onDblClick);
        renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
        renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);

        (Object.keys(sims) as FXType[]).forEach((k) => sims[k].dispose());
        stage.dispose();
        envRT.dispose();
        if (activeTextureRef.current) {
          activeTextureRef.current.dispose();
          activeTextureRef.current = null;
        }
        renderer.dispose();
        simsRef.current = null;
        stageRef.current = null;
        exportApiRef.current = null;
      };
    }, [onTexturePreview]);

    const isAlphaPreview = renderPass === 'isolatedAlpha';

    return (
      <div
        className="relative w-full h-full"
        style={
          isAlphaPreview
            ? {
                backgroundColor: '#12151d',
                backgroundImage:
                  'linear-gradient(45deg, #1b202c 25%, transparent 25%), linear-gradient(-45deg, #1b202c 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #1b202c 75%), linear-gradient(-45deg, transparent 75%, #1b202c 75%)',
                backgroundSize: '24px 24px',
                backgroundPosition: '0 0, 0 12px, 12px -12px, -12px 0px',
              }
            : { backgroundColor: '#080a0f' }
        }
      >
        <div ref={mountRef} className="w-full h-full cursor-grab active:cursor-grabbing" />
        {contextLost && (
          <div className="absolute inset-0 flex items-center justify-center bg-[#0a0c10] text-zinc-200 p-6">
            <div className="max-w-sm text-center space-y-2 border border-white/10 bg-[#12151c] rounded-xl p-6">
              <p className="font-display text-base font-semibold text-white">
                WebGL Context Unavailable
              </p>
              <p className="text-sm text-zinc-400">
                Graphics rendering was paused or hardware acceleration is unavailable in this browser.
              </p>
            </div>
          </div>
        )}
      </div>
    );
  }
);
