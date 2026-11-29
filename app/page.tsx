'use client'

import Link from 'next/link'
import { PageHeader } from '@/components/page-header'
import { clearAnalyses, useAnalyses } from '@/lib/store'

function formatDate(iso: string) {
  try {
    return new Date(iso).toLocaleString('ru-RU', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    })
  } catch {
    return iso
  }
}

function StatCard({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-semibold text-foreground">{value}</p>
      {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
    </div>
  )
}

export default function DashboardPage() {
  const { records, ready } = useAnalyses()

  const totalWeeds = records.reduce((sum, r) => sum + r.weeds, 0)
  const withWeeds = records.filter((r) => r.weeds > 0)
  const avgConfidence = withWeeds.length
    ? Math.round(withWeeds.reduce((sum, r) => sum + r.avgConfidence, 0) / withWeeds.length)
    : 0
  const strong = records.reduce((sum, r) => sum + r.high, 0)

  const recent = records.slice(0, 10).reverse() // от старых к новым для графика
  const maxWeeds = Math.max(1, ...recent.map((r) => r.weeds))

  return (
    <main>
      <PageHeader
        title="Обзор поля"
        description="Снимки и результаты анализа, сохранённые в этом браузере."
        actions={
          <Link
            href="/inspection"
            className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"
          >
            Анализировать фото
          </Link>
        }
      />

      <div className="space-y-6 p-6 lg:p-8">
        {!ready ? (
          <p className="text-sm text-muted-foreground">Загрузка…</p>
        ) : records.length === 0 ? (
          <div className="rounded-xl border border-border bg-card p-8 text-center">
            <p className="text-sm font-medium text-foreground">Пока нет обработанных снимков</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Открой фотографию поля или запусти пример. После анализа здесь появятся число находок и история проверок.
            </p>
            <Link
              href="/inspection"
              className="mt-4 inline-block rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"
            >
              Открыть анализ снимка
            </Link>
          </div>
        ) : (
          <>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard label="Снимков обработано" value={String(records.length)} />
              <StatCard label="Рамок найдено" value={String(totalWeeds)} hint="Все кандидаты, отмеченные моделью" />
              <StatCard
                label="Средняя уверенность"
                value={withWeeds.length ? `${avgConfidence}%` : '—'}
                hint="По снимкам с находками"
              />
              <StatCard
                label="Уверенные находки"
                value={String(strong)}
                hint="Уверенность от 60%"
              />
            </div>

            <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
              <div className="rounded-xl border border-border bg-card p-4">
                <h2 className="text-sm font-semibold text-foreground">Рамки на последних 10 снимках</h2>
                <div className="mt-4 flex h-40 items-end gap-2">
                  {recent.map((r) => (
                    <div key={r.id} className="flex min-w-0 flex-1 flex-col items-center gap-1">
                      <span className="text-[11px] text-muted-foreground">{r.weeds}</span>
                      <div
                        className="w-full rounded-t bg-primary"
                        style={{ height: `${Math.max(4, (r.weeds / maxWeeds) * 100)}%` }}
                        title={r.fileName}
                      />
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-border bg-card p-4">
                <h2 className="text-sm font-semibold text-foreground">Недавние проверки</h2>
                <ul className="mt-3 space-y-2">
                  {records.slice(0, 5).map((r) => (
                    <li key={r.id} className="rounded-lg bg-muted px-3 py-2">
                      <p className="truncate text-xs font-medium text-foreground">{r.fileName}</p>
                      <p className="text-[11px] text-muted-foreground">
                        {formatDate(r.analyzedAt)} · рамок: {r.weeds}
                      </p>
                    </li>
                  ))}
                </ul>
                <Link href="/reports" className="mt-3 inline-block text-xs font-medium text-primary hover:underline">
                  Все отчёты
                </Link>
              </div>
            </div>

            <div className="flex items-center justify-between gap-4 text-xs text-muted-foreground">
              <p>История проверок хранится в этом браузере.</p>
              <button
                onClick={() => {
                  if (window.confirm('Удалить все сохранённые анализы из этого браузера?')) clearAnalyses()
                }}
                className="rounded-md border border-border px-3 py-1.5 font-medium text-foreground hover:bg-muted"
              >
                Очистить историю
              </button>
            </div>
          </>
        )}
      </div>
    </main>
  )
}