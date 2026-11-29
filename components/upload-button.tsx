'use client'

import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Upload } from 'lucide-react'

export function UploadButton({
  onFileSelected,
}: {
  onFileSelected: (file: File) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const pending = useRef<AbortController | null>(null)
  const [archive,setArchive]=useState(true)
  const [status, setStatus] = useState('')
  useEffect(() => () => pending.current?.abort(), [])
  async function select(file: File) {
    pending.current?.abort()
    if (
      !['image/png', 'image/jpeg', 'image/webp'].includes(file.type) ||
      !file.size ||
      file.size > 32 * 1024 * 1024
    ) {
      setStatus('Выбери JPEG, PNG или WebP до 32 МБ.')
      return
    }
    onFileSelected(file)
    if(!archive){setStatus('');return}
    if (file.size > 4 * 1024 * 1024) {
      setStatus('Файл больше 4 МБ. Доступен анализ без архивной копии.')
      return
    }
    const c = new AbortController()
    pending.current = c
    setStatus('Сохранение копии…')
    try {
      const data = new FormData()
      data.append('file', file)
      const r = await fetch('/api/blob-upload', {
        method: 'POST',
        body: data,
        signal: c.signal,
      })
      if (!r.ok) throw Error()
      setStatus('Копия снимка сохранена.')
    } catch {
      if (!c.signal.aborted)
        setStatus('Архивная копия не сохранилась. Анализ доступен.')
    }
  }
  return (
    <div className="flex flex-col gap-1">
      <input
        ref={input}
        aria-label="Выбрать снимок"
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="sr-only"
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) void select(f)
        }}
      />
      <Button onClick={() => input.current?.click()}>
        <Upload className="mr-2 h-4 w-4" />
        Загрузить фото
      </Button>
      <label className="flex items-center gap-2 text-xs text-muted-foreground"><input type="checkbox" checked={archive} onChange={e=>setArchive(e.target.checked)}/>Копия в приватном облаке (до 4 МБ)</label>
      {status && (
        <p role="status" className="max-w-64 text-xs text-muted-foreground">
          {status}
        </p>
      )}
    </div>
  )
}
