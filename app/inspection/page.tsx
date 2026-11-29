'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { PageHeader } from '@/components/page-header'
import { DetectionViewer } from '@/components/vision/detection-viewer'
import { ResultsPanel } from '@/components/vision/results-panel'
import { UploadButton } from '@/components/upload-button'
import { mapYoloToDetections, type YoloResponse } from '@/lib/data'
import {
  runVision,
  writeEntries,
  savedVersions,
  versionName,
  type Sample,
  type Version,
} from '@/lib/browser-vision'
import { buildRecord, saveAnalysis } from '@/lib/store'

const button =
  'rounded-md border border-border px-3 py-2 text-sm font-medium hover:bg-muted disabled:opacity-45'
export default function InspectionPage() {
  const router = useRouter()
  const [ready, setReady] = useState(false)
  const [model, setModel] = useState('field-v1')
  const [versions, setVersions] = useState<Version[]>([])
  const adapter = versions.find((v) => v.id === model)
  const modelLabel = adapter
    ? versionName(adapter)
    : model === 'potato-v2'
      ? 'Картофель'
      : model === 'cotton-v2'
        ? 'Хлопок'
        : 'Полевая'
  const [file, setFile] = useState<File | null>(null),
    [url, setUrl] = useState('')
  const [result, setResult] = useState<YoloResponse | null>(null),
    [active, setActive] = useState<string | null>(null)
  const [status, setStatus] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false)
  const [conf, setConf] = useState(0.25),
    [device, setDevice] = useState(true)
  const controller = useRef<AbortController | null>(null)
  useEffect(() => {
    setReady(true)
    setDevice(
      typeof OffscreenCanvas !== 'undefined' && typeof Worker !== 'undefined',
    )
    const selectedVersion = new URLSearchParams(window.location.search).get(
      'version',
    )
    savedVersions()
      .then((rows) => {
        setVersions(rows)
        if (rows.some((v) => v.id === selectedVersion))
          setModel(selectedVersion!)
      })
      .catch(() => {})
    if (new URLSearchParams(window.location.search).get('model') === 'potato')
      setModel('potato-v2')
    if (new URLSearchParams(window.location.search).get('model') === 'cotton')
      setModel('cotton-v2')
    return () => controller.current?.abort()
  }, [])
  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url)
    },
    [url],
  )
  async function analyze(selected: File, local = device, threshold = conf) {
    controller.current?.abort()
    const c = new AbortController()
    controller.current = c
    setFile(selected)
    setUrl(URL.createObjectURL(selected))
    setResult(null)
    setActive(null)
    setError('')
    setBusy(true)
    setStatus('Чтение снимка…')
    let timeout: ReturnType<typeof setTimeout> | undefined
    try {
      const photo = await createImageBitmap(selected)
      const { width, height } = photo
      const scale = Math.min(1, 400 / Math.max(width, height))
      const thumb = document.createElement('canvas')
      thumb.width = Math.max(1, Math.round(width * scale))
      thumb.height = Math.max(1, Math.round(height * scale))
      thumb.getContext('2d')?.drawImage(photo, 0, 0, thumb.width, thumb.height)
      const thumbnail = thumb.toDataURL('image/jpeg', 0.65)
      photo.close()
      c.signal.throwIfAborted()
      if (width * height > 45_000_000)
        throw Error('Выбери участок до 45 мегапикселей.')
      let data: YoloResponse, engine: string
      if (local || model !== 'field-v1' || Math.max(width, height) > 1500) {
        engine = 'На устройстве'
        data = await runVision<YoloResponse>(
          {
            type: 'inspect',
            file: selected,
            conf: threshold,
            tile: true,
            model: adapter ? 'field-v1' : model,
            layers: adapter?.layers,
          },
          setStatus,
          c.signal,
        )
      } else {
        engine = 'На сервере'
        setStatus(
          'Сервер обрабатывает снимок. Первый запрос может занять около минуты.',
        )
        timeout = setTimeout(() => c.abort('timeout'), 100000)
        const body = new FormData()
        body.append('image', selected)
        body.append('conf', String(threshold))
        const res = await fetch('https://agro-drone-backend.onrender.com/', {
          method: 'POST',
          body,
          signal: c.signal,
        })
        const content = await res.json().catch(() => null)
        if (
          !res.ok ||
          !Array.isArray(content?.detections) ||
          !content?.image_size
        )
          throw Error(
            content?.error ||
              'Сервер не ответил. Выбери обработку на устройстве и повтори.',
          )
        data = content
      }
      c.signal.throwIfAborted()
      setResult(data)
      setStatus(
        engine +
          ' · ' +
          modelLabel +
          ' · порог ' +
          Math.round(threshold * 100) +
          '% · ' +
          'плиток: ' +
          (data.tiles ?? 1),
      )
      const record = buildRecord(
        selected.name,
        data.image_size.width,
        data.image_size.height,
        mapYoloToDetections(data),
        { model: modelLabel, threshold, engine, tiles: data.tiles ?? 1 },
      )
      record.thumbnail = thumbnail
      if (!saveAnalysis(record))
        setStatus(
          (previous) =>
            previous +
            ' · История браузера заполнена, результат виден только здесь.',
        )
    } catch (cause) {
      if (controller.current !== c) return
      setStatus(c.signal.aborted ? 'Анализ остановлен.' : '')
      if (c.signal.reason === 'timeout')
        setError(
          'Сервер не успел ответить. Включи обработку на устройстве и повтори.',
        )
      else if (!c.signal.aborted)
        setError(
          cause instanceof Error
            ? cause.message
            : 'Не удалось прочитать снимок.',
        )
    } finally {
      clearTimeout(timeout)
      if (controller.current === c) setBusy(false)
    }
  }
  async function sample() {
    setError('')
    try {
      const potato = model === 'potato-v2'
      const r = await fetch(
        potato ? '/vision/potato-example.jpg' : '/vision/field-example.jpg',
      )
      if (!r.ok) throw Error('Не удалось загрузить пример.')
      await analyze(
        new File(
          [await r.blob()],
          potato ? 'Картофельное поле.jpg' : 'Хлопковое поле.jpg',
          { type: 'image/jpeg' },
        ),
      )
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось открыть пример.')
    }
  }
  async function review() {
    if (!file || !result) return
    try {
      const draft: Sample = {
        id: 'inspection-review',
        group: 'inspection-review',
        name: file.name,
        blob: file,
        split: 'train',
        boxes: result.detections.map(({ box: b }) => [
          b.x_min,
          b.y_min,
          b.x_max,
          b.y_max,
        ]),
      }
      await writeEntries('samples', [draft])
      router.push('/fine-tuning?review=1')
    } catch {
      setError('Не удалось сохранить черновик в браузере.')
    }
  }
  const detections = result ? mapYoloToDetections(result) : []
  return (
    <main>
      <PageHeader
        title="Анализ снимка"
        description="Загрузи фото поля и проверь каждую находку на исходном изображении."
        actions={<UploadButton onFileSelected={(f) => void analyze(f)} />}
      />
      <div className="space-y-4 p-5 lg:p-8">
        <div className="flex flex-wrap items-center gap-3 rounded-xl border bg-card p-4">
          <button disabled={busy || !ready} className={button} onClick={sample}>
            Анализировать пример поля
          </button>
          <label className="flex items-center gap-2 text-sm">
            Модель{' '}
            <select
              aria-label="Модель поля"
              disabled={busy}
              className="rounded-md border bg-background p-2"
              value={model}
              onChange={(e) => setModel(e.target.value)}
            >
              <option value="field-v1">Полевая</option>
              <option value="cotton-v2">Хлопок · меньше рамок</option>
              <option value="potato-v2">Картофель · опытная</option>
              {versions.length > 0 && (
                <optgroup label="Мои версии">
                  {versions.map((v) => (
                    <option value={v.id} key={v.id}>
                      {versionName(v)}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </label>
          <label className="flex items-center gap-2 text-sm">
            Режим поиска
            <select
              disabled={busy}
              className="rounded-md border bg-background px-2 py-2"
              value={conf}
              onChange={(e) => setConf(Number(e.target.value))}
            >
              <option value="0.15">Больше кандидатов · 15%</option>
              <option value="0.25">Стандартный · 25%</option>
              <option value="0.45">Строгий · 45%</option>
            </select>
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={device}
              disabled={busy}
              onChange={(e) => setDevice(e.target.checked)}
            />
            На моём устройстве
          </label>
          {busy ? (
            <button
              className={button}
              onClick={() => controller.current?.abort()}
            >
              Остановить анализ
            </button>
          ) : (
            file && (
              <button className={button} onClick={() => analyze(file)}>
                Повторить анализ
              </button>
            )
          )}
        </div>
        <p className="text-xs text-muted-foreground" role="status">
          {status || 'Большие снимки обрабатываются по плиткам на устройстве.'}
        </p>
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
          <DetectionViewer
            active={active}
            onHover={setActive}
            detections={detections}
            title={file?.name ?? 'Снимок поля'}
            subtitle={
              result
                ? result.image_size.width +
                  ' × ' +
                  result.image_size.height +
                  ' px'
                : ''
            }
            loading={busy}
            imageSrc={url || undefined}
          />
          <ResultsPanel
            active={active}
            onHover={setActive}
            detections={detections}
            loading={busy}
            error={error}
            hasAnalysis={!!result}
          />
        </div>
        {result && (
          <button className={button} onClick={review}>
            Передать снимок и рамки в дообучение
          </button>
        )}
        <p className="text-xs text-muted-foreground">
          Демонстрационные снимки по CC BY 4.0. Картофель —{' '}
          <a
            className="underline"
            href="https://data.mendeley.com/datasets/xbmktnnsmb/2"
          >
            Alok Kumar Maurya
          </a>
          . Хлопок кадрирован.{' '}
          <a
            className="underline"
            href="https://data.mendeley.com/datasets/sx2tphzvcw/1"
          >
            Das и соавторы · CC BY 4.0
          </a>
        </p>
      </div>
    </main>
  )
}
