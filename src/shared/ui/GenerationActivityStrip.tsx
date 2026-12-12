type GenerationPhase = 'sending' | 'thinking' | 'using-tools' | 'writing' | 'stopping'

export function formatGenerationTime(seconds: number) {
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  return `${minutes}:${String(seconds % 60).padStart(2, '0')}`
}

export function generationPhaseLabel(phase: GenerationPhase) {
  if (phase === 'sending') return 'Sending'
  if (phase === 'using-tools') return 'Using tools'
  if (phase === 'thinking') return 'Thinking'
  if (phase === 'stopping') return 'Stopping'
  return 'Writing'
}

export default function GenerationActivityStrip({ phase, elapsedSeconds, placement, onOpenDetails, action = 'Open generation details' }: {
  phase: GenerationPhase
  elapsedSeconds: number
  placement: 'drawer' | 'floating'
  onOpenDetails: () => void
  action?: string
}) {
  const label = generationPhaseLabel(phase)
  return <button className={`generation-activity-strip ${placement} generation-phase-${phase}`} type="button" onClick={onOpenDetails} aria-label={`${label}, ${formatGenerationTime(elapsedSeconds)} elapsed. ${action}.`} title={action}>
    <i aria-hidden="true" />
    <span className="generation-phase" role="status" aria-live="polite">{label}</span>
    <span className="generation-separator" aria-hidden="true">·</span>
    <span className="generation-time" aria-hidden="true">{formatGenerationTime(elapsedSeconds)}</span>
  </button>
}
