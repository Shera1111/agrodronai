import Link from 'next/link'
import { PageHeader } from '@/components/page-header'
import data from '@/public/vision/benchmarks.json'

const notes = [
  'Три проверочных кадра показывают, как меняются ложные рамки после исправлений агронома.',
  'Класс разметки объединяет сорняки картофельного поля. Ниже указаны результаты первой адаптации.',
  'Один целевой вид на хлопковом поле в Греции. При пороге 25% дообученная версия пропустила все 16 растений на восьми тестовых кадрах.',
]
const authors = [
  ['Das и соавторы', 'https://data.mendeley.com/datasets/sx2tphzvcw/1'],
  ['Alok Kumar Maurya', 'https://data.mendeley.com/datasets/xbmktnnsmb/2'],
  ['Krestenitis и соавторы', 'https://zenodo.org/records/6697343'],
]
function Table({ rows }: { rows: { name: string; counts: number[] }[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full max-w-2xl text-left text-sm">
        <thead className="text-muted-foreground">
          <tr>
            {['Версия', 'Верно', 'Лишние', 'Пропуски'].map((s) => (
              <th className="py-2 pr-3" key={s}>
                {s}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr className="border-t" key={r.name}>
              <td className="py-2 pr-3 font-medium">{r.name}</td>
              {r.counts.map((v, i) => (
                <td key={i}>{v}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
export default function Experiments() {
  return (
    <main>
      <PageHeader
        title="Проверка моделей"
        description="Сравнение предсказаний с опубликованной разметкой. Порог уверенности 25%, совпадение рамок при IoU ≥ 0,5."
      />
      <div className="mx-auto max-w-5xl space-y-5 p-5 lg:p-8">
        <section className="space-y-3 rounded-xl border bg-card p-5">
          <h2 className="text-xl font-semibold">
            Картофель · расширенное обучение
          </h2>
          <p className="text-sm">
            85 фрагментов из 22 исходных снимков для обучения, 28 эпох. Отдельно
            проверены серии разных лет. Фотографии культуры взяты из Potato Weed
            Dataset. Высота и способ съёмки не подтверждены.
          </p>
          {(['test', 'external'] as const).map((part) => (
            <div key={part}>
              <h3 className="mt-4 font-semibold">
                {part === 'test'
                  ? 'Серия 2024 · 30 кадров, 397 сорняков'
                  : 'Серия 2025 · 15 кадров, 123 сорняка'}
              </h3>
              <Table
                rows={(['original', 'previous', 'expanded'] as const).map(
                  (k, i) => {
                    const m = data.potato.versions[k][part]
                    return {
                      name: [
                        'Общая полевая',
                        'Первое дообучение',
                        'Расширенное',
                      ][i],
                      counts: [m.matched, m.extra, m.missed],
                    }
                  },
                )}
              />
            </div>
          ))}
          <p className="text-sm text-muted-foreground">
            В серии 2024 выросло число верных находок и уменьшилось число
            ложных. В серии 2025 расширенная модель ставит меньше рамок и
            пропускает больше сорняков.{' '}
            <a className="underline" href={authors[1][1]}>
              Данные Alok Kumar Maurya
            </a>
            .
          </p>
          <Link
            href="/inspection?model=potato"
            className="inline-block text-sm font-medium text-primary underline"
          >
            Проверить опытную картофельную модель на снимке
          </Link>
        </section>
        {data.experiments.map((e, i) => (
          <section
            key={e.key}
            className="space-y-3 rounded-xl border bg-card p-5"
          >
            <h2 className="text-lg font-semibold">
              {e.title} · {e.frames} проверочных кадров
            </h2>
            <p className="text-sm">{notes[i]}</p>
            <Table
              rows={[
                { name: 'Исходная', counts: e.before },
                { name: 'После дообучения', counts: e.after },
              ]}
            />
            <div className="grid gap-3 sm:grid-cols-2">
              {(['before', 'after'] as const).map((side, j) => (
                <figure key={side}>
                  <figcaption className="mb-1 text-sm font-semibold">
                    {j ? 'После' : 'До'} · один и тот же кадр
                  </figcaption>
                  <img
                    src={'/vision/' + e.key + '_' + side + '.jpg'}
                    alt={e.title + ' · ' + (j ? 'после' : 'до')}
                    loading="lazy"
                    className="w-full rounded-md"
                  />
                </figure>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">
              Зелёный — совпадение, оранжевый — лишняя рамка, розовый — пропуск.
              Разметка добавлена к снимкам.{' '}
              <a href={authors[i][1]} className="underline">
                {authors[i][0]} · CC BY 4.0
              </a>
              .
            </p>
          </section>
        ))}
        <a
          className="text-sm text-primary underline"
          href="/vision/benchmarks.json"
          download
        >
          Скачать результаты проверки в JSON
        </a>
      </div>
    </main>
  )
}
