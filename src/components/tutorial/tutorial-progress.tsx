interface TutorialProgressProps {
  current: number
  total: number
}

export function TutorialProgress({ current, total }: TutorialProgressProps) {
  const safeTotal = Math.max(total, 1)
  const progress = Math.min(1, Math.max(0, current / safeTotal))
  return (
    <div
      role="progressbar"
      aria-label="Tutorial progress"
      aria-valuemin={1}
      aria-valuemax={safeTotal}
      aria-valuenow={Math.min(current, safeTotal)}
      className="mt-2 h-1 w-full overflow-hidden rounded-full bg-muted"
    >
      <div
        className="h-full w-full origin-left rounded-full bg-brand-gold transition-transform duration-300 ease-out motion-reduce:transition-none"
        style={{ transform: `scaleX(${progress})` }}
      />
    </div>
  )
}
