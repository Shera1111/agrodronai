'use client'

import Link from 'next/link'
import { PageHeader } from '@/components/page-header'
import { useAnalyses, type AnalysisRecord } from '@/lib/store'

type Cell = string | number

// Разделитель точка с запятой: так CSV корректно открывается в Excel с русскими настройками.
function csvCell(value: Cell): string {
  const raw=String(value)
  const s=typeof value==='string' && /^[\s]*[=+@-]/.test(raw) ? "'"+raw : raw
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

function downloadCsv(fileName: string, rows: Cell[][]) {
  const text = '\uFEFF' + rows.map((r) => r.map(csvCell).join(';')).join('\r\n')
  const blob = new Blob([text], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

function formatDate(iso: string) {
  try {
    return new Date(iso).toLocaleString('ru-RU', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
  } catch {
    return iso
  }
}

function exportSummary(records: AnalysisRecord[]) {
  downloadCsv('agro-drone-reports.csv', [
    ['Date', 'File', 'Width px', 'Height px', 'Weeds', 'Max confidence %', 'Average confidence %','Model','Confidence threshold %','Engine','Tiles'],
    ...records.map((r) => [
      r.analyzedAt,
      r.fileName,
      r.width,
      r.height,
      r.weeds,
      r.maxConfidence,
      r.avgConfidence,
      r.settings?.model??'',r.settings?Math.round(r.settings.threshold*100):'',r.settings?.engine??'',r.settings?.tiles??'',
    ]),
  ])
}

function exportDetections(records: AnalysisRecord[]) {
  const rows: Cell[][] = [['File', 'Date', 'x_min px', 'y_min px', 'x_max px', 'y_max px', 'Confidence %']]
  for (const r of records) {
    for (const d of r.detections) {
      rows.push([
        r.fileName,
        r.analyzedAt,
        Math.round((d.box.left / 100) * r.width),
        Math.round((d.box.top / 100) * r.height),
        Math.round(((d.box.left + d.box.width) / 100) * r.width),
        Math.round(((d.box.top + d.box.height) / 100) * r.height),
        d.confidence,
      ])
    }
  }
  downloadCsv('agro-drone-detections.csv', rows)
}

export default function ReportsPage() {
  const { records, ready } = useAnalyses()

  return (
    <main>
      <PageHeader
        title="Отчёты"
        description="Проверки, сохранённые в этом браузере."
        actions={
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => exportSummary(records)}
              disabled={records.length === 0}
              className="rounded-lg border border-border px-4 py-2 text-sm font-medium text-foreground hover:bg-muted disabled:opacity-50"
            >
              Скачать сводку (CSV)
            </button>
            <button
              onClick={() => exportDetections(records)}
              disabled={records.length === 0}
              className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
            >
              Скачать рамки (CSV)
            </button>
          </div>
        }
      />

      <div className="p-6 lg:p-8">
        {!ready ? (
          <p className="text-sm text-muted-foreground">Загрузка…</p>
        ) : records.length === 0 ? (
          <div className="rounded-xl border border-border bg-card p-8 text-center">
            <p className="text-sm font-medium text-foreground">Пока нет отчётов</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Обработай снимок, чтобы сохранить настройки модели и результат.
            </p>
            <Link
              href="/inspection"
              className="mt-4 inline-block rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"
            >
              Открыть анализ снимка
            </Link>
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-border bg-card">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead className="border-b border-border bg-muted text-xs text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 font-medium">Дата</th>
                  <th className="px-4 py-3 font-medium">Снимок и модель</th>
                  <th className="px-4 py-3 font-medium">Размер</th>
                  <th className="px-4 py-3 font-medium">Рамки</th>
                  <th className="px-4 py-3 font-medium">Макс. уверенность</th>
                  <th className="px-4 py-3 font-medium">Результат</th>
                </tr>
              </thead>
              <tbody>
                {records.map((r) => (
                  <tr key={r.id} className="border-b border-border last:border-0">
                    <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">{formatDate(r.analyzedAt)}</td>
                    <td className="max-w-[260px] truncate px-4 py-3 font-medium text-foreground" title={r.fileName}>
                      {r.fileName}
                      {r.settings&&<p className="mt-1 text-xs font-normal text-muted-foreground">{r.settings.model} · {Math.round(r.settings.threshold*100)}% · плиток {r.settings.tiles}</p>}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">
                      {r.width}×{r.height}
                    </td>
                    <td className="px-4 py-3 text-foreground">{r.weeds}</td>
                    <td className="px-4 py-3 text-foreground">{r.weeds ? `${r.maxConfidence}%` : '—'}</td>
                    <td className="px-4 py-3">
                      <span
                        className={
                          r.weeds
                            ? 'rounded-full border border-warning/30 bg-warning/15 px-2 py-0.5 text-[11px] font-medium text-warning-foreground'
                            : 'rounded-full border border-border bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground'
                        }
                      >
                        {r.weeds ? 'Есть находки' : 'Нет находок'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-3 text-xs text-muted-foreground">
          Координаты рамок в CSV даны в пикселях исходного снимка.
        </p>
      </div>
    </main>
  )
}