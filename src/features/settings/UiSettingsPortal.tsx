import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { Check, Copy, Palette, Plus, Search, Trash2 } from 'lucide-react'
import { createPortal } from 'react-dom'
import {
  UI_SETTINGS_EVENT,
  defaultUiSettings,
  applyUiSettings,
  builtInThemes,
  createCustomTheme,
  focusDelays,
  fontOptions,
  fontStack,
  initialNovelTypography,
  loadUiSettings,
  resolveTheme,
  saveUiSettings,
  type CustomUiTheme,
  type FocusModeSettings,
  type SceneGenerationSettings,
  type ThemePalette,
  type TypewriterSettings,
  type UiSettings,
  type UiTypography,
} from './ui-settings'

import Button, { IconButton } from '../../shared/ui/Button'
import Checkbox from '../../shared/ui/Checkbox'
import Input from '../../shared/ui/Input'
import SegmentedControl from '../../shared/ui/SegmentedControl'
import Select from '../../shared/ui/Select'
import { TextRevealPreview } from '../../shared/ui/TextRevealPreview'
import ThemeChoice from '../../shared/ui/ThemeChoice'
import Toast from '../../shared/ui/Toast'
import { contrastWarnings } from './appearance-utils'
import SettingsSectionTabs from './SettingsSectionTabs'

// Preserve failed saves and unapplied palette edits when the settings portal remounts.
let pendingSettings: UiSettings | null = null
let pendingTheme: CustomUiTheme | null = null

type TypographyKey = keyof UiTypography

function RangeSetting({ label, value, min, max, step, suffix = '', onChange }: { label: string; value: number; min: number; max: number; step: number; suffix?: string; onChange: (value: number) => void }) {
  const id = useId()
  const [text, setText] = useState(String(value))
  useEffect(() => setText(String(value)), [value])
  const applyNumber = () => { const number = Number(text); const next = text.trim() && Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : value; setText(String(next)); onChange(next) }
  return <div className="ui-range-setting"><label htmlFor={id}><strong>{label}</strong></label><div className="ui-range-number"><input id={id} type="range" min={min} max={max} step={step} value={value} onChange={event => onChange(Number(event.target.value))} /><input type="number" aria-label={`${label} exact value`} min={min} max={max} step={step} value={text} onChange={event => setText(event.target.value)} onBlur={applyNumber} onKeyDown={event => { if (event.key === 'Enter') applyNumber() }} /><span>{suffix}</span></div></div>
}

function FontPicker({ label, value, onChange }: { label: string; value: string; onChange: (family: string) => void }) {
  const [open, setOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)
  const pickerId = useId()
  const triggerRef = useRef<HTMLButtonElement>(null)
  const closePicker = () => { setOpen(false); triggerRef.current?.focus() }
  const [query, setQuery] = useState('')
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const current = fontOptions.find((font) => font.family === value) ?? fontOptions[0]
  const visible = useMemo(() => {
    const normalized = query.trim().toLowerCase()
    return fontOptions.filter((font) => !normalized || `${font.label} ${font.kind}`.toLowerCase().includes(normalized))
  }, [query])

  useEffect(() => {
    if (!open) return
    function close(event: PointerEvent) {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [open])

  return <div className="ui-font-field" ref={wrapRef}>
    <span id={`${pickerId}-label`}>{label}</span>
    <button ref={triggerRef} aria-labelledby={`${pickerId}-label ${pickerId}-value`} aria-haspopup="listbox" aria-controls={`${pickerId}-list`} className="ui-font-picker-trigger" type="button" onClick={() => { setOpen((value) => !value); setQuery(''); setActiveIndex(Math.max(0, fontOptions.findIndex(font => font.family === value))) }} aria-expanded={open}>
      <span id={`${pickerId}-value`} style={{ fontFamily: current.stack }}>{current.label}</span>
      <small>{current.bundled ? 'Bundled' : 'System'}</small>
    </button>
    {open && <div className="ui-font-picker-popover" onKeyDown={event => {
        if (event.key === 'Escape') { event.preventDefault(); closePicker() }
        if (event.key === 'Tab') setOpen(false)
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); const index = (activeIndex + (event.key === 'ArrowDown' ? 1 : -1) + visible.length) % Math.max(1, visible.length); setActiveIndex(index); document.getElementById(`${pickerId}-option-${index}`)?.scrollIntoView({ block: 'nearest' }) }
        if (event.key === 'Enter' && visible[activeIndex]) { event.preventDefault(); onChange(visible[activeIndex].family); closePicker() }
      }}>
      <label className="ui-font-search"><Search aria-hidden="true" /><input autoFocus role="combobox" aria-label="Search fonts" aria-expanded="true" aria-controls={`${pickerId}-list`} aria-activedescendant={visible[activeIndex] ? `${pickerId}-option-${activeIndex}` : undefined} type="search" value={query} onChange={(event) => { setQuery(event.target.value); setActiveIndex(0) }} placeholder="Search fonts" /></label>
      <div id={`${pickerId}-list`} className="ui-font-list" role="listbox" aria-label={label}>
        {visible.map((font, index) => <button id={`${pickerId}-option-${index}`} tabIndex={-1} data-active={activeIndex === index} key={font.family} className={font.family === value ? 'selected' : ''} type="button" role="option" aria-selected={font.family === value} onClick={() => { onChange(font.family); closePicker() }}>
          <span style={{ fontFamily: font.stack }}>{font.label}</span><small>{font.kind}{font.bundled ? ' · offline' : ' · system'}</small>{font.family === value && <Check aria-hidden="true" />}
        </button>)}
        {!visible.length && <p>No matching fonts.</p>}
      </div>
    </div>}
  </div>
}

function TypographySection({ number, title, description, target, value, onChange, onReset, children }: {
  number: string
  title: string
  description: string
  target: 'editor' | 'input' | 'novel'
  value: UiTypography
  onChange: (value: UiTypography) => void
  onReset: () => void
  children: ReactNode
}) {
  const update = (key: TypographyKey, next: string | number) => {
    if (value[key] !== next) onChange({ ...value, [key]: next })
  }
  return <section className={`settings-card ui-typography-card ui-typography-card--${target}`} aria-label={title}>
    <div className="card-heading"><div><span>{number}</span><h2>{title}</h2></div><p>{description}</p></div>
    <FontPicker label="Font family" value={value.fontFamily} onChange={(family) => update('fontFamily', family)} />
    <div className="ui-range-grid">
      <RangeSetting label="Font size" value={value.fontSize} min={10} max={48} step={1} suffix=" px" onChange={(next) => update('fontSize', next)} />
      <RangeSetting label="Line height" value={value.lineHeight} min={1} max={2.6} step={0.05} onChange={(next) => update('lineHeight', next)} />
      <RangeSetting label="Font weight" value={value.fontWeight} min={100} max={900} step={50} onChange={(next) => update('fontWeight', next)} />
    </div>
    <div className="ui-type-preview"
      style={{ fontFamily: fontStack(value.fontFamily), fontSize: value.fontSize, lineHeight: value.lineHeight, fontWeight: value.fontWeight }}>
      {children}
    </div>
    <Button className="ui-secondary-action" onClick={onReset}>Reset {target === 'novel' ? title : target} typography</Button>
  </section>
}

const colorLabels: Array<[keyof ThemePalette, string]> = [
  ['background', 'Background'],
  ['elevated', 'Elevated surface'],
  ['editor', 'Editor background'],
  ['text', 'Primary text'],
  ['muted', 'Muted text'],
  ['border', 'Border'],
  ['accent', 'Accent'],
  ['accentActive', 'Accent active'],
  ['selection', 'Selection'],
  ['error', 'Error'],
]

function ThemeOption({ name, palette, active, custom, onSelect, onDuplicate, onDelete }: { name: string; palette: ThemePalette; active: boolean; custom?: boolean; onSelect: () => void; onDuplicate: () => void; onDelete?: () => void }) {
  return <ThemeChoice
    name={name}
    subtitle={custom ? 'Custom theme' : 'Built in'}
    background={palette.background}
    border={palette.border}
    accent={palette.accent}
    selected={active}
    onSelect={onSelect}
    actions={<><Button className="ui-theme-copy-action" size="small" variant="ghost" leadingIcon={<Copy />} onClick={onDuplicate} aria-label={`Copy ${name} to customize`} title="Copy to customize">Copy</Button>{custom && onDelete && <IconButton className="ui-icon-action" variant="danger" onClick={onDelete} aria-label={`Delete ${name}`} title="Delete theme"><Trash2 /></IconButton>}</>}
  />
}

function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  const [hex, setHex] = useState(value)
  useEffect(() => setHex(value), [value])
  const valid = /^#[0-9a-f]{6}$/i.test(hex)
  return <div className="ui-color-field"><span>{label}</span><div><input type="color" aria-label={`${label} color`} value={value} onChange={event => onChange(event.target.value)} /><input type="text" aria-label={`${label} hex`} value={hex} spellCheck={false} aria-invalid={!valid} onChange={event => { setHex(event.target.value); if (/^#[0-9a-f]{6}$/i.test(event.target.value)) onChange(event.target.value) }} onBlur={() => { if (!valid) setHex(value) }} /></div>{!valid && <small>Enter # followed by six hexadecimal digits.</small>}</div>
}

function ThemeEditor({ theme, onChange, onApply, onCancel }: { theme: CustomUiTheme; onChange: (theme: CustomUiTheme) => void; onApply: () => void; onCancel: () => void }) {
  const warnings = contrastWarnings(theme.palette)
  return <section className="ui-theme-editor"><header><div><Palette aria-hidden="true" /><span><strong>Customize theme</strong><small>Draft changes affect only the preview until you apply them.</small></span></div></header>
    <Input className="ui-theme-name" label="Theme name" value={theme.name} maxLength={80} onChange={event => onChange({ ...theme, name: event.target.value })} />
    {([['Surfaces', ['background', 'elevated', 'editor', 'border']], ['Text', ['text', 'muted']], ['Accents', ['accent', 'accentActive', 'selection', 'error']]] as const).map(([group, keys]) => <fieldset className="ui-color-group" key={group}><legend>{group}</legend><div className="ui-color-grid">{keys.map(key => <ColorField key={key} label={colorLabels.find(item => item[0] === key)![1]} value={theme.palette[key]} onChange={value => onChange({ ...theme, palette: { ...theme.palette, [key]: value } })} />)}</div></fieldset>)}
    {warnings.length > 0 && <div className="ui-contrast-warning" role="status"><strong>Some colors may be difficult to read</strong><ul>{warnings.map(item => <li key={item.label}>{item.label}: {item.ratio.toFixed(2)}:1 contrast. Try a lighter or darker color.</li>)}</ul></div>}
    <div className="ui-theme-preview" style={{ background: theme.palette.background, borderColor: theme.palette.border, color: theme.palette.text }}><aside style={{ background: theme.palette.elevated, borderColor: theme.palette.border }}><i style={{ background: theme.palette.accent }} /><span style={{ color: theme.palette.muted }}>Outline</span></aside><article style={{ background: theme.palette.editor }}><small style={{ color: theme.palette.accent }}>SCENE 07</small><p>Theme preview for the writing surface.</p><mark style={{ background: theme.palette.selection, color: theme.palette.text }}>Selected text</mark></article></div>
    <div className="ui-draft-actions"><Button variant="primary" onClick={onApply} disabled={!theme.name.trim()}>Apply theme</Button><Button variant="ghost" onClick={onCancel}>Cancel changes</Button></div>
  </section>
}

function PhoneWritingFields({ value, typewriter, onChange }: {
  value: FocusModeSettings
  typewriter: TypewriterSettings
  onChange: (patch: Partial<UiSettings>) => void
}) {
  const update = (patch: Partial<FocusModeSettings>) => onChange({ focusMode: { ...value, ...patch } })
  return <section className="ui-focus-settings">
    <h3>Writing on a phone</h3>
    <div className="ui-focus-options">
      <Select label="Focus mode" value={value.mode} onChange={event => update({ mode: event.target.value as FocusModeSettings['mode'] })}>
        <option value="off">Off</option>
        <option value="manual">Manual</option>
        <option value="automatic">Automatic</option>
      </Select>
      <Select label="Activation delay" value={value.delaySeconds} disabled={value.mode !== 'automatic'} onChange={event => update({ delaySeconds: Number(event.target.value) as FocusModeSettings['delaySeconds'] })}>
        {focusDelays.map(delay => <option key={delay} value={delay}>{delay} {delay === 1 ? 'second' : 'seconds'}</option>)}
      </Select>
    </div>
    <p>{value.mode === 'off' ? 'Scene controls stay visible.' : <>
      {value.mode === 'manual' ? 'Use the focus button in the top bar to hide scene controls.' : 'Scene controls fade while you type.'} Tap the manuscript to bring them back.
    </>}</p>
    <fieldset>
      <legend>Keep visible</legend>
      <Checkbox label="Save indicator" description="Save errors and sync conflicts always appear." checked={value.keepSaveIndicator} onChange={event => update({ keepSaveIndicator: event.target.checked })} />
      <Checkbox label="Generate button" checked={value.keepGenerate} onChange={event => update({ keepGenerate: event.target.checked })} />
    </fieldset>
    <div className="ui-typewriter-options">
      <Select label="Typewriter scrolling" value={typewriter.mode}
        onChange={event => onChange({ typewriter: { ...typewriter, mode: event.target.value as TypewriterSettings['mode'] } })}>
        <option value="off">Off</option>
        <option value="focus">Focus mode only</option>
        <option value="always">Always</option>
      </Select>
      {typewriter.mode !== 'off' && <Select label="Cursor position" value={typewriter.position}
        onChange={event => onChange({ typewriter: { ...typewriter, position: event.target.value as TypewriterSettings['position'] } })}>
        <option value="upper">Upper third</option>
        <option value="center">Center</option>
        <option value="lower">Lower third</option>
      </Select>}
    </div>
    <p>{typewriter.mode === 'focus' && value.mode === 'off'
      ? 'Choose Manual or Automatic above to use Focus mode.'
      : 'Keep the line you’re writing at a comfortable height. Scroll freely to read, then type to resume.'}</p>
  </section>
}

function TextRevealFields({ value, onChange, error }: { value: string; onChange: (delay: string) => void; error?: string }) {
  return <section className="ui-reveal-settings">
    <h3>Text reveal speed</h3>
    <SegmentedControl label="Text reveal speed" value={value} onChange={onChange} options={[
      { value: '120', label: 'Slow' },
      { value: '40', label: 'Normal' },
      { value: '10', label: 'Fast' },
    ]} />
    <Input label="Custom reveal speed" description={error ? undefined : 'Milliseconds per word, 1–2000.'} error={error} type="number" min="1" max="2000" value={value} onChange={event => onChange(event.target.value)} />
    <TextRevealPreview delay={Number(value)} />
  </section>
}

const appearanceSections = [['theme', 'Theme'], ['typography', 'Typography'], ['editor', 'Editor']] as const
export type AppearanceSection = typeof appearanceSections[number][0]
type UiSettingsPanelProps = {
  value?: UiSettings
  onChange?: (settings: UiSettings) => void
  profile?: {
    header: ReactNode
    section: AppearanceSection
    onSectionChange: (section: AppearanceSection) => void
    revealSpeed: string
    revealSpeedError?: string
    onRevealSpeedChange: (delay: string) => void
  }
}

export function UiSettingsPanel({ value, onChange, profile }: UiSettingsPanelProps = {}) {
  const controlled = value !== undefined && onChange !== undefined
  const [localSettings, setSettings] = useState<UiSettings>(() => pendingSettings ?? loadUiSettings())
  const settings = controlled ? value : localSettings
  const [localSection, setLocalSection] = useState<AppearanceSection>('theme')
  const section = profile?.section ?? localSection
  const setSection = profile?.onSectionChange ?? setLocalSection
  const [saveError, setSaveError] = useState(Boolean(pendingSettings))
  const [draft, setDraft] = useState<CustomUiTheme | null>(controlled ? null : pendingTheme)
  const [deleted, setDeleted] = useState<{ theme: CustomUiTheme; wasActive: boolean } | null>(null)
  const lastBuiltIn = useRef(builtInThemes.some(theme => theme.id === settings.activeThemeId) ? settings.activeThemeId : 'very-dark')
  const themeOriginalRef = useRef<UiSettings | null>(null)
  const editDraft = (theme: CustomUiTheme | null, source = settings) => {
    if (!controlled) pendingTheme = theme
    setDraft(theme)
    // Palette edits are part of the outer profile draft and its navigation guard.
    if (controlled && theme) onChange({ ...source, customThemes: [...source.customThemes.filter(item => item.id !== theme.id), theme], activeThemeId: theme.id })
  }
  function cancelThemeDraft() {
    if (controlled && themeOriginalRef.current) onChange({ ...settings, activeThemeId: themeOriginalRef.current.activeThemeId, customThemes: themeOriginalRef.current.customThemes })
    themeOriginalRef.current = null
    editDraft(null)
  }
  const activeTheme = resolveTheme(settings)
  const activeCustom = settings.customThemes.find((theme) => theme.id === settings.activeThemeId)

  useEffect(() => {
    if (controlled) return
    const sync = (event: Event) => { if (!pendingSettings) setSettings((event as CustomEvent<UiSettings>).detail ?? loadUiSettings()) }
    window.addEventListener(UI_SETTINGS_EVENT, sync)
    return () => window.removeEventListener(UI_SETTINGS_EVENT, sync)
  }, [controlled])

  function persist(next: UiSettings) {
    if (controlled) { onChange(next); return }
    pendingSettings = next
    setSettings(next)
    try { const saved = saveUiSettings(next); pendingSettings = null; setSettings(saved); setSaveError(false) } catch { setSaveError(true) }
  }
  function commit(transform: (current: UiSettings) => UiSettings) { persist(transform(controlled ? settings : pendingSettings ?? settings)) }
  function duplicate(themeId: string) {
    if (draft && !window.confirm('Discard the current theme draft and create another?')) return
    const source = controlled && themeOriginalRef.current ? { ...settings, activeThemeId: themeOriginalRef.current.activeThemeId, customThemes: themeOriginalRef.current.customThemes } : settings
    if (controlled) themeOriginalRef.current = source
    const next = createCustomTheme(source, themeId)
    editDraft(next.customThemes[next.customThemes.length - 1], source)
    setSection('theme')
  }
  function beginEdit(theme: CustomUiTheme) {
    if (draft && draft.id !== theme.id && !window.confirm('Discard the current theme draft?')) return
    const source = controlled && themeOriginalRef.current && draft?.id !== theme.id ? { ...settings, activeThemeId: themeOriginalRef.current.activeThemeId, customThemes: themeOriginalRef.current.customThemes } : settings
    if (controlled && (!themeOriginalRef.current || draft?.id !== theme.id)) themeOriginalRef.current = source
    const original = source.customThemes.find(item => item.id === theme.id) ?? theme
    editDraft({ ...original, palette: { ...original.palette } }, source)
    setSection('theme')
  }
  function applyDraft() {
    if (!draft) return
    commit(current => ({ ...current, activeThemeId: draft.id, customThemes: [...current.customThemes.filter(theme => theme.id !== draft.id), { ...draft, name: draft.name.trim() }] }))
    themeOriginalRef.current = null
    editDraft(null)
  }
  function selectTheme(id: string) {
    if (builtInThemes.some(theme => theme.id === id)) lastBuiltIn.current = id
    commit(current => ({ ...current, activeThemeId: id }))
  }
  function resetTheme() { themeOriginalRef.current = null; editDraft(null); selectTheme('very-dark'); if (!controlled) applyUiSettings({ ...(pendingSettings ?? settings), activeThemeId: 'very-dark' }) }

  function removeCustomTheme(theme: CustomUiTheme) {
    if (!window.confirm(`Delete “${theme.name}”?`)) return
    setDeleted({ theme, wasActive: settings.activeThemeId === theme.id })
    if (draft?.id === theme.id) { themeOriginalRef.current = null; editDraft(null) }
    else if (themeOriginalRef.current) {
      const original = themeOriginalRef.current
      themeOriginalRef.current = { ...original, customThemes: original.customThemes.filter(item => item.id !== theme.id), activeThemeId: original.activeThemeId === theme.id ? lastBuiltIn.current : original.activeThemeId }
    }
    commit((current) => ({
      ...current,
      activeThemeId: current.activeThemeId === theme.id ? lastBuiltIn.current : current.activeThemeId,
      customThemes: current.customThemes.filter((item) => item.id !== theme.id),
    }))
  }

  return <section className="ui-settings-panel" aria-labelledby="page-title">
    {controlled ? <h1 className="ui-profile-title" id="page-title">Appearance</h1> : <header className="page-heading">
      <div><p>Global UI</p><h1 id="page-title">Appearance</h1><span>Applies to every book on this device.</span></div>
      <div className={`save-state ${saveError ? 'error' : 'saved'}`} role="status" aria-live="polite">
        <i />{saveError ? 'Not saved' : 'Saved automatically'}
        {saveError && <Button size="small" onClick={() => persist(pendingSettings ?? settings)}>Retry</Button>}
      </div>
    </header>}
    {!controlled && saveError && <p className="ui-save-error" role="alert">Changes could not be saved on this device. They are kept here for retry; a reload will use the last saved appearance.</p>}
    <SettingsSectionTabs tabs={appearanceSections} active={section} onChange={setSection} idPrefix="appearance" label="Appearance sections" />
    <div hidden={section !== 'editor'} role="tabpanel" id="appearance-panel-editor" aria-labelledby="appearance-tab-editor">
      {section === 'editor' && profile?.header}
      <section className="settings-card ui-editor-settings">
        <div className="card-heading"><h2>Editor</h2></div>
        <Checkbox label="Highlight dialogue" description="Use the theme’s accent color for text inside quotation marks in story scenes." checked={settings.highlightDialogue === true} onChange={event => commit(current => ({ ...current, highlightDialogue: event.target.checked }))} />
        <div className="ui-dialogue-preview" style={controlled ? { color: activeTheme.palette.text, background: activeTheme.palette.editor } : undefined} aria-label="Dialogue styling preview">She paused. “<span style={controlled && settings.highlightDialogue ? { color: activeTheme.palette.accent } : undefined} className={settings.highlightDialogue ? 'cm-dialogue' : undefined}>Tell me what happened.</span>” The room fell silent.</div>
        <div className="ui-editor-toggles" role="group" aria-label="Scene beat settings"><Checkbox label="Show scene beats" checked={settings.sceneBeats !== false} onChange={(event) => commit((current) => ({ ...current, sceneBeats: event.target.checked }))} /><Checkbox label="Save ARC as a beat" description="Affects content: stores generation instructions as scene beats, not just their appearance." checked={settings.saveArcAsBeat !== false} onChange={(event) => commit((current) => ({ ...current, saveArcAsBeat: event.target.checked }))} /></div><p>Save nonempty drawer instructions above their generated prose. Visibility is independent; hiding beats keeps them in the book. Write private comments directly as <code>{'<!-- Your comment -->'}</code>; comments stay out of AI context and read aloud.</p>
        <section className="ui-focus-settings">
          <h3>Scene generation</h3>
          <Checkbox label="Start generation on a new line" checked={settings.sceneGeneration.startOnNewLine}
            description="Turn off to continue at the cursor. Inline generation uses your Arc instruction without inserting a beat."
            onChange={event => commit(current => ({ ...current, sceneGeneration: { ...current.sceneGeneration, startOnNewLine: event.target.checked } }))} />
          <Select label="Trim generated prose" value={settings.sceneGeneration.trim}
            description="Remove an unfinished sentence or the entire paragraph it belongs to. Only newly generated prose is trimmed."
            onChange={event => commit(current => ({ ...current, sceneGeneration: { ...current.sceneGeneration, trim: event.target.value as SceneGenerationSettings['trim'] } }))}>
            <option value="off">Off</option>
            <option value="sentence">By sentence</option>
            <option value="paragraph">By paragraph</option>
          </Select>
        </section>
        <PhoneWritingFields value={settings.focusMode} typewriter={settings.typewriter}
          onChange={patch => commit(current => ({ ...current, ...patch }))} />
        <section className="ui-focus-settings">
          <h3>Writing session</h3>
          <Checkbox label="Session word count" description="Track net words across scenes in this book. Tap the count for details."
            checked={settings.showSessionWordCount !== false} onChange={event => commit(current => ({ ...current, showSessionWordCount: event.target.checked }))} />
          <Checkbox label="Keep visible in Focus mode" disabled={settings.showSessionWordCount === false}
            checked={settings.focusMode.keepWordCount} onChange={event => commit(current => ({ ...current, focusMode: { ...current.focusMode, keepWordCount: event.target.checked } }))} />
          <Checkbox label="Include AI-generated words" disabled={settings.showSessionWordCount === false}
            checked={settings.includeAIWords === true} onChange={event => commit(current => ({ ...current, includeAIWords: event.target.checked }))} />
        </section>
        {profile && <TextRevealFields value={profile.revealSpeed} onChange={profile.onRevealSpeedChange} error={profile.revealSpeedError} />}
      </section>
    </div>
    <div hidden={section !== 'typography'} role="tabpanel" id="appearance-panel-typography" aria-labelledby="appearance-tab-typography">
      {section === 'typography' && profile?.header}
      <TypographySection target="editor" number="01" title="Main editor" description="Typography for Scenes, Notes, Codex entries, and summaries."
        value={settings.editor} onChange={editor => commit(current => ({ ...current, editor }))}
        onReset={() => commit(current => ({ ...current, editor: { ...defaultUiSettings.editor } }))}>
        <p>The quiet room held its breath while the next sentence arrived. Outside, the rain traced silver lines down the window.</p>
        <p>“Tell me what happened,” she said.</p>
      </TypographySection>
      <TypographySection target="input" number="02" title="Expandable inputs" description="Typography for scalable drawer and chat/context text inputs."
        value={settings.inputs} onChange={inputs => commit(current => ({ ...current, inputs }))}
        onReset={() => commit(current => ({ ...current, inputs: { ...defaultUiSettings.inputs } }))}>
        <small>Writing instruction</small>
        <p>Continue the scene from Mara’s point of view. Keep the dialogue restrained and leave the letter unopened.</p>
      </TypographySection>
      <TypographySection target="novel" number="03" title="Visual Novel"
        description={settings.visualNovel ? 'Story text and History use this style. Reset to restore automatic sizing.'
          : 'Text adapts to your screen. Adjust these controls to set a fixed style for story text and History.'}
        value={settings.visualNovel ?? initialNovelTypography} onChange={visualNovel => commit(current => ({ ...current, visualNovel }))}
        onReset={() => commit(current => ({ ...current, visualNovel: undefined }))}>
        <small>Ada</small>
        <p>“Last train to the coast. Are you coming?”</p>
      </TypographySection>
    </div>
    <div hidden={section !== 'theme'} role="tabpanel" id="appearance-panel-theme" aria-labelledby="appearance-tab-theme">
      {section === 'theme' && profile?.header}
      <section className="settings-card ui-themes-card">
        <div className="card-heading ui-theme-heading">
          <h2>Themes</h2>
          <Button className="ui-safe-reset" onClick={resetTheme}>Reset to readable theme</Button>
        </div>
        <div className="ui-theme-group"><h3>Built in</h3><div className="ui-theme-grid">
          {builtInThemes.map((theme) => <ThemeOption key={theme.id} name={theme.name} palette={theme.palette} active={settings.activeThemeId === theme.id} onSelect={() => selectTheme(theme.id)} onDuplicate={() => duplicate(theme.id)} />)}
        </div></div>

        <div className="ui-theme-group ui-custom-themes"><header><h3>Custom</h3><div className="ui-custom-theme-actions">{activeCustom && <Button size="small" variant="ghost" onClick={() => beginEdit(activeCustom)}>Edit active</Button>}<Button className="ui-create-theme" size="small" leadingIcon={<Plus />} onClick={() => duplicate(activeTheme.id)}>Create theme</Button></div></header>
          {settings.customThemes.length ? <div className="ui-theme-grid">{settings.customThemes.map((theme) => <ThemeOption key={theme.id} name={theme.name} palette={theme.palette} active={settings.activeThemeId === theme.id} custom onSelect={() => selectTheme(theme.id)} onDuplicate={() => duplicate(theme.id)} onDelete={() => removeCustomTheme(theme)} />)}</div> : <p className="ui-custom-empty">Create a theme from the active palette, or copy any built-in theme to customize it.</p>}
        </div>
        {draft && <ThemeEditor key={draft.id} theme={draft} onChange={editDraft} onApply={applyDraft} onCancel={cancelThemeDraft} />}
      </section>
    </div>
    {deleted && <Toast fixed variant="success" title={`Deleted “${deleted.theme.name}”`} onDismiss={() => setDeleted(null)} action={{ label: 'Undo', onClick: () => { if (themeOriginalRef.current) { const original = themeOriginalRef.current; themeOriginalRef.current = { ...original, customThemes: [...original.customThemes.filter(theme => theme.id !== deleted.theme.id), deleted.theme], activeThemeId: deleted.wasActive ? deleted.theme.id : original.activeThemeId } } commit(current => ({ ...current, customThemes: [...current.customThemes.filter(theme => theme.id !== deleted.theme.id), deleted.theme], activeThemeId: deleted.wasActive ? deleted.theme.id : current.activeThemeId })); setDeleted(null) } }}>The custom theme was removed from this device.</Toast>}
  </section>
}

export default function UiSettingsPortalBridge() {
  const [target, setTarget] = useState<HTMLElement | null>(null)

  useEffect(() => {
    let current: HTMLElement | null = null
    let railFooter: HTMLParagraphElement | null = null
    let originalRailText = ''

    function restoreRailFooter() {
      if (railFooter) railFooter.textContent = originalRailText
      railFooter = null
      originalRailText = ''
    }

    function findTarget() {
      const next = document.querySelector<HTMLElement>('.appearance-settings')
      if (next === current) return
      if (current) current.classList.remove('ui-settings-enhanced')
      restoreRailFooter()
      current = next
      if (current) {
        current.classList.add('ui-settings-enhanced')
        railFooter = current.closest('.app-shell')?.querySelector<HTMLParagraphElement>('.settings-rail > p') ?? null
        if (railFooter) {
          originalRailText = railFooter.textContent ?? ''
          railFooter.textContent = 'UI settings are global on this device and apply to every book. Books cannot override them.'
        }
      }
      setTarget(current)
    }

    findTarget()
    const observer = new MutationObserver(findTarget)
    observer.observe(document.body, { childList: true, subtree: true })
    return () => {
      observer.disconnect()
      if (current) current.classList.remove('ui-settings-enhanced')
      restoreRailFooter()
    }
  }, [])

  return target ? createPortal(<div className="ui-settings-portal"><UiSettingsPanel /></div>, target) : null
}
