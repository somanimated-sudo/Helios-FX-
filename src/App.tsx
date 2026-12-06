import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ControlDock } from './components/ControlDock';
import { FXViewport, FXViewportHandle } from './components/FXViewport';
import {
  BackdropMode,
  ColorPalettePreset,
  evaluateTimeOfDay,
  FX_LIST,
  FXParams,
  FXType,
  getDefaultParamsForFX,
  InspectorTab,
  InstanceMeshType,
  LIGHTING_PRESETS,
  LightingPresetId,
  MAGIC_ELEMENT_OPTIONS,
  MagicElementType,
  RENDER_RESOLUTIONS,
  RenderPassMode,
  RenderResolutionId,
} from './fx/types';

function triggerDownload(href: string, filename: string) {
  const link = document.createElement('a');
  link.href = href;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export default function App() {
  const [activeFX, setActiveFX] = useState<FXType>('explosion');
  const [paramsByFX, setParamsByFX] = useState<Record<FXType, FXParams>>(() => ({
    explosion: getDefaultParamsForFX('explosion'),
    fire: getDefaultParamsForFX('fire'),
    smoke: getDefaultParamsForFX('smoke'),
    magic: getDefaultParamsForFX('magic'),
    rain: getDefaultParamsForFX('rain'),
    sparks: getDefaultParamsForFX('sparks'),
    lightning: getDefaultParamsForFX('lightning'),
    instancing: getDefaultParamsForFX('instancing'),
  }));
  const [activeTab, setActiveTab] = useState<InspectorTab>('physics');
  const [isPlaying, setIsPlaying] = useState(true);
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [texturePreviewUrl, setTexturePreviewUrl] = useState('');

  // Separate Production Rendering State
  const [renderPass, setRenderPass] = useState<RenderPassMode>('composite');
  const [renderResId, setRenderResId] = useState<RenderResolutionId>('1080p');
  const [isRendering, setIsRendering] = useState(false);
  const [recordProgress, setRecordProgress] = useState<number | null>(null);
  const [lastRenderPreview, setLastRenderPreview] = useState<{ url: string; label: string } | null>(null);

  const viewportRef = useRef<FXViewportHandle | null>(null);
  const currentParams = paramsByFX[activeFX];
  const currentMeta = useMemo(
    () => FX_LIST.find((m) => m.id === activeFX) ?? FX_LIST[0],
    [activeFX]
  );

  const handleTexturePreview = useCallback((url: string) => {
    setTexturePreviewUrl(url);
  }, []);

  const updatePhysics = useCallback(
    <K extends keyof FXParams['physics']>(key: K, value: FXParams['physics'][K]) => {
      setParamsByFX((prev) => ({
        ...prev,
        [activeFX]: {
          ...prev[activeFX],
          physics: { ...prev[activeFX].physics, [key]: value },
        },
      }));
    },
    [activeFX]
  );

  const updateEmitter = useCallback(
    <K extends keyof FXParams['emitter']>(key: K, value: FXParams['emitter'][K]) => {
      setParamsByFX((prev) => ({
        ...prev,
        [activeFX]: {
          ...prev[activeFX],
          emitter: { ...prev[activeFX].emitter, [key]: value },
        },
      }));
    },
    [activeFX]
  );

  const updateColors = useCallback(
    <K extends keyof FXParams['colors']>(key: K, value: FXParams['colors'][K]) => {
      setParamsByFX((prev) => ({
        ...prev,
        [activeFX]: {
          ...prev[activeFX],
          colors: { ...prev[activeFX].colors, [key]: value },
        },
      }));
    },
    [activeFX]
  );

  const applyColorPalette = useCallback(
    (pal: ColorPalettePreset) => {
      setParamsByFX((prev) => ({
        ...prev,
        [activeFX]: {
          ...prev[activeFX],
          colors: {
            ...prev[activeFX].colors,
            coreColor: pal.coreColor,
            midColor: pal.midColor,
            outerColor: pal.outerColor,
          },
        },
      }));
    },
    [activeFX]
  );

  const updateFields = useCallback(
    <K extends keyof FXParams['fields']>(key: K, value: FXParams['fields'][K]) => {
      setParamsByFX((prev) => ({
        ...prev,
        [activeFX]: {
          ...prev[activeFX],
          fields: { ...prev[activeFX].fields, [key]: value },
        },
      }));
    },
    [activeFX]
  );

  const updateLighting = useCallback(
    <K extends keyof FXParams['lighting']>(key: K, value: FXParams['lighting'][K]) => {
      setParamsByFX((prev) => ({
        ...prev,
        [activeFX]: {
          ...prev[activeFX],
          lighting: { ...prev[activeFX].lighting, [key]: value },
        },
      }));
    },
    [activeFX]
  );

  const applyLightingPreset = useCallback(
    (presetId: LightingPresetId) => {
      const p = LIGHTING_PRESETS[presetId];
      setParamsByFX((prev) => ({
        ...prev,
        [activeFX]: {
          ...prev[activeFX],
          lighting: {
            ...prev[activeFX].lighting,
            backdropMode: 'studio',
            preset: p.id,
            keyIntensity: p.keyIntensity,
            keyAzimuth: p.keyAzimuth,
            keyElevation: p.keyElevation,
            keyColor: p.keyColor,
            rimColor: p.rimColor,
            exposure: p.exposure,
            haze: p.haze,
          },
        },
      }));
    },
    [activeFX]
  );

  const setBackdropMode = useCallback(
    (mode: BackdropMode) => {
      setParamsByFX((prev) => {
        const cur = prev[activeFX];
        if (mode === 'sky') {
          const sky = evaluateTimeOfDay(cur.lighting.timeOfDay);
          return {
            ...prev,
            [activeFX]: {
              ...cur,
              lighting: {
                ...cur.lighting,
                backdropMode: 'sky',
                keyIntensity: Number(sky.sunIntensity.toFixed(1)),
                keyAzimuth: Math.round(sky.sunAzimuthDeg),
                keyElevation: Math.round(sky.sunElevationDeg),
                keyColor: sky.sunColor,
                rimColor: sky.rimColor,
                exposure: Number(sky.exposure.toFixed(2)),
              },
            },
          };
        }
        const preset = LIGHTING_PRESETS[cur.lighting.preset];
        return {
          ...prev,
          [activeFX]: {
            ...cur,
            lighting: {
              ...cur.lighting,
              backdropMode: 'studio',
              keyIntensity: preset.keyIntensity,
              keyAzimuth: preset.keyAzimuth,
              keyElevation: preset.keyElevation,
              keyColor: preset.keyColor,
              rimColor: preset.rimColor,
              exposure: preset.exposure,
              haze: preset.haze,
            },
          },
        };
      });
    },
    [activeFX]
  );

  const setTimeOfDay = useCallback(
    (hour: number) => {
      const sky = evaluateTimeOfDay(hour);
      setParamsByFX((prev) => ({
        ...prev,
        [activeFX]: {
          ...prev[activeFX],
          lighting: {
            ...prev[activeFX].lighting,
            backdropMode: 'sky',
            timeOfDay: hour,
            keyIntensity: Number(sky.sunIntensity.toFixed(1)),
            keyAzimuth: Math.round(sky.sunAzimuthDeg),
            keyElevation: Math.round(sky.sunElevationDeg),
            keyColor: sky.sunColor,
            rimColor: sky.rimColor,
            exposure: Number(sky.exposure.toFixed(2)),
          },
        },
      }));
    },
    [activeFX]
  );

  const updateInstanceType = useCallback(
    (instanceType: InstanceMeshType) => {
      setParamsByFX((prev) => ({
        ...prev,
        [activeFX]: {
          ...prev[activeFX],
          instanceType,
        },
      }));
    },
    [activeFX]
  );

  const updateMagicElement = useCallback(
    (magicElement: MagicElementType) => {
      const opt = MAGIC_ELEMENT_OPTIONS.find((m) => m.id === magicElement);
      setParamsByFX((prev) => ({
        ...prev,
        [activeFX]: {
          ...prev[activeFX],
          magicElement,
          colors: opt
            ? {
                ...prev[activeFX].colors,
                coreColor: opt.coreColor,
                midColor: opt.midColor,
                outerColor: opt.outerColor,
              }
            : prev[activeFX].colors,
        },
      }));
    },
    [activeFX]
  );

  const updateTextures = useCallback(
    <K extends keyof FXParams['textures']>(key: K, value: FXParams['textures'][K]) => {
      setParamsByFX((prev) => ({
        ...prev,
        [activeFX]: {
          ...prev[activeFX],
          textures: { ...prev[activeFX].textures, [key]: value },
        },
      }));
    },
    [activeFX]
  );

  const handleRestoreDefaults = useCallback(() => {
    setParamsByFX((prev) => ({
      ...prev,
      [activeFX]: getDefaultParamsForFX(activeFX),
    }));
  }, [activeFX]);

  // Production Render Handlers
  const handleRenderStill = useCallback(async () => {
    if (!viewportRef.current || isRendering) return;
    const res = RENDER_RESOLUTIONS.find((r) => r.id === renderResId) ?? RENDER_RESOLUTIONS[1];
    setIsRendering(true);
    try {
      const dataUrl = await viewportRef.current.renderStill(res.width, res.height, renderPass);
      if (dataUrl) {
        setLastRenderPreview({ url: dataUrl, label: `${activeFX} · ${res.tag}` });
        triggerDownload(dataUrl, `helios-${activeFX}-${renderPass}-${res.width}x${res.height}.png`);
      }
    } finally {
      setIsRendering(false);
    }
  }, [activeFX, isRendering, renderPass, renderResId]);

  const handleRenderFlipbook = useCallback(async () => {
    if (!viewportRef.current || isRendering) return;
    const res = RENDER_RESOLUTIONS.find((r) => r.id === renderResId) ?? RENDER_RESOLUTIONS[1];
    const sheetSize = res.width >= 2048 ? 2048 : 1024;
    setIsRendering(true);
    try {
      const dataUrl = await viewportRef.current.renderFlipbook(sheetSize, renderPass);
      if (dataUrl) {
        setLastRenderPreview({ url: dataUrl, label: `${activeFX} 4×4 · ${sheetSize}px` });
        triggerDownload(dataUrl, `helios-${activeFX}-flipbook4x4-${renderPass}-${sheetSize}.png`);
      }
    } finally {
      setIsRendering(false);
    }
  }, [activeFX, isRendering, renderPass, renderResId]);

  const handleRecordClip = useCallback(
    async (durationSec: number) => {
      if (!viewportRef.current || isRendering) return;
      const res = RENDER_RESOLUTIONS.find((r) => r.id === renderResId) ?? RENDER_RESOLUTIONS[1];
      setIsRendering(true);
      setRecordProgress(0);
      try {
        const blob = await viewportRef.current.recordClip(
          res.width,
          res.height,
          durationSec,
          renderPass,
          (ratio) => setRecordProgress(ratio)
        );
        if (blob) {
          const url = URL.createObjectURL(blob);
          triggerDownload(url, `helios-${activeFX}-${renderPass}-${res.width}x${res.height}-${durationSec}s.webm`);
          window.setTimeout(() => URL.revokeObjectURL(url), 4000);
        }
      } finally {
        setRecordProgress(null);
        setIsRendering(false);
      }
    },
    [activeFX, isRendering, renderPass, renderResId]
  );

  // Keyboard shortcuts: Space (trigger), P (pause), R (reset), H (collapse HUD), 1-8 (FX switch)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.code === 'Space') {
        e.preventDefault();
        viewportRef.current?.trigger();
      } else if (e.key === 'h' || e.key === 'H') {
        setIsCollapsed((v) => !v);
      } else if (e.key === 'p' || e.key === 'P') {
        setIsPlaying((v) => !v);
      } else if (e.key === 'r' || e.key === 'R') {
        viewportRef.current?.resetSim();
      } else {
        const num = parseInt(e.key, 10);
        if (num >= 1 && num <= FX_LIST.length) {
          setActiveFX(FX_LIST[num - 1].id);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <div className="relative w-screen h-screen overflow-hidden bg-[#0a0c10] select-none">
      {/* Full-Bleed 3D WebGL Stage Viewport */}
      <FXViewport
        ref={viewportRef}
        activeFX={activeFX}
        params={currentParams}
        isPlaying={isPlaying}
        renderPass={renderPass}
        onTexturePreview={handleTexturePreview}
      />

      {/* Clean 3-Zone Top Bar (Single Row, Solid Translucent Slate — Zero Backdrop-Blur Over WebGL) */}
      <header className="fixed top-0 left-0 right-0 z-20 flex items-center justify-between gap-6 px-6 py-3 bg-[#0c0e14]/92 border-b border-white/8">
        {/* Zone 1: Single-element Brand Wordmark */}
        <h1 className="font-display text-lg font-semibold tracking-tight text-white whitespace-nowrap shrink-0">
          Helios FX
        </h1>

        {/* Zone 2: Clean Single-Line FX Element Navigation */}
        <nav
          aria-label="3D FX Elements"
          className="flex items-center gap-5 overflow-x-auto no-scrollbar py-0.5"
        >
          {FX_LIST.map((fx) => {
            const isSelected = fx.id === activeFX;
            return (
              <button
                key={fx.id}
                type="button"
                onClick={() => setActiveFX(fx.id)}
                className={`relative py-1 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-amber-500 ${
                  isSelected ? 'text-white' : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                {fx.label}
                {isSelected && (
                  <span
                    aria-hidden="true"
                    className="absolute left-0 right-0 -bottom-[13px] h-[2px] bg-amber-500"
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Single Primary Action */}
        <div className="shrink-0">
          <button
            type="button"
            onClick={() => viewportRef.current?.trigger()}
            className="px-4 py-2 text-xs font-semibold text-[#0a0c10] bg-amber-500 hover:bg-amber-400 active:scale-[0.98] rounded-lg transition-all whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-amber-300"
          >
            {currentMeta.actionLabel}
          </button>
        </div>
      </header>

      {/* Discreet Camera Hint when Dock is Collapsed */}
      {isCollapsed && (
        <div className="fixed bottom-4 left-5 z-10 text-xs text-zinc-400 pointer-events-none">
          Drag to orbit · Scroll to zoom · Space to trigger · H for controls
        </div>
      )}

      {/* Collapsible Right-Side Parameter Panel */}
      <ControlDock
        meta={currentMeta}
        params={currentParams}
        activeTab={activeTab}
        onTabChange={setActiveTab}
        isCollapsed={isCollapsed}
        onToggleCollapse={() => setIsCollapsed((v) => !v)}
        isPlaying={isPlaying}
        onTogglePlay={() => setIsPlaying((v) => !v)}
        onResetSim={() => viewportRef.current?.resetSim()}
        onResetCamera={() => viewportRef.current?.resetCamera()}
        onRestoreDefaults={handleRestoreDefaults}
        onUpdatePhysics={updatePhysics}
        onUpdateEmitter={updateEmitter}
        onUpdateColors={updateColors}
        onApplyColorPalette={applyColorPalette}
        onUpdateFields={updateFields}
        onUpdateLighting={updateLighting}
        onApplyLightingPreset={applyLightingPreset}
        onSetBackdropMode={setBackdropMode}
        onSetTimeOfDay={setTimeOfDay}
        onUpdateInstanceType={updateInstanceType}
        onUpdateMagicElement={updateMagicElement}
        onUpdateTextures={updateTextures}
        texturePreviewUrl={texturePreviewUrl}
        renderPass={renderPass}
        onRenderPassChange={setRenderPass}
        renderResId={renderResId}
        onRenderResChange={setRenderResId}
        isRendering={isRendering}
        recordProgress={recordProgress}
        lastRenderPreview={lastRenderPreview}
        onRenderStill={handleRenderStill}
        onRenderFlipbook={handleRenderFlipbook}
        onRecordClip={handleRecordClip}
      />
    </div>
  );
}
