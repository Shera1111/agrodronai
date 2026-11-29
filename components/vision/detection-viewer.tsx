'use client'
import { useState } from 'react'
import type { Detection } from '@/lib/data'

export function DetectionViewer({
  active,
  onHover,
  detections,
  title,
  subtitle,
  loading,
  imageSrc,
}: {
  active: string | null
  onHover: (id: string | null) => void
  detections: Detection[]
  title: string
  subtitle: string
  loading?: boolean
  imageSrc?: string
}) {
  const [show, setShow] = useState(true)
  return (
    <section className="overflow-hidden rounded-xl border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
        <div>
          <h2 className="text-sm font-semibold">{title}</h2>
          <p className="text-xs text-muted-foreground">{subtitle}</p>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input
            checked={show}
            type="checkbox"
            onChange={(e) => setShow(e.target.checked)}
          />
          Рамки
        </label>
      </div>
      {imageSrc ? (
        <div className="flex justify-center bg-muted">
          <div className="relative w-fit max-w-full">
            <img
              src={imageSrc}
              alt="Исходный снимок поля"
              className="block max-h-[72vh] w-auto max-w-full"
            />
            {show &&
              !loading &&
              detections.map((d) => (
                <button
                  type="button"
                  key={d.id}
                  aria-label={d.label + ' ' + d.confidence + '%'}
                  onClick={() => onHover(active === d.id ? null : d.id)}
                  onFocus={() => onHover(d.id)}
                  onMouseEnter={() => onHover(d.id)}
                  onMouseLeave={() => onHover(null)}
                  className={
                    'absolute border-2 ' +
                    (active === d.id
                      ? 'z-10 border-white bg-white/15'
                      : 'border-amber-400')
                  }
                  style={{
                    top: d.box.top + '%',
                    left: d.box.left + '%',
                    width: d.box.width + '%',
                    height: d.box.height + '%',
                  }}
                >
                  {active === d.id && (
                    <span className="absolute bottom-full left-0 rounded bg-black px-1 text-xs text-white">
                      {d.confidence}%
                    </span>
                  )}
                </button>
              ))}
          </div>
        </div>
      ) : (
        <p className="grid min-h-52 place-items-center p-6 text-center text-sm text-muted-foreground">
          Загрузи снимок или открой пример хлопкового поля.
        </p>
      )}
    </section>
  )
}
