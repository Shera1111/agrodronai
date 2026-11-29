'use client'

import { useEffect, useRef, useState, type PointerEvent } from 'react'
import {
  listEntries,
  writeEntries,
  photoKey,
  runVision,
  type Box,
  type Sample,
  type Scenario,
  type Version,
} from '@/lib/browser-vision'
import type { YoloResponse } from '@/lib/data'

const button =
  'rounded-md border border-border px-3 py-2 text-sm font-medium hover:bg-muted disabled:opacity-45'
const primary =
  'rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-45'
const labels = {
  corrections: 'Исправление рамок',
  local_weed: 'Местный сорняк',
}
type Photo = {
  blob: Blob
  name: string
  width: number
  height: number
  url: string
  id: string
}
function objectBoxes(data: YoloResponse): Box[] {
  return data.detections.map(({ box: b }) => [
    b.x_min,
    b.y_min,
    b.x_max,
    b.y_max,
  ])
}

export function BrowserStudio() {
  const [scenario, setScenario] = useState<Scenario>('corrections')
  const [target, setTarget] = useState('Вьюнок полевой')
  const group =
    scenario === 'corrections'
      ? scenario
      : scenario + '|' + target.trim().toLocaleLowerCase()
  return (
    <section className="rounded-xl border border-border bg-card p-5 lg:p-7">
      <h2 className="text-xl font-semibold">Дообучение в браузере</h2>
      <p className="mt-2 max-w-3xl text-sm text-muted-foreground">
        Снимки и версии хранятся в этом браузере. Можно изменить слой
        распознавания YOLO и проверить результат на отдельных фотографиях.
      </p>
      <div
        className="my-5 flex flex-wrap gap-2"
        role="group"
        aria-label="Сценарий"
      >
        {(Object.keys(labels) as Scenario[]).map((s) => (
          <button
            key={s}
            type="button"
            aria-pressed={s === scenario}
            className={s === scenario ? primary : button}
            onClick={() => setScenario(s)}
          >
            {labels[s]}
          </button>
        ))}
      </div>
      {scenario === 'local_weed' && (
        <label className="mb-4 block text-sm font-medium">
          Название растения{' '}
          <input
            className="ml-2 rounded-md border bg-background p-2"
            maxLength={64}
            value={target}
            onChange={(e) => setTarget(e.target.value)}
          />
        </label>
      )}
      {(scenario === 'corrections' || target.trim()) && (
        <Workspace key={group} group={group} scenario={scenario} />
      )}
    </section>
  )
}

function Workspace({ group, scenario }: { group: string; scenario: Scenario }) {
  const [samples, setSamples] = useState<Sample[]>([]),
    [versions, setVersions] = useState<Version[]>([])
  const [photo, setPhoto] = useState<Photo | null>(null),
    [boxes, setBoxes] = useState<Box[]>([])
  const [split, setSplit] = useState<Sample['split']>('train'),
    [checked, setChecked] = useState(false)
  const [busy, setBusy] = useState(false),
    [status, setStatus] = useState(''),
    [error, setError] = useState('')
  const [versionId, setVersionId] = useState(''),
    [preview, setPreview] = useState<Box[] | null>(null)
  const [removing, setRemoving] = useState(false)
  const [draft, setDraft] = useState<Box | null>(null)
  const start = useRef<[number, number] | null>(null),
    controller = useRef<AbortController | null>(null)
  const [loaded, setLoaded] = useState(false)
  const version = versions.find((v) => v.id === versionId) ?? versions[0]
  async function refresh() {
    setSamples(await listEntries<Sample>('samples', group))
    setVersions(
      (await listEntries<Version>('versions', group)).sort((a, b) =>
        b.date.localeCompare(a.date),
      ),
    )
  }
  useEffect(() => {
    void refresh()
      .then(() => setLoaded(true))
      .catch(() =>
        setError(
          'Браузер запретил локальное хранение. Открой страницу в обычной вкладке.',
        ),
      )
    return () => controller.current?.abort()
  }, [group])
  useEffect(
    () => () => {
      if (photo) URL.revokeObjectURL(photo.url)
    },
    [photo],
  )
  async function task(action: (signal: AbortSignal) => Promise<void>) {
    controller.current?.abort()
    const c = new AbortController()
    controller.current = c
    setBusy(true)
    setError('')
    setStatus('')
    try {
      await action(c.signal)
    } catch (e) {
      if (c.signal.aborted) setStatus('Операция остановлена.')
      else {
        setStatus('')
        setError(
          e instanceof Error ? e.message : 'Не удалось завершить операцию.',
        )
      }
    } finally {
      if (controller.current === c) {
        controller.current = null
        setBusy(false)
      }
    }
  }
  async function open(blob: Blob, name: string, existing?: Sample) {
    await task(async (signal) => {
      if (blob.size > 24 * 1024 * 1024) throw Error('Выбери снимок до 24 МБ.')
      const bitmap = await createImageBitmap(blob)
      const { width, height } = bitmap
      bitmap.close()
      if (width * height > 36_000_000)
        throw Error('Выбери участок до 36 мегапикселей.')
      const id = existing?.id ?? (await photoKey(group, blob))
      const saved = existing ?? samples.find((s) => s.id === id)
      if (signal.aborted) return
      setPhoto({
        blob,
        name,
        width,
        height,
        url: URL.createObjectURL(blob),
        id,
      })
      setBoxes(saved?.boxes ?? [])
      setSplit(saved?.split ?? 'train')
      setPreview(null)
      setChecked(false)
      setDraft(null)
      setStatus(
        saved
          ? 'Открыта сохранённая разметка.'
          : 'Обведи каждый целевой сорняк. Для проверенного снимка без сорняков оставь поле пустым.',
      )
    })
  }
  useEffect(() => {
    if (
      scenario !== 'corrections' ||
      new URLSearchParams(window.location.search).get('review') !== '1'
    )
      return
    let live = true
    async function loadDraft() {
      const [draft] = await listEntries<Sample>('samples', 'inspection-review')
      if (!draft || !live) return
      const bitmap = await createImageBitmap(draft.blob)
      const { width, height } = bitmap
      bitmap.close()
      const id = await photoKey(group, draft.blob)
      if (!live) return
      setPhoto({
        blob: draft.blob,
        name: draft.name,
        url: URL.createObjectURL(draft.blob),
        id,
        width,
        height,
      })
      setBoxes(draft.boxes)
      setStatus(
        'Снимок и рамки перенесены из анализа. Проверь пропуски и удали лишние рамки.',
      )
    }
    loadDraft().catch(() => {
      if (live) setError('Не удалось открыть перенесённый снимок.')
    })
    return () => {
      live = false
    }
  }, [group, scenario])
  function point(e: PointerEvent<SVGSVGElement>): [number, number] {
    const r = e.currentTarget.getBoundingClientRect()
    return [
      Math.min(
        photo!.width,
        Math.max(
          0,
          Math.round(((e.clientX - r.left) * photo!.width) / r.width),
        ),
      ),
      Math.min(
        photo!.height,
        Math.max(
          0,
          Math.round(((e.clientY - r.top) * photo!.height) / r.height),
        ),
      ),
    ]
  }
  function rect(a: [number, number], b: [number, number]): Box {
    return [
      Math.min(a[0], b[0]),
      Math.min(a[1], b[1]),
      Math.max(a[0], b[0]),
      Math.max(a[1], b[1]),
    ]
  }
  async function predict(candidate: boolean) {
    if (!photo) return
    await task(async (signal) => {
      const result = await runVision<YoloResponse>(
        {
          type: 'inspect',
          file: photo.blob,
          layers: candidate ? version?.layers : null,
          conf: 0.25,
          tile: false,
        },
        setStatus,
        signal,
      )
      if (candidate) setPreview(objectBoxes(result))
      else {
        setBoxes(objectBoxes(result))
        setChecked(false)
        setPreview(null)
      }
      setStatus('Найдено рамок: ' + result.detections_count)
    })
  }
  async function example() {
    await task(async (signal) => {
      const folder =
        '/vision/examples/' +
        (scenario === 'corrections' ? 'corrections' : 'bindweed') +
        '/'
      const response = await fetch(folder + 'samples.json', { signal })
      if (!response.ok) throw Error('Набор недоступен.')
      const entries: Pick<Sample, 'name' | 'split' | 'boxes'>[] =
        await response.json()
      const additions: Sample[] = []
      let completed = 0
      for (let i = 0; i < entries.length; i += 4) {
        const batch = await Promise.all(
          entries.slice(i, i + 4).map(async (row) => {
            const response = await fetch(folder + row.name, { signal })
            if (!response.ok) throw Error('Снимок недоступен.')
            const blob = await response.blob()
            const id = await photoKey(group, blob)
            setStatus(
              'Загрузка примеров · ' + ++completed + ' / ' + entries.length,
            )
            return { ...row, group, id, blob }
          }),
        )
        additions.push(
          ...batch.filter((row) => !samples.some((s) => s.id === row.id)),
        )
      }
      signal.throwIfAborted()
      await writeEntries('samples', additions)
      await refresh()
      setStatus('Набор готов. Можно открыть кадр или запустить обучение.')
    })
  }
  const n = (part: string) =>
    samples.filter((s) => s.split === part && s.boxes.length).length
  const negative = samples.filter(
    (s) => s.split === 'train' && !s.boxes.length,
  ).length
  const ready =
    scenario === 'corrections'
      ? n('train') >= 1 && n('valid') >= 1
      : n('train') >= 10 && n('valid') >= 2 && negative >= 1
  async function train() {
    await task(async (signal) => {
      const result = await runVision<
        Pick<
          Version,
          'layers' | 'before' | 'after' | 'train' | 'valid' | 'modelVersion'
        >
      >({ type: 'train', samples, scenario }, setStatus, signal)
      const v = {
        ...result,
        id: crypto.randomUUID(),
        group,
        date: new Date().toISOString(),
      }
      await writeEntries('versions', [v])
      await refresh()
      setVersionId(v.id)
      setPreview(null)
      setStatus(
        'Версия сохранена. Ниже показаны результаты отдельной проверки.',
      )
    })
  }
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <label className={button}>
          Открыть фото{' '}
          <input
            disabled={busy}
            aria-label="Фото для разметки или проверки"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="block max-w-56 text-xs"
            onChange={(e) => {
              const f = e.target.files?.[0]
              e.target.value = ''
              if (f) void open(f, f.name)
            }}
          />
        </label>
        {(scenario === 'corrections' ||
          group === 'local_weed|вьюнок полевой') && (
          <button
            disabled={busy || !loaded}
            className={button}
            onClick={example}
          >
            Загрузить размеченный пример ·{' '}
            {scenario === 'corrections' ? 'хлопок' : 'вьюнок'}
          </button>
        )}
        {samples.length > 0 && (
          <select
            aria-label="Сохранённый снимок"
            disabled={busy}
            value={samples.some((s) => s.id === photo?.id) ? photo!.id : ''}
            className="max-w-64 rounded-md border bg-background p-2 text-sm"
            onChange={(e) => {
              const s = samples.find((s) => s.id === e.target.value)
              if (s) void open(s.blob, s.name, s)
            }}
          >
            <option value="">Открыть сохранённый снимок</option>
            {samples.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} · {s.split === 'valid' ? 'проверка' : 'обучение'}
              </option>
            ))}
          </select>
        )}
      </div>
      {photo && (
        <div className="space-y-3 rounded-lg bg-muted/50 p-3">
          <p className="text-sm font-medium">
            {photo.name} · {photo.width} × {photo.height} ·{' '}
            {preview ? 'Результат версии' : 'Разметка'} · рамок{' '}
            {(preview ?? boxes).length}
          </p>
          <div className="relative mx-auto w-fit max-w-full">
            <img
              src={photo.url}
              alt="Снимок поля для разметки"
              className="block max-h-[55vh] w-auto max-w-full"
              draggable={false}
            />
            <svg
              className="absolute inset-0 h-full w-full touch-none"
              viewBox={'0 0 ' + photo.width + ' ' + photo.height}
              preserveAspectRatio="none"
              onPointerDown={(e) => {
                if (busy || preview || removing) return
                start.current = point(e)
                e.currentTarget.setPointerCapture(e.pointerId)
              }}
              onPointerMove={(e) => {
                if (start.current) setDraft(rect(start.current, point(e)))
              }}
              onPointerCancel={() => {
                start.current = null
                setDraft(null)
              }}
              onPointerUp={(e) => {
                if (!start.current) return
                const b = rect(start.current, point(e))
                start.current = null
                setDraft(null)
                if (b[2] - b[0] > 2 && b[3] - b[1] > 2) {
                  setBoxes((prev) => [...prev, b])
                  setChecked(false)
                }
              }}
            >
              {[...(preview ?? boxes), ...(draft ? [draft] : [])].map(
                (b, i) => (
                  <rect
                    key={i}
                    x={b[0]}
                    y={b[1]}
                    width={b[2] - b[0]}
                    height={b[3] - b[1]}
                    stroke={preview ? '#38bdf8' : '#fbbf24'}
                    strokeWidth={2}
                    vectorEffect="non-scaling-stroke"
                    fill="transparent"
                    onPointerDown={(e) => {
                      if (busy || preview || (!removing && !e.altKey)) return
                      e.stopPropagation()
                      setBoxes((prev) => prev.filter((_, j) => i !== j))
                      setChecked(false)
                    }}
                  />
                ),
              )}
            </svg>
          </div>
          {preview ? (
            <button className={button} onClick={() => setPreview(null)}>
              Вернуться к разметке
            </button>
          ) : (
            <>
              <p className="text-xs text-muted-foreground">
                Проведи от одного угла растения до другого. Чтобы удалить
                отдельную рамку, включи режим удаления и коснись растения.
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className={removing ? primary : button}
                  aria-pressed={removing}
                  disabled={busy}
                  onClick={() => {
                    setRemoving(!removing)
                    start.current = null
                    setDraft(null)
                  }}
                >
                  {removing ? 'Закончить удаление' : 'Удалять рамки касанием'}
                </button>
                {scenario === 'corrections' && (
                  <button
                    className={button}
                    disabled={busy || boxes.length > 0}
                    onClick={() => predict(false)}
                  >
                    Предложить рамки YOLO
                  </button>
                )}
                <button
                  className={button}
                  disabled={busy || !boxes.length}
                  onClick={() => {
                    setBoxes(boxes.slice(0, -1))
                    setChecked(false)
                  }}
                >
                  Убрать последнюю рамку
                </button>
                <select
                  disabled={
                    busy ||
                    (versions.length > 0 &&
                      samples.some((s) => s.id === photo.id))
                  }
                  aria-label="Назначение фото"
                  className="rounded-md border bg-background p-2 text-sm"
                  value={split}
                  onChange={(e) => {
                    setSplit(e.target.value as Sample['split'])
                    setChecked(false)
                  }}
                >
                  <option value="train">Для обучения</option>
                  <option value="valid">Для проверки</option>
                </select>
              </div>
              <label className="flex gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(e) => setChecked(e.target.checked)}
                />
                Все целевые растения на снимке размечены
              </label>
              <button
                className={button}
                disabled={busy || !checked}
                onClick={() =>
                  task(async () => {
                    await writeEntries('samples', [
                      {
                        id: photo.id,
                        group,
                        name: photo.name,
                        blob: photo.blob,
                        boxes,
                        split,
                      },
                    ])
                    await refresh()
                    setChecked(false)
                    setStatus('Разметка сохранена.')
                  })
                }
              >
                Сохранить разметку
              </button>
            </>
          )}
        </div>
      )}
      <p className="text-sm">
        Обучающих с растением <b>{n('train')}</b> · проверочных с растением{' '}
        <b>{n('valid')}</b> · фоновых для обучения <b>{negative}</b>
      </p>
      {!ready && (
        <p className="text-xs text-muted-foreground">
          {scenario === 'corrections'
            ? 'Для запуска нужен размеченный снимок в каждой группе.'
            : 'Для запуска нужны 10 обучающих снимков с растением, 2 проверочных и 1 фоновый.'}{' '}
          Для проверки выбери другие исходные фотографии.
        </p>
      )}
      <div className="flex gap-2">
        <button disabled={busy || !ready} className={primary} onClick={train}>
          Обучить новую версию
        </button>
        {busy && (
          <button
            className={button}
            onClick={() => controller.current?.abort()}
          >
            Остановить
          </button>
        )}
      </div>
      {status && (
        <p role="status" className="text-sm text-muted-foreground">
          {status}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {version && (
        <div className="space-y-3 border-t pt-4">
          <label className="text-sm font-semibold">
            Сохранённая версия{' '}
            <select
              className="ml-2 rounded-md border bg-background p-2 text-sm"
              value={version.id}
              onChange={(e) => {
                setVersionId(e.target.value)
                setPreview(null)
              }}
            >
              {versions.map((v) => (
                <option key={v.id} value={v.id}>
                  {new Date(v.date).toLocaleString('ru-RU')} ·{' '}
                  {v.id.slice(0, 5)}
                </option>
              ))}
            </select>
          </label>
          <p className="text-sm font-medium">
            {version.adaptation === 'original'
              ? 'На обучающих примерах исходная настройка оказалась предпочтительнее. Сохранена контрольная версия.'
              : version.adaptation === 'threshold'
                ? 'Подобран порог поиска по исправленной разметке.'
                : 'Обновлены веса слоя распознавания.'}
          </p>
          <p className="text-sm">
            Обучение на {version.train} снимках. Проверка на {version.valid}.
            Совпадение с разметкой при IoU ≥ 0,5.
          </p>
          <p className="text-sm text-muted-foreground">
            {version.after.hit === 0
              ? 'На этих проверочных снимках версия не нашла ни одного целевого растения.'
              : version.after.hit < version.before.hit ||
                  version.after.extra > version.before.extra
                ? 'Один из показателей ухудшился. Перед применением проверь версию ещё на одном поле.'
                : 'Перед применением проверь версию на фотографиях другого участка.'}
          </p>
          <table className="w-full max-w-xl text-left text-sm">
            <thead>
              <tr>
                <th>Версия</th>
                <th>Верно</th>
                <th>Лишние</th>
                <th>Пропуски</th>
              </tr>
            </thead>
            <tbody>
              {(['before', 'after'] as const).map((k) => (
                <tr key={k} className="border-t">
                  <td className="py-2">
                    {k === 'before' ? 'Исходная' : 'Дообученная'}
                  </td>
                  <td>{version[k].hit}</td>
                  <td>{version[k].extra}</td>
                  <td>{version[k].missed}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <button
            className={button}
            disabled={busy || !photo}
            onClick={() => predict(true)}
          >
            Проверить открытую фотографию новой версией
          </button>
          <a
            href={'/inspection?version=' + encodeURIComponent(version.id)}
            className={button}
          >
            Применить версию в анализе поля
          </a>
          <button
            className={button}
            type="button"
            onClick={() => {
              const url = URL.createObjectURL(
                new Blob([JSON.stringify(version, null, 2)], {
                  type: 'application/json',
                }),
              )
              const a = document.createElement('a')
              a.href = url
              a.download = 'agro-field-' + version.id.slice(0, 8) + '.json'
              a.click()
              setTimeout(() => URL.revokeObjectURL(url), 1000)
            }}
          >
            Скачать параметры версии
          </button>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        Браузерная версия обновляет веса оценки кандидатов. Геометрия рамок и
        извлечение признаков остаются фиксированными. Размеченные примеры
        адаптированы по CC BY 4.0.{' '}
        <a
          className="underline"
          href={
            scenario === 'corrections'
              ? 'https://data.mendeley.com/datasets/sx2tphzvcw/1'
              : 'https://zenodo.org/records/6697343'
          }
        >
          {scenario === 'corrections'
            ? 'Das и соавторы'
            : 'Krestenitis и соавторы, CoFly-WeedDB'}
        </a>
        .
      </p>
    </div>
  )
}
