import { readableForeground } from './appearance-utils.ts'
import type { GenerationTrim } from '../writing/generation-trim.ts'

export type UiTypography = {
  fontFamily: string
  fontSize: number
  lineHeight: number
  fontWeight: number
}

export type ThemePalette = {
  background: string
  elevated: string
  editor: string
  text: string
  muted: string
  border: string
  accent: string
  accentActive: string
  selection: string
  error: string
}

export type BuiltInThemeId = 'very-dark' | 'blue-dark' | 'green-dark' | 'very-white' | 'blue-light' | 'green-light' | 'near-black' | 'slate-dark' | 'warm-paper'

export type CustomUiTheme = {
  id: string
  name: string
  palette: ThemePalette
}

export const focusDelays = [1, 2, 3, 5] as const
export type FocusModeSettings = {
  mode: 'off' | 'manual' | 'automatic'
  delaySeconds: typeof focusDelays[number]
  keepWordCount: boolean
  keepSaveIndicator: boolean
  keepGenerate: boolean
}

/** Older UI profiles have no focus settings. Only carry known options across the profile boundary. */
export function readFocusMode(value: Partial<FocusModeSettings> = {}): FocusModeSettings | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return
  const { mode = 'automatic', delaySeconds = 2, keepWordCount = false, keepSaveIndicator = false, keepGenerate = false } = value
  if (mode !== 'off' && mode !== 'manual' && mode !== 'automatic') return
  if (!focusDelays.includes(delaySeconds)) return
  if ([keepWordCount, keepSaveIndicator, keepGenerate].some(flag => typeof flag !== 'boolean')) return
  return { mode, delaySeconds, keepWordCount, keepSaveIndicator, keepGenerate }
}

export type TypewriterSettings = {
  mode: 'off' | 'focus' | 'always'
  position: 'upper' | 'center' | 'lower'
}

export function readTypewriter(value: Partial<TypewriterSettings> = {}): TypewriterSettings | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return
  const { mode = 'off', position = 'center' } = value
  if (mode !== 'off' && mode !== 'focus' && mode !== 'always') return
  if (position !== 'upper' && position !== 'center' && position !== 'lower') return
  return { mode, position }
}

export type SceneGenerationSettings = {
  startOnNewLine: boolean
  trim: GenerationTrim
}

export function readSceneGeneration(value: Partial<SceneGenerationSettings> = {}): SceneGenerationSettings | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return
  const { startOnNewLine = true, trim = 'off' } = value
  if (typeof startOnNewLine !== 'boolean' || (trim !== 'off' && trim !== 'sentence' && trim !== 'paragraph')) return
  return { startOnNewLine, trim }
}

export type UiSettings = {
  typewriter: TypewriterSettings
  focusMode: FocusModeSettings
  sceneGeneration: SceneGenerationSettings
  showSessionWordCount?: boolean
  includeAIWords?: boolean
  highlightDialogue?: boolean
  sceneBeats?: boolean
  saveArcAsBeat?: boolean
  editor: UiTypography
  inputs: UiTypography
  /** Omitted until customized so the player can size its text to the viewport. */
  visualNovel?: UiTypography
  activeThemeId: string
  customThemes: CustomUiTheme[]
}

export type FontOption = {
  family: string
  label: string
  stack: string
  kind: 'serif' | 'sans' | 'mono' | 'system'
  bundled: boolean
}

export type BuiltInTheme = {
  id: BuiltInThemeId
  name: string
  tone: 'dark' | 'light'
  palette: ThemePalette
}

export const UI_SETTINGS_STORAGE_KEY = 'arc.ui.settings.v1'
export const UI_SETTINGS_EVENT = 'arc-ui-settings-changed'

export const fontOptions: FontOption[] = [
  { family: 'Literata', label: 'Literata', stack: '"Literata Variable", Georgia, serif', kind: 'serif', bundled: true },
  { family: 'Newsreader', label: 'Newsreader', stack: '"Newsreader Variable", Georgia, serif', kind: 'serif', bundled: true },
  { family: 'Lora', label: 'Lora', stack: '"Lora Variable", Georgia, serif', kind: 'serif', bundled: true },
  { family: 'Source Serif 4', label: 'Source Serif 4', stack: '"Source Serif 4 Variable", Georgia, serif', kind: 'serif', bundled: true },
  { family: 'Crimson Pro', label: 'Crimson Pro', stack: '"Crimson Pro Variable", Georgia, serif', kind: 'serif', bundled: true },
  { family: 'EB Garamond', label: 'EB Garamond', stack: '"EB Garamond Variable", Garamond, Georgia, serif', kind: 'serif', bundled: true },
  { family: 'Noto Serif', label: 'Noto Serif', stack: '"Noto Serif Variable", Georgia, serif', kind: 'serif', bundled: true },
  { family: 'Iowan Old Style', label: 'Iowan Old Style', stack: '"Iowan Old Style", Baskerville, Georgia, serif', kind: 'system', bundled: false },
  { family: 'Baskerville', label: 'Baskerville', stack: 'Baskerville, Georgia, serif', kind: 'system', bundled: false },
  { family: 'Georgia', label: 'Georgia', stack: 'Georgia, serif', kind: 'system', bundled: false },
  { family: 'Times New Roman', label: 'Times New Roman', stack: '"Times New Roman", serif', kind: 'system', bundled: false },
  { family: 'Inter', label: 'Inter', stack: '"Inter Variable", ui-sans-serif, system-ui, sans-serif', kind: 'sans', bundled: true },
  { family: 'Roboto', label: 'Roboto', stack: '"Roboto Variable", ui-sans-serif, system-ui, sans-serif', kind: 'sans', bundled: true },
  { family: 'Open Sans', label: 'Open Sans', stack: '"Open Sans Variable", ui-sans-serif, system-ui, sans-serif', kind: 'sans', bundled: true },
  { family: 'DM Sans', label: 'DM Sans', stack: '"DM Sans Variable", ui-sans-serif, system-ui, sans-serif', kind: 'sans', bundled: true },
  { family: 'Manrope', label: 'Manrope', stack: '"Manrope Variable", ui-sans-serif, system-ui, sans-serif', kind: 'sans', bundled: true },
  { family: 'System UI', label: 'System UI', stack: 'ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif', kind: 'system', bundled: false },
  { family: 'Arial', label: 'Arial', stack: 'Arial, Helvetica, sans-serif', kind: 'system', bundled: false },
  { family: 'Helvetica', label: 'Helvetica', stack: 'Helvetica, Arial, sans-serif', kind: 'system', bundled: false },
  { family: 'JetBrains Mono', label: 'JetBrains Mono', stack: '"JetBrains Mono Variable", ui-monospace, monospace', kind: 'mono', bundled: true },
  { family: 'Roboto Mono', label: 'Roboto Mono', stack: '"Roboto Mono Variable", ui-monospace, monospace', kind: 'mono', bundled: true },
  { family: 'Source Code Pro', label: 'Source Code Pro', stack: '"Source Code Pro Variable", ui-monospace, monospace', kind: 'mono', bundled: true },
  { family: 'Courier New', label: 'Courier New', stack: '"Courier New", monospace', kind: 'system', bundled: false },
]

export const builtInThemes: BuiltInTheme[] = [
  {
    id: 'very-dark',
    name: 'Gold Dark',
    tone: 'dark',
    palette: {
      background: '#090a09', elevated: '#151613', editor: '#10110f', text: '#e9e4d9', muted: '#9e9a91', border: '#30312d',
      accent: '#c6a86b', accentActive: '#e0c88f', selection: '#4a4028', error: '#e18e87',
    },
  },
  {
    id: 'blue-dark',
    name: 'Blue Dark',
    tone: 'dark',
    palette: {
      background: '#091019', elevated: '#121c28', editor: '#0d1621', text: '#e7edf4', muted: '#94a5b7', border: '#26384a',
      accent: '#70a9dc', accentActive: '#a2c9eb', selection: '#244d72', error: '#e08d91',
    },
  },
  {
    id: 'green-dark',
    name: 'Green Dark',
    tone: 'dark',
    palette: {
      background: '#09110d', elevated: '#131e18', editor: '#0e1712', text: '#e7eee9', muted: '#96aa9c', border: '#284033',
      accent: '#82b894', accentActive: '#add2b9', selection: '#285239', error: '#e08d86',
    },
  },
  {
    id: 'very-white',
    name: 'Very White',
    tone: 'light',
    palette: {
      background: '#f7f7f5', elevated: '#ffffff', editor: '#ffffff', text: '#1d1e1b', muted: '#6e716b', border: '#d8dad4',
      accent: '#8a6a2f', accentActive: '#684c18', selection: '#eadfc8', error: '#b84f4f',
    },
  },
  {
    id: 'blue-light',
    name: 'Blue Light',
    tone: 'light',
    palette: {
      background: '#f3f7fb', elevated: '#ffffff', editor: '#fafdff', text: '#172432', muted: '#65778a', border: '#cad8e5',
      accent: '#3978b1', accentActive: '#255f93', selection: '#d6e8f7', error: '#b94f59',
    },
  },
  {
    id: 'green-light',
    name: 'Green Light',
    tone: 'light',
    palette: {
      background: '#f3f8f4', elevated: '#ffffff', editor: '#fbfefb', text: '#18271e', muted: '#65776b', border: '#cadbce',
      accent: '#3f8057', accentActive: '#28633d', selection: '#d9ecdd', error: '#b7504d',
    },
  },
  {
    id: 'near-black', name: 'Near Black', tone: 'dark',
    palette: { background: '#000000', elevated: '#101010', editor: '#050505', text: '#eeeeee', muted: '#aaaaaa', border: '#343434', accent: '#b8bdc7', accentActive: '#e1e5ec', selection: '#353942', error: '#ff9999' },
  },
  {
    id: 'slate-dark', name: 'Slate Dark', tone: 'dark',
    palette: { background: '#111722', elevated: '#1c2635', editor: '#151e2c', text: '#ecf0f8', muted: '#a8b5c9', border: '#3c4d64', accent: '#94b9ed', accentActive: '#c7dcfa', selection: '#344d6e', error: '#ffaaa5' },
  },
  {
    id: 'warm-paper', name: 'Warm Paper', tone: 'light',
    palette: { background: '#f2eadc', elevated: '#fff8ec', editor: '#fcf4e7', text: '#302920', muted: '#73624e', border: '#cbbb9f', accent: '#79502b', accentActive: '#573519', selection: '#e5d4b7', error: '#a43f39' },
  },
]

export const initialNovelTypography: UiTypography = {
  fontFamily: 'Iowan Old Style', fontSize: 21, lineHeight: 1.4, fontWeight: 400,
}

export const defaultUiSettings: UiSettings = {
  typewriter: readTypewriter()!,
  focusMode: readFocusMode()!,
  sceneGeneration: readSceneGeneration()!,
  showSessionWordCount: true,
  includeAIWords: false,
  highlightDialogue: false,
  sceneBeats: true,
  saveArcAsBeat: true,
  editor: { fontFamily: 'Literata', fontSize: 19, lineHeight: 1.78, fontWeight: 400 },
  inputs: { fontFamily: 'Inter', fontSize: 15, lineHeight: 1.55, fontWeight: 400 },
  activeThemeId: 'very-dark',
  customThemes: [],
}

function clamp(value: unknown, fallback: number, min: number, max: number) {
  const numeric = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(numeric) ? Math.min(max, Math.max(min, numeric)) : fallback
}

function validColor(value: unknown, fallback: string) {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : fallback
}

function sanitizeTypography(value: Partial<UiTypography> | undefined, fallback: UiTypography): UiTypography {
  const family = typeof value?.fontFamily === 'string' && fontOptions.some((font) => font.family === value.fontFamily)
    ? value.fontFamily
    : fallback.fontFamily
  return {
    fontFamily: family,
    fontSize: clamp(value?.fontSize, fallback.fontSize, 10, 48),
    lineHeight: clamp(value?.lineHeight, fallback.lineHeight, 1, 2.6),
    fontWeight: clamp(value?.fontWeight, fallback.fontWeight, 100, 900),
  }
}

function sanitizePalette(value: Partial<ThemePalette> | undefined, fallback: ThemePalette): ThemePalette {
  return {
    background: validColor(value?.background, fallback.background),
    elevated: validColor(value?.elevated, fallback.elevated),
    editor: validColor(value?.editor, fallback.editor),
    text: validColor(value?.text, fallback.text),
    muted: validColor(value?.muted, fallback.muted),
    border: validColor(value?.border, fallback.border),
    accent: validColor(value?.accent, fallback.accent),
    accentActive: validColor(value?.accentActive, fallback.accentActive),
    selection: validColor(value?.selection, fallback.selection),
    error: validColor(value?.error, fallback.error),
  }
}

export function resolveTheme(settings: UiSettings) {
  const builtIn = builtInThemes.find((theme) => theme.id === settings.activeThemeId)
  if (builtIn) return { id: builtIn.id, name: builtIn.name, palette: builtIn.palette, custom: false, tone: builtIn.tone as 'dark' | 'light' }
  const custom = settings.customThemes.find((theme) => theme.id === settings.activeThemeId)
  if (custom) return { id: custom.id, name: custom.name, palette: custom.palette, custom: true, tone: getPaletteTone(custom.palette) }
  const fallback = builtInThemes[0]
  return { id: fallback.id, name: fallback.name, palette: fallback.palette, custom: false, tone: fallback.tone as 'dark' | 'light' }
}

function getPaletteTone(palette: ThemePalette): 'dark' | 'light' {
  const hex = palette.background.replace('#', '')
  const [r, g, b] = [0, 2, 4].map((index) => parseInt(hex.slice(index, index + 2), 16) / 255)
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b
  return luminance > 0.55 ? 'light' : 'dark'
}

export function fontStack(family: string) {
  return fontOptions.find((font) => font.family === family)?.stack ?? fontOptions[0].stack
}

export function loadUiSettings(): UiSettings {
  if (typeof window === 'undefined') return defaultUiSettings
  try {
    const stored = JSON.parse(window.localStorage.getItem(UI_SETTINGS_STORAGE_KEY) ?? 'null') as Partial<UiSettings> | null
    if (!stored) return defaultUiSettings
    const fallbackPalette = builtInThemes[0].palette
    const customThemes = Array.isArray(stored.customThemes)
      ? stored.customThemes.flatMap((theme) => {
          if (!theme || typeof theme !== 'object') return []
          const candidate = theme as Partial<CustomUiTheme>
          if (typeof candidate.id !== 'string' || typeof candidate.name !== 'string') return []
          return [{ id: candidate.id, name: candidate.name.slice(0, 80) || 'Custom theme', palette: sanitizePalette(candidate.palette, fallbackPalette) }]
        })
      : []
    const activeThemeId = typeof stored.activeThemeId === 'string' && (builtInThemes.some((theme) => theme.id === stored.activeThemeId) || customThemes.some((theme) => theme.id === stored.activeThemeId))
      ? stored.activeThemeId
      : defaultUiSettings.activeThemeId
    return {
      typewriter: readTypewriter(stored.typewriter) ?? defaultUiSettings.typewriter,
      focusMode: readFocusMode(stored.focusMode) ?? defaultUiSettings.focusMode,
      sceneGeneration: readSceneGeneration(stored.sceneGeneration) ?? defaultUiSettings.sceneGeneration,
      showSessionWordCount: stored.showSessionWordCount !== false,
      includeAIWords: stored.includeAIWords === true,
      highlightDialogue: stored.highlightDialogue === true,
      sceneBeats: stored.sceneBeats !== false,
      saveArcAsBeat: stored.saveArcAsBeat ?? (stored.sceneBeats !== false),
      editor: sanitizeTypography(stored.editor, defaultUiSettings.editor),
      inputs: sanitizeTypography(stored.inputs, defaultUiSettings.inputs),
      ...(stored.visualNovel && { visualNovel: sanitizeTypography(stored.visualNovel, initialNovelTypography) }),
      activeThemeId,
      customThemes,
    }
  } catch {
    return defaultUiSettings
  }
}

let activeUiSettings: UiSettings | undefined

/** Effective UI for the current surface, separate from the legacy migration source. */
export function getActiveUiSettings(): UiSettings {
  return activeUiSettings ?? loadUiSettings()
}

export function setActiveUiSettings(settings: UiSettings) {
  const next = structuredClone(settings)
  const changed = JSON.stringify(next) !== JSON.stringify(activeUiSettings)
  activeUiSettings = next
  applyUiSettings(next)
  if (changed && typeof window !== 'undefined') window.dispatchEvent(new CustomEvent<UiSettings>(UI_SETTINGS_EVENT, { detail: next }))
  return next
}

export function saveUiSettings(settings: UiSettings) {
  const next: UiSettings = {
    typewriter: readTypewriter(settings.typewriter) ?? defaultUiSettings.typewriter,
    focusMode: readFocusMode(settings.focusMode) ?? defaultUiSettings.focusMode,
    sceneGeneration: readSceneGeneration(settings.sceneGeneration) ?? defaultUiSettings.sceneGeneration,
    showSessionWordCount: settings.showSessionWordCount !== false,
    includeAIWords: settings.includeAIWords === true,
    highlightDialogue: settings.highlightDialogue === true,
    sceneBeats: settings.sceneBeats !== false,
    saveArcAsBeat: settings.saveArcAsBeat !== false,
    editor: sanitizeTypography(settings.editor, defaultUiSettings.editor),
    inputs: sanitizeTypography(settings.inputs, defaultUiSettings.inputs),
    ...(settings.visualNovel && { visualNovel: sanitizeTypography(settings.visualNovel, initialNovelTypography) }),
    activeThemeId: settings.activeThemeId,
    customThemes: settings.customThemes.map((theme) => ({ ...theme, name: theme.name.slice(0, 80), palette: sanitizePalette(theme.palette, builtInThemes[0].palette) })),
  }
  window.localStorage.setItem(UI_SETTINGS_STORAGE_KEY, JSON.stringify(next))
  return setActiveUiSettings(next)
}

export function applyUiSettings(settings: UiSettings) {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  const theme = resolveTheme(settings)
  const palette = theme.palette

  root.dataset.uiTheme = theme.id
  root.dataset.uiThemeTone = theme.tone
  root.style.setProperty('--canvas', palette.background)
  root.style.setProperty('--deep', palette.background)
  root.style.setProperty('--surface', palette.elevated)
  root.style.setProperty('--panel', palette.elevated)
  root.style.setProperty('--surface-2', palette.editor)
  root.style.setProperty('--editor-surface', palette.editor)
  root.style.setProperty('--ink', palette.text)
  root.style.setProperty('--soft', palette.muted)
  root.style.setProperty('--faint', palette.muted)
  root.style.setProperty('--line', palette.border)
  root.style.setProperty('--accent', palette.accent)
  root.style.setProperty('--accent-bright', palette.accentActive)
  root.style.setProperty('--on-accent', readableForeground(palette.accent))
  root.style.setProperty('--on-accent-bright', readableForeground(palette.accentActive))
  root.style.setProperty('--on-danger', readableForeground(palette.error))
  root.style.setProperty('--selection', palette.selection)
  root.style.setProperty('--danger', palette.error)

  root.style.setProperty('--editor-font-family', fontStack(settings.editor.fontFamily))
  root.style.setProperty('--editor-font-size', `${settings.editor.fontSize}px`)
  root.style.setProperty('--editor-line-height', String(settings.editor.lineHeight))
  root.style.setProperty('--editor-font-weight', String(settings.editor.fontWeight))
  root.style.setProperty('--input-font-family', fontStack(settings.inputs.fontFamily))
  root.style.setProperty('--input-font-size', `${settings.inputs.fontSize}px`)
  root.style.setProperty('--input-line-height', String(settings.inputs.lineHeight))
  root.style.setProperty('--input-font-weight', String(settings.inputs.fontWeight))

  // Empty values clear overrides when moving to a Book using adaptive typography.
  const novel = settings.visualNovel
  root.style.setProperty('--vn-font-family', novel ? fontStack(novel.fontFamily) : '')
  root.style.setProperty('--vn-font-size', novel ? `${novel.fontSize}px` : '')
  root.style.setProperty('--vn-line-height', novel ? String(novel.lineHeight) : '')
  root.style.setProperty('--vn-font-weight', novel ? String(novel.fontWeight) : '')
}

export function applyStoredUiSettings() {
  return setActiveUiSettings(loadUiSettings())
}

export function createCustomTheme(settings: UiSettings, sourceThemeId = settings.activeThemeId): UiSettings {
  const source = resolveTheme({ ...settings, activeThemeId: sourceThemeId })
  const id = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? `custom-${crypto.randomUUID()}` : `custom-${Date.now()}`
  const theme: CustomUiTheme = { id, name: `Custom ${source.name}`, palette: { ...source.palette } }
  return { ...settings, activeThemeId: id, customThemes: [...settings.customThemes, theme] }
}
