import {
  Box,
  Camera,
  ChevronLeft,
  ChevronRight,
  CloudSun,
  Compass,
  Download,
  Film,
  Flame,
  Grid2x2,
  Moon,
  Palette,
  Pause,
  Play,
  RotateCcw,
  Sliders,
  Sun,
  Video,
  Wind,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { generateTextureThumbnails } from '../fx/proceduralTextures';
import {
  BackdropMode,
  BlendingMode,
  COLOR_PALETTE_PRESETS,
  ColorPalettePreset,
  EMITTER_OPTIONS,
  EmitterType,
  formatTimeOfDay,
  FXMeta,
  FXParams,
  InspectorTab,
  INSTANCE_MESH_OPTIONS,
  InstanceMeshType,
  LIGHTING_PRESETS,
  LightingPresetId,
  MAGIC_ELEMENT_OPTIONS,
  MagicElementType,
  RENDER_PASS_OPTIONS,
  RENDER_RESOLUTIONS,
  RenderPassMode,
  RenderResolutionId,
  TEXTURE_PRESETS,
  TexturePresetId,
  TOD_PRESETS,
} from '../fx/types';

interface ControlDockProps {
  meta: FXMeta;
  params: FXParams;
  activeTab: InspectorTab;
  onTabChange: (tab: InspectorTab) => void;
  isCollapsed: boolean;
  onToggleCollapse: () => void;
  isPlaying: boolean;
  onTogglePlay: () => void;
  onResetSim: () => void;
  onResetCamera: () => void;
  onRestoreDefaults: () => void;
  onUpdatePhysics: <K extends keyof FXParams['physics']>(key: K, value: FXParams['physics'][K]) => void;
  onUpdateEmitter: <K extends keyof FXParams['emitter']>(key: K, value: FXParams['emitter'][K]) => void;
  onUpdateColors: <K extends keyof FXParams['colors']>(key: K, value: FXParams['colors'][K]) => void;
  onApplyColorPalette: (palette: ColorPalettePreset) => void;
  onUpdateFields: <K extends keyof FXParams['fields']>(key: K, value: FXParams['fields'][K]) => void;
  onUpdateLighting: <K extends keyof FXParams['lighting']>(key: K, value: FXParams['lighting'][K]) => void;
  onApplyLightingPreset: (preset: LightingPresetId) => void;
  onSetBackdropMode: (mode: BackdropMode) => void;
  onSetTimeOfDay: (hour: number) => void;
  onUpdateInstanceType: (type: InstanceMeshType) => void;
  onUpdateMagicElement: (element: MagicElementType) => void;
  onUpdateTextures: <K extends keyof FXParams['textures']>(key: K, value: FXParams['textures'][K]) => void;
  texturePreviewUrl: string;
  renderPass: RenderPassMode;
  onRenderPassChange: (pass: RenderPassMode) => void;
  renderResId: RenderResolutionId;
  onRenderResChange: (res: RenderResolutionId) => void;
  isRendering: boolean;
  recordProgress: number | null;
  lastRenderPreview: { url: string; label: string } | null;
  onRenderStill: () => void;
  onRenderFlipbook: () => void;
  onRecordClip: (durationSec: number) => void;
}

interface SliderControlProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit?: string;
  decimals?: number;
  onChange: (value: number) => void;
}

function SliderControl({
  label,
  value,
  min,
  max,
  step,
  unit = '',
  decimals = 2,
  onChange,
}: SliderControlProps) {
  return (
    <label className="flex flex-col gap-2 min-w-0">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="text-zinc-200 font-medium truncate">{label}</span>
        <span className="font-mono tabular-nums text-zinc-400 shrink-0">
          {value.toFixed(decimals)}
          {unit}
        </span>
      </div>
      <input
        type="range"
        className="fx-slider"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
      />
    </label>
  );
}

interface ColorChannelControlProps {
  label: string;
  value: string;
  onChange: (hex: string) => void;
}

function ColorChannelControl({ label, value, onChange }: ColorChannelControlProps) {
  return (
    <label className="flex items-center justify-between gap-3 px-2.5 py-2 rounded-md bg-[#0a0c12] border border-white/8 hover:border-white/18 transition-colors cursor-pointer">
      <span className="text-xs font-medium text-zinc-200 truncate">{label}</span>
      <div className="flex items-center gap-2 shrink-0">
        <span className="font-mono text-[11px] uppercase text-zinc-400">{value}</span>
        <span
          className="relative w-6 h-6 rounded border border-white/25 overflow-hidden shrink-0"
          style={{ backgroundColor: value }}
        >
          <input
            type="color"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            className="absolute inset-0 opacity-0 w-full h-full cursor-pointer"
            aria-label={`Choose ${label}`}
          />
        </span>
      </div>
    </label>
  );
}

const KEY_SWATCHES = ['#fff1dc', '#ffc478', '#cce0f5', '#e6eef8', '#ffdbb3'];
const RIM_SWATCHES = ['#7eb8ff', '#ff9d4d', '#f59e0b', '#ff7a33', '#c2d8f0'];

export function ControlDock({
  meta,
  params,
  activeTab,
  onTabChange,
  isCollapsed,
  onToggleCollapse,
  isPlaying,
  onTogglePlay,
  onResetSim,
  onResetCamera,
  onRestoreDefaults,
  onUpdatePhysics,
  onUpdateEmitter,
  onUpdateColors,
  onApplyColorPalette,
  onUpdateFields,
  onUpdateLighting,
  onApplyLightingPreset,
  onSetBackdropMode,
  onSetTimeOfDay,
  onUpdateInstanceType,
  onUpdateMagicElement,
  onUpdateTextures,
  texturePreviewUrl,
  renderPass,
  onRenderPassChange,
  renderResId,
  onRenderResChange,
  isRendering,
  recordProgress,
  lastRenderPreview,
  onRenderStill,
  onRenderFlipbook,
  onRecordClip,
}: ControlDockProps) {
  const thumbnails = useMemo(() => generateTextureThumbnails(), []);
  const [clipDuration, setClipDuration] = useState<number>(3);
  const palettes = COLOR_PALETTE_PRESETS[meta.id];
  const selectedRes = RENDER_RESOLUTIONS.find((r) => r.id === renderResId) ?? RENDER_RESOLUTIONS[1];

  const tabs: Array<{ id: InspectorTab; label: string; icon: typeof Sliders }> = [
    { id: 'physics', label: 'Physics', icon: Sliders },
    { id: 'fields', label: 'Fields', icon: Wind },
    { id: 'look', label: 'Color', icon: Palette },
    { id: 'lighting', label: 'Light', icon: Sun },
    { id: 'render', label: 'Render', icon: Film },
  ];

  return (
    <aside
      aria-label="FX Parameters"
      className="fixed top-[57px] right-0 bottom-0 z-20 w-[348px] max-w-[92vw] transition-transform duration-200 ease-out pointer-events-none"
      style={{
        transform: isCollapsed ? 'translateX(100%)' : 'translateX(0)',
      }}
    >
      {/* Attached Left-Edge Vertical Collapse / Expand Handle */}
      <button
        type="button"
        onClick={onToggleCollapse}
        className="pointer-events-auto absolute top-6 -left-9 w-9 h-12 flex items-center justify-center bg-[#11141d] hover:bg-[#191e2b] text-zinc-300 hover:text-white border border-r-0 border-white/12 rounded-l-lg transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-amber-500"
        aria-expanded={!isCollapsed}
        title={isCollapsed ? 'Show Parameter Panel (H)' : 'Hide Parameter Panel (H)'}
      >
        {isCollapsed ? (
          <ChevronLeft className="w-4 h-4 text-amber-400" />
        ) : (
          <ChevronRight className="w-4 h-4 text-zinc-400" />
        )}
      </button>

      {/* Main Right Sidebar Surface (Solid dark slate — no backdrop-blur over WebGL) */}
      <div className="pointer-events-auto h-full flex flex-col bg-[#11141d]/96 border-l border-white/10 shadow-[-16px_0_40px_rgba(0,0,0,0.55)]">
        {/* Sidebar Header: Active FX Context + Reset Defaults */}
        <div className="flex items-center justify-between gap-2 px-4 pt-3.5 pb-3 border-b border-white/8 shrink-0">
          <div className="flex items-center gap-2 text-xs text-zinc-400 min-w-0">
            <span className="font-display text-sm font-semibold text-white truncate">
              {meta.label}
            </span>
            <span aria-hidden="true">·</span>
            <span className="truncate">{meta.isVolumetric ? 'Volumetric Pyro' : '3D FX'}</span>
          </div>
          <button
            type="button"
            onClick={onRestoreDefaults}
            className="text-xs font-medium text-zinc-400 hover:text-amber-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-amber-500"
          >
            Defaults
          </button>
        </div>

        {/* 5 Parameter Category Tabs */}
        <div className="px-3.5 py-2.5 border-b border-white/8 shrink-0">
          <div className="grid grid-cols-5 gap-1 bg-[#0a0c12] p-1 rounded-lg border border-white/8">
            {tabs.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => onTabChange(tab.id)}
                  className={`flex flex-col items-center justify-center gap-1 py-1.5 px-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-2 focus-visible:outline-amber-500 ${
                    isActive
                      ? 'bg-amber-500 text-[#0a0c10] font-semibold'
                      : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/5'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Scrollable Parameter Controls Body */}
        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-5">
          {activeTab === 'physics' && (
            <div className="space-y-4">
              {/* Source Emitter Type Selector */}
              <div className="space-y-2.5 pb-3.5 border-b border-white/8">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-zinc-400">Source Emitter</span>
                  <button
                    type="button"
                    onClick={() => onUpdateEmitter('showGizmo', !params.emitter.showGizmo)}
                    className={`inline-flex items-center gap-1 text-[11px] font-medium transition-colors cursor-pointer ${
                      params.emitter.showGizmo ? 'text-amber-400' : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <Box className="w-3 h-3" />
                    <span>{params.emitter.showGizmo ? 'Hide Gizmo' : 'Show Gizmo'}</span>
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  {EMITTER_OPTIONS.map((opt) => {
                    const selected = params.emitter.type === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => onUpdateEmitter('type', opt.id as EmitterType)}
                        className={`flex flex-col items-start gap-0.5 px-2.5 py-1.5 rounded-md border text-left transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-amber-500 ${
                          selected
                            ? 'bg-amber-500/18 border-amber-500/60 text-amber-200'
                            : 'bg-[#0a0c12] border-white/8 text-zinc-300 hover:border-white/20 hover:text-white'
                        }`}
                      >
                        <span className="text-xs font-semibold leading-tight truncate w-full">
                          {opt.label}
                        </span>
                        <span className="text-[10px] text-zinc-400 leading-tight truncate w-full">
                          {opt.subtitle}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <SliderControl
                  label="Emitter Scale"
                  value={params.emitter.scale}
                  min={0.4}
                  max={2.4}
                  step={0.05}
                  unit="×"
                  decimals={2}
                  onChange={(v) => onUpdateEmitter('scale', v)}
                />
              </div>

              {/* 3D Instance Geometry Selector (Instancing Category) */}
              {meta.id === 'instancing' && (
                <div className="space-y-2 pb-3.5 border-b border-white/8">
                  <span className="text-xs font-medium text-zinc-400">Instance Geometry</span>
                  <div className="grid grid-cols-2 gap-1.5">
                    {INSTANCE_MESH_OPTIONS.map((opt) => {
                      const selected = params.instanceType === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => onUpdateInstanceType(opt.id)}
                          className={`flex flex-col items-start gap-0.5 px-2.5 py-2 rounded-md border text-left transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-amber-500 ${
                            selected
                              ? 'bg-amber-500/18 border-amber-500/60 text-amber-200'
                              : 'bg-[#0a0c12] border-white/8 text-zinc-300 hover:border-white/20 hover:text-white'
                          }`}
                        >
                          <span className="text-xs font-semibold leading-tight truncate w-full">
                            {opt.label}
                          </span>
                          <span className="text-[10px] text-zinc-400 leading-tight truncate w-full">
                            {opt.subtitle}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Magic FX Type Selector (Magic Category) */}
              {meta.id === 'magic' && (
                <div className="space-y-2 pb-3.5 border-b border-white/8">
                  <span className="text-xs font-medium text-zinc-400">Magic FX Type</span>
                  <div className="grid grid-cols-2 gap-1.5">
                    {MAGIC_ELEMENT_OPTIONS.map((opt) => {
                      const selected = params.magicElement === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => onUpdateMagicElement(opt.id)}
                          className={`flex flex-col items-start gap-1 px-2.5 py-2 rounded-md border text-left transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-amber-500 ${
                            selected
                              ? 'bg-amber-500/18 border-amber-500/60 text-amber-200'
                              : 'bg-[#0a0c12] border-white/8 text-zinc-300 hover:border-white/20 hover:text-white'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1.5 w-full">
                            <span className="text-xs font-semibold leading-tight truncate">
                              {opt.label}
                            </span>
                            <span className="flex items-center -space-x-1 shrink-0">
                              <span
                                className="w-2.5 h-2.5 rounded-full border border-black/60"
                                style={{ backgroundColor: opt.coreColor }}
                              />
                              <span
                                className="w-2.5 h-2.5 rounded-full border border-black/60"
                                style={{ backgroundColor: opt.midColor }}
                              />
                              <span
                                className="w-2.5 h-2.5 rounded-full border border-black/60"
                                style={{ backgroundColor: opt.outerColor }}
                              />
                            </span>
                          </div>
                          <span className="text-[10px] text-zinc-400 leading-tight truncate w-full">
                            {opt.subtitle}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <SliderControl
                label="Gravity"
                value={params.physics.gravity}
                min={-16}
                max={4}
                step={0.2}
                unit=" m/s²"
                decimals={1}
                onChange={(v) => onUpdatePhysics('gravity', v)}
              />
              <SliderControl
                label="Time Scale"
                value={params.physics.timeScale}
                min={0.05}
                max={2.5}
                step={0.05}
                unit="×"
                decimals={2}
                onChange={(v) => onUpdatePhysics('timeScale', v)}
              />
              <SliderControl
                label="Air Drag"
                value={params.physics.drag}
                min={0}
                max={2.0}
                step={0.05}
                decimals={2}
                onChange={(v) => onUpdatePhysics('drag', v)}
              />
              <SliderControl
                label={meta.buoyancyLabel}
                value={params.physics.buoyancy}
                min={meta.id === 'sparks' ? 0.05 : -1.5}
                max={meta.id === 'sparks' ? 0.92 : 6.0}
                step={0.05}
                decimals={2}
                onChange={(v) => onUpdatePhysics('buoyancy', v)}
              />
              <SliderControl
                label={meta.densityLabel}
                value={params.physics.density}
                min={0.25}
                max={2.0}
                step={0.05}
                unit="×"
                decimals={2}
                onChange={(v) => onUpdatePhysics('density', v)}
              />
              <SliderControl
                label={meta.sizeLabel}
                value={params.physics.particleSize}
                min={0.35}
                max={2.2}
                step={0.05}
                unit="×"
                decimals={2}
                onChange={(v) => onUpdatePhysics('particleSize', v)}
              />
            </div>
          )}

          {activeTab === 'fields' && (
            <div className="space-y-4">
              <SliderControl
                label="Wind Strength"
                value={params.fields.windStrength}
                min={0}
                max={14}
                step={0.2}
                unit=" m/s"
                decimals={1}
                onChange={(v) => onUpdateFields('windStrength', v)}
              />
              <SliderControl
                label="Wind Azimuth"
                value={params.fields.windAngle}
                min={0}
                max={360}
                step={5}
                unit="°"
                decimals={0}
                onChange={(v) => onUpdateFields('windAngle', v)}
              />
              <SliderControl
                label="Curl Turbulence"
                value={params.fields.turbulence}
                min={0}
                max={10}
                step={0.2}
                decimals={1}
                onChange={(v) => onUpdateFields('turbulence', v)}
              />
              <SliderControl
                label="Noise Frequency"
                value={params.fields.turbFrequency}
                min={0.2}
                max={3.0}
                step={0.05}
                decimals={2}
                onChange={(v) => onUpdateFields('turbFrequency', v)}
              />
              <SliderControl
                label="Vortex Swirl"
                value={params.fields.vortex}
                min={-10}
                max={10}
                step={0.2}
                decimals={1}
                onChange={(v) => onUpdateFields('vortex', v)}
              />
              <SliderControl
                label="Radial Attract / Repel"
                value={params.fields.radialForce}
                min={-12}
                max={12}
                step={0.2}
                decimals={1}
                onChange={(v) => onUpdateFields('radialForce', v)}
              />

              <div className="pt-2 border-t border-white/8">
                <button
                  type="button"
                  onClick={() => onUpdateFields('showVectors', !params.fields.showVectors)}
                  className={`w-full flex items-center justify-center gap-2 py-2 px-3 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                    params.fields.showVectors
                      ? 'bg-amber-500/18 border-amber-500/50 text-amber-300'
                      : 'bg-white/5 border-white/10 text-zinc-300 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  <Compass className="w-3.5 h-3.5" />
                  <span>{params.fields.showVectors ? 'Hide 3D Field Vectors' : 'Show 3D Field Vectors'}</span>
                </button>
              </div>
            </div>
          )}

          {activeTab === 'look' && (
            <div className="space-y-4">
              {/* Element Color Palette Presets */}
              <div className="space-y-2">
                <span className="text-xs font-medium text-zinc-400">Color Palettes</span>
                <div className="grid grid-cols-2 gap-1.5">
                  {palettes.map((pal) => {
                    const isMatch =
                      params.colors.coreColor.toLowerCase() === pal.coreColor.toLowerCase() &&
                      params.colors.midColor.toLowerCase() === pal.midColor.toLowerCase();
                    return (
                      <button
                        key={pal.id}
                        type="button"
                        onClick={() => onApplyColorPalette(pal)}
                        className={`flex items-center justify-between gap-2 px-2.5 py-2 text-xs rounded-md border transition-colors cursor-pointer ${
                          isMatch
                            ? 'bg-amber-500/18 border-amber-500/60 text-amber-200 font-medium'
                            : 'bg-[#0a0c12] border-white/8 text-zinc-300 hover:border-white/20 hover:text-white'
                        }`}
                      >
                        <span className="truncate">{pal.label}</span>
                        <span className="flex items-center -space-x-1 shrink-0">
                          <span
                            className="w-3 h-3 rounded-full border border-black/60"
                            style={{ backgroundColor: pal.coreColor }}
                          />
                          <span
                            className="w-3 h-3 rounded-full border border-black/60"
                            style={{ backgroundColor: pal.midColor }}
                          />
                          <span
                            className="w-3 h-3 rounded-full border border-black/60"
                            style={{ backgroundColor: pal.outerColor }}
                          />
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Per-Channel Element Color Pickers */}
              <div className="space-y-2 pb-3 border-b border-white/8">
                <span className="text-xs font-medium text-zinc-400">Element Channels</span>
                <div className="space-y-1.5">
                  <ColorChannelControl
                    label={meta.coreColorLabel}
                    value={params.colors.coreColor}
                    onChange={(hex) => onUpdateColors('coreColor', hex)}
                  />
                  <ColorChannelControl
                    label={meta.midColorLabel}
                    value={params.colors.midColor}
                    onChange={(hex) => onUpdateColors('midColor', hex)}
                  />
                  <ColorChannelControl
                    label={meta.outerColorLabel}
                    value={params.colors.outerColor}
                    onChange={(hex) => onUpdateColors('outerColor', hex)}
                  />
                </div>
                <div className="pt-2">
                  <SliderControl
                    label="Color Gain / Emission"
                    value={params.colors.intensity}
                    min={0.4}
                    max={2.4}
                    step={0.05}
                    unit="×"
                    decimals={2}
                    onChange={(v) => onUpdateColors('intensity', v)}
                  />
                </div>
              </div>

              {/* Volumetric Detail & Particle Texture Controls */}
              <div className="space-y-3.5">
                <span className="text-xs font-medium text-zinc-400">
                  {meta.isVolumetric ? 'Volumetric Pyro Detail' : 'Particle Sprite Texture'}
                </span>

                <SliderControl
                  label="Noise Detail"
                  value={params.textures.detail}
                  min={0.0}
                  max={1.0}
                  step={0.02}
                  decimals={2}
                  onChange={(v) => onUpdateTextures('detail', v)}
                />
                <SliderControl
                  label="Edge Softness"
                  value={params.textures.softness}
                  min={0.1}
                  max={1.0}
                  step={0.02}
                  decimals={2}
                  onChange={(v) => onUpdateTextures('softness', v)}
                />
                <SliderControl
                  label="Core Contrast"
                  value={params.textures.contrast}
                  min={0.4}
                  max={2.0}
                  step={0.05}
                  decimals={2}
                  onChange={(v) => onUpdateTextures('contrast', v)}
                />

                {!meta.isVolumetric && (
                  <>
                    <div className="flex items-center gap-3 p-2.5 rounded-lg bg-[#0a0c12] border border-white/8">
                      <div className="w-12 h-12 rounded bg-black border border-white/12 p-1 flex items-center justify-center shrink-0">
                        {texturePreviewUrl ? (
                          <img
                            src={texturePreviewUrl}
                            alt="Procedural sprite mask"
                            className="w-full h-full object-contain"
                          />
                        ) : (
                          <Flame className="w-4 h-4 text-zinc-500" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-white truncate">
                          {TEXTURE_PRESETS.find((t) => t.id === params.textures.preset)?.label}
                        </div>
                        <div className="text-[11px] text-zinc-400">128px procedural mask</div>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-1.5">
                      {TEXTURE_PRESETS.map((tp) => {
                        const isSelected = params.textures.preset === tp.id;
                        return (
                          <button
                            key={tp.id}
                            type="button"
                            onClick={() => onUpdateTextures('preset', tp.id as TexturePresetId)}
                            className={`flex items-center gap-2 px-2 py-1.5 text-xs rounded-md border transition-colors truncate cursor-pointer ${
                              isSelected
                                ? 'bg-amber-500/18 border-amber-500/60 text-amber-200 font-medium'
                                : 'bg-[#0a0c12] border-white/8 text-zinc-300 hover:border-white/20 hover:text-white'
                            }`}
                          >
                            <img
                              src={thumbnails[tp.id]}
                              alt={tp.label}
                              className="w-4 h-4 rounded-sm bg-black object-contain shrink-0"
                            />
                            <span className="truncate">{tp.label}</span>
                          </button>
                        );
                      })}
                    </div>

                    <div className="space-y-1.5">
                      <span className="text-xs font-medium text-zinc-400">Blend Mode</span>
                      <div className="grid grid-cols-2 gap-1 p-1 bg-[#0a0c12] border border-white/10 rounded-lg">
                        {(['normal', 'additive'] as BlendingMode[]).map((mode) => (
                          <button
                            key={mode}
                            type="button"
                            onClick={() => onUpdateTextures('blending', mode)}
                            className={`py-1.5 text-xs font-medium rounded-md transition-colors capitalize cursor-pointer whitespace-nowrap ${
                              params.textures.blending === mode
                                ? 'bg-amber-500 text-[#0a0c10] font-semibold'
                                : 'text-zinc-400 hover:text-zinc-100'
                            }`}
                          >
                            {mode}
                          </button>
                        ))}
                      </div>
                    </div>
                  </>
                )}
              </div>
            </div>
          )}

          {activeTab === 'lighting' && (
            <div className="space-y-4">
              {/* Background Environment Mode: Dark Studio vs Physical Sky */}
              <div className="space-y-1.5">
                <span className="text-xs font-medium text-zinc-400">Backdrop</span>
                <div className="grid grid-cols-2 gap-1 p-1 bg-[#0a0c12] border border-white/10 rounded-lg">
                  <button
                    type="button"
                    onClick={() => onSetBackdropMode('studio')}
                    className={`flex items-center justify-center gap-1.5 py-1.5 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      params.lighting.backdropMode === 'studio'
                        ? 'bg-amber-500 text-[#0a0c10] font-semibold'
                        : 'text-zinc-400 hover:text-zinc-100'
                    }`}
                  >
                    <Moon className="w-3.5 h-3.5 shrink-0" />
                    <span>Dark Studio</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onSetBackdropMode('sky')}
                    className={`flex items-center justify-center gap-1.5 py-1.5 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      params.lighting.backdropMode === 'sky'
                        ? 'bg-amber-500 text-[#0a0c10] font-semibold'
                        : 'text-zinc-400 hover:text-zinc-100'
                    }`}
                  >
                    <CloudSun className="w-3.5 h-3.5 shrink-0" />
                    <span>Physical Sky</span>
                  </button>
                </div>
              </div>

              {params.lighting.backdropMode === 'sky' ? (
                <div className="space-y-3 p-3 rounded-lg bg-[#0a0c12] border border-white/8">
                  <label className="flex flex-col gap-2 min-w-0">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="text-zinc-200 font-medium">Time of Day</span>
                      <span className="font-mono tabular-nums text-amber-300 shrink-0">
                        {formatTimeOfDay(params.lighting.timeOfDay)}
                      </span>
                    </div>
                    <input
                      type="range"
                      className="fx-slider"
                      min={0}
                      max={24}
                      step={0.1}
                      value={params.lighting.timeOfDay}
                      onChange={(e) => onSetTimeOfDay(parseFloat(e.target.value))}
                    />
                  </label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {TOD_PRESETS.map((tod) => {
                      const isNear = Math.abs(params.lighting.timeOfDay - tod.hour) < 0.35;
                      return (
                        <button
                          key={tod.id}
                          type="button"
                          onClick={() => onSetTimeOfDay(tod.hour)}
                          className={`px-2 py-1.5 text-[11px] font-medium rounded-md transition-colors truncate cursor-pointer focus-visible:outline-2 focus-visible:outline-amber-500 ${
                            isNear
                              ? 'bg-zinc-100 text-[#0a0c10] font-semibold'
                              : 'bg-white/6 text-zinc-300 hover:bg-white/12 hover:text-white'
                          }`}
                        >
                          {tod.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  <span className="text-xs font-medium text-zinc-400">Studio Presets</span>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(Object.keys(LIGHTING_PRESETS) as LightingPresetId[]).map((pid) => {
                      const preset = LIGHTING_PRESETS[pid];
                      const active = params.lighting.preset === pid;
                      return (
                        <button
                          key={pid}
                          type="button"
                          onClick={() => onApplyLightingPreset(pid)}
                          className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors text-left truncate cursor-pointer focus-visible:outline-2 focus-visible:outline-amber-500 ${
                            active
                              ? 'bg-zinc-100 text-[#0a0c10] font-semibold'
                              : 'bg-white/6 text-zinc-300 hover:bg-white/12 hover:text-white'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Key & Rim Color Swatches */}
              <div className="flex items-center justify-between gap-3 py-2 border-y border-white/8 text-xs text-zinc-400">
                <div className="space-y-1.5">
                  <span>Key Color</span>
                  <div className="flex items-center gap-1.5">
                    {KEY_SWATCHES.map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        onClick={() => onUpdateLighting('keyColor', hex)}
                        className={`w-4 h-4 rounded-full border cursor-pointer transition-transform hover:scale-110 ${
                          params.lighting.keyColor.toLowerCase() === hex
                            ? 'border-amber-400 scale-110'
                            : 'border-white/25'
                        }`}
                        style={{ backgroundColor: hex }}
                        aria-label={`Set key light color ${hex}`}
                      />
                    ))}
                  </div>
                </div>
                <div className="space-y-1.5">
                  <span>Rim Color</span>
                  <div className="flex items-center gap-1.5">
                    {RIM_SWATCHES.map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        onClick={() => onUpdateLighting('rimColor', hex)}
                        className={`w-4 h-4 rounded-full border cursor-pointer transition-transform hover:scale-110 ${
                          params.lighting.rimColor.toLowerCase() === hex
                            ? 'border-amber-400 scale-110'
                            : 'border-white/25'
                        }`}
                        style={{ backgroundColor: hex }}
                        aria-label={`Set rim light color ${hex}`}
                      />
                    ))}
                  </div>
                </div>
              </div>

              <SliderControl
                label="Key Intensity"
                value={params.lighting.keyIntensity}
                min={0.2}
                max={4.5}
                step={0.1}
                decimals={1}
                onChange={(v) => onUpdateLighting('keyIntensity', v)}
              />
              <SliderControl
                label="Key Azimuth"
                value={params.lighting.keyAzimuth}
                min={0}
                max={360}
                step={5}
                unit="°"
                decimals={0}
                onChange={(v) => onUpdateLighting('keyAzimuth', v)}
              />
              <SliderControl
                label="Key Elevation"
                value={params.lighting.keyElevation}
                min={5}
                max={85}
                step={1}
                unit="°"
                decimals={0}
                onChange={(v) => onUpdateLighting('keyElevation', v)}
              />
              <SliderControl
                label="Exposure"
                value={params.lighting.exposure}
                min={0.5}
                max={2.0}
                step={0.04}
                decimals={2}
                onChange={(v) => onUpdateLighting('exposure', v)}
              />
              <SliderControl
                label="Stage Haze"
                value={params.lighting.haze}
                min={0}
                max={1.0}
                step={0.02}
                decimals={2}
                onChange={(v) => onUpdateLighting('haze', v)}
              />
            </div>
          )}

          {activeTab === 'render' && (
            <div className="space-y-4">
              {/* Isolated Element Pass Selector (updates live viewport & exports) */}
              <div className="space-y-2">
                <span className="text-xs font-medium text-zinc-400">Render Pass (Live Preview)</span>
                <div className="grid grid-cols-2 gap-1.5">
                  {RENDER_PASS_OPTIONS.map((opt) => {
                    const selected = renderPass === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => onRenderPassChange(opt.id)}
                        className={`flex flex-col items-start gap-0.5 px-2.5 py-2 rounded-md border text-left transition-colors cursor-pointer ${
                          selected
                            ? 'bg-amber-500/18 border-amber-500/60 text-amber-200'
                            : 'bg-[#0a0c12] border-white/8 text-zinc-300 hover:border-white/20 hover:text-white'
                        }`}
                      >
                        <span className="text-xs font-semibold leading-tight">{opt.label}</span>
                        <span className="text-[10px] text-zinc-400 leading-tight">{opt.subtitle}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Production Resolution Presets */}
              <div className="space-y-2 pb-3 border-b border-white/8">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-zinc-400">Output Resolution</span>
                  <span className="font-mono text-amber-300 tabular-nums">{selectedRes.tag}</span>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {RENDER_RESOLUTIONS.map((res) => {
                    const selected = renderResId === res.id;
                    return (
                      <button
                        key={res.id}
                        type="button"
                        onClick={() => onRenderResChange(res.id)}
                        className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md border text-xs transition-colors cursor-pointer ${
                          selected
                            ? 'bg-zinc-100 border-zinc-100 text-[#0a0c10] font-semibold'
                            : 'bg-[#0a0c12] border-white/8 text-zinc-300 hover:border-white/20 hover:text-white'
                        }`}
                      >
                        <span className="truncate">{res.label}</span>
                        <span
                          className={`font-mono text-[10px] shrink-0 ${
                            selected ? 'text-zinc-700' : 'text-zinc-500'
                          }`}
                        >
                          {res.tag}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Render Actions */}
              <div className="space-y-2.5">
                <button
                  type="button"
                  disabled={isRendering}
                  onClick={onRenderStill}
                  className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-3 text-xs font-semibold text-[#0a0c10] bg-amber-500 hover:bg-amber-400 disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Render {meta.label} PNG ({selectedRes.label})</span>
                </button>

                <button
                  type="button"
                  disabled={isRendering}
                  onClick={onRenderFlipbook}
                  className="w-full inline-flex items-center justify-center gap-2 py-2 px-3 text-xs font-medium text-zinc-100 bg-white/8 hover:bg-white/14 disabled:opacity-50 border border-white/10 rounded-lg transition-colors cursor-pointer"
                >
                  <Grid2x2 className="w-3.5 h-3.5 text-amber-400" />
                  <span>Export 4×4 Flipbook Sheet (PNG)</span>
                </button>

                {/* Video Sequence Clip Capture */}
                <div className="p-2.5 rounded-lg bg-[#0a0c12] border border-white/8 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-zinc-300 font-medium">Video Clip Length</span>
                    <div className="flex items-center gap-1">
                      {[3, 5].map((sec) => (
                        <button
                          key={sec}
                          type="button"
                          onClick={() => setClipDuration(sec)}
                          className={`px-2 py-0.5 text-[11px] font-mono rounded transition-colors cursor-pointer ${
                            clipDuration === sec
                              ? 'bg-amber-500 text-[#0a0c10] font-semibold'
                              : 'bg-white/6 text-zinc-400 hover:text-white'
                          }`}
                        >
                          {sec}s
                        </button>
                      ))}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={isRendering}
                    onClick={() => onRecordClip(clipDuration)}
                    className="w-full inline-flex items-center justify-center gap-2 py-2 px-3 text-xs font-medium text-zinc-200 bg-white/6 hover:bg-white/12 disabled:opacity-50 rounded-md transition-colors cursor-pointer"
                  >
                    <Video className="w-3.5 h-3.5 text-amber-400" />
                    <span>
                      {recordProgress !== null
                        ? `Rendering Clip ${Math.round(recordProgress * 100)}%`
                        : `Render ${clipDuration}s WebM Clip`}
                    </span>
                  </button>
                  {recordProgress !== null && (
                    <div className="w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
                      <div
                        className="h-full bg-amber-500 transition-all duration-100"
                        style={{ width: `${Math.round(recordProgress * 100)}%` }}
                      />
                    </div>
                  )}
                </div>
              </div>

              {/* Latest Rendered Plate Preview */}
              {lastRenderPreview && (
                <div className="space-y-1.5 pt-2 border-t border-white/8">
                  <div className="flex items-center justify-between text-[11px] text-zinc-400">
                    <span>Last Output</span>
                    <span className="font-mono truncate">{lastRenderPreview.label}</span>
                  </div>
                  <div
                    className="rounded-lg overflow-hidden border border-white/12 aspect-video flex items-center justify-center"
                    style={{
                      backgroundColor: '#12151d',
                      backgroundImage:
                        'linear-gradient(45deg, #1b202c 25%, transparent 25%), linear-gradient(-45deg, #1b202c 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #1b202c 75%), linear-gradient(-45deg, transparent 75%, #1b202c 75%)',
                      backgroundSize: '16px 16px',
                      backgroundPosition: '0 0, 0 8px, 8px -8px, -8px 0px',
                    }}
                  >
                    <img
                      src={lastRenderPreview.url}
                      alt="Rendered FX output preview"
                      className="w-full h-full object-contain"
                    />
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Sidebar Footer: Playback & Stage Actions */}
        <div className="grid grid-cols-3 gap-1.5 p-3 border-t border-white/8 bg-[#0c0f16] shrink-0">
          <button
            type="button"
            onClick={onTogglePlay}
            className="inline-flex items-center justify-center gap-1.5 py-2 px-2 text-xs font-medium text-zinc-200 hover:text-white bg-white/6 hover:bg-white/12 rounded-md transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-2 focus-visible:outline-amber-500"
            title="Play / Pause Simulation (P)"
          >
            {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 text-amber-400" />}
            <span>{isPlaying ? 'Pause' : 'Play'}</span>
          </button>

          <button
            type="button"
            onClick={onResetSim}
            className="inline-flex items-center justify-center gap-1.5 py-2 px-2 text-xs font-medium text-zinc-300 hover:text-white bg-white/6 hover:bg-white/12 rounded-md transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-2 focus-visible:outline-amber-500"
            title="Reset Simulation (R)"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset</span>
          </button>

          <button
            type="button"
            onClick={onResetCamera}
            className="inline-flex items-center justify-center gap-1.5 py-2 px-2 text-xs font-medium text-zinc-300 hover:text-white bg-white/6 hover:bg-white/12 rounded-md transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-2 focus-visible:outline-amber-500"
            title="Recenter Camera"
          >
            <Camera className="w-3.5 h-3.5" />
            <span>Camera</span>
          </button>
        </div>
      </div>
    </aside>
  );
}
