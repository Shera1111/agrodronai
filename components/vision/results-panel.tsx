'use client'
import type { Detection } from '@/lib/data'
export function ResultsPanel({
  active,
  onHover,
  detections,
  loading,
  error,
  hasAnalysis,
}: {
  active: string | null
  onHover: (id: string | null) => void
  detections: Detection[]
  loading?: boolean
  error?: string | null
  hasAnalysis?: boolean
}) {
  const strongest = detections.reduce(
    (max, d) => Math.max(max, d.confidence),
    0,
  )
  const priority =
    strongest >= 60 ? 'Высокий' : strongest >= 35 ? 'Средний' : 'Низкий'
  return (
    <aside className="rounded-xl border bg-card p-4">
      <h2 className="font-semibold">Результат поиска</h2>
      {error ? (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {error}
        </p>
      ) : (
        <p className="mt-2 text-sm text-muted-foreground">
          {loading
            ? 'Идёт анализ…'
            : !hasAnalysis
              ? 'Ожидает снимок'
              : detections.length
                ? 'Найдено рамок: ' + detections.length
                : 'При этом пороге сорняки не обнаружены. Для перепроверки попробуй режим «Больше кандидатов».'}
        </p>
      )}
      {!!detections.length && (
        <>
          <div className="mt-3 rounded-lg bg-muted p-3 text-sm">
            <b>{priority} приоритет осмотра</b>
            <p className="mt-1 text-xs">
              Приоритет рассчитан по уверенности модели.{' '}
              {strongest >= 60
                ? 'Осмотри участок вокруг выделенных растений.'
                : 'Сделай более близкий снимок для проверки.'}
            </p>
          </div>
          <p className="my-3 text-xs text-muted-foreground">
            Процент показывает уверенность распознавания. Перед выбором
            обработки проверь растение на поле.
          </p>
          <ol className="max-h-[58vh] space-y-1 overflow-auto">
            {detections.map((d, i) => (
              <li key={d.id}>
                <button
                  className={
                    'flex w-full justify-between rounded-md border p-2 text-sm ' +
                    (active === d.id ? 'border-primary bg-primary/10' : '')
                  }
                  onFocus={() => onHover(d.id)}
                  onClick={() => onHover(d.id)}
                  onMouseEnter={() => onHover(d.id)}
                  onMouseLeave={() => onHover(null)}
                >
                  <span>Рамка {i + 1} · сорняк</span>
                  <strong>{d.confidence}%</strong>
                </button>
              </li>
            ))}
          </ol>
        </>
      )}
    </aside>
  )
}
