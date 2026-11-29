/* Coordinates use source-image pixels throughout review, prediction and scoring. */
const SIDE = 640
const ANCHORS = 8400
const CHANNELS = 80
const modelVersion = 'field-v1'
let session

function overlap(a, b) {
  const area = (box) => (box[2] - box[0]) * (box[3] - box[1])
  const cross =
    Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) *
    Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]))
  return cross / Math.max(1e-8, area(a) + area(b) - cross)
}
function suppress(items, maximum = 300) {
  const kept = []
  for (const item of items.sort((a, b) => b.score - a.score)) {
    if (!kept.some((other) => overlap(item.box, other.box) > 0.5))
      kept.push(item)
    if (kept.length >= maximum) break
  }
  return kept
}
async function getSession(model = 'field-v1') {
  if (!session) {
    importScripts('/vision/runtime/ort.wasm.min.js')
    ort.env.wasm.numThreads = 1
    ort.env.wasm.wasmPaths = new URL(
      '/vision/runtime/',
      self.location.href,
    ).href
    session = await ort.InferenceSession.create('/vision/' + model + '.onnx', {
      executionProviders: ['wasm'],
    })
  }
  return session
}
async function infer(
  bitmap,
  x = 0,
  y = 0,
  width = bitmap.width,
  height = bitmap.height,
  model = 'field-v1',
) {
  const engine = await getSession(model)
  const ratio = Math.min(SIDE / width, SIDE / height)
  const w = Math.round(width * ratio),
    h = Math.round(height * ratio)
  const dx = Math.floor((SIDE - w) / 2),
    dy = Math.floor((SIDE - h) / 2)
  const canvas = new OffscreenCanvas(SIDE, SIDE)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  ctx.fillStyle = '#727272'
  ctx.fillRect(0, 0, SIDE, SIDE)
  ctx.drawImage(bitmap, x, y, width, height, dx, dy, w, h)
  const pixels = ctx.getImageData(0, 0, SIDE, SIDE).data
  const plane = SIDE * SIDE,
    input = new Float32Array(3 * plane)
  for (let i = 0; i < plane; i++) {
    input[i] = pixels[i * 4] / 255
    input[i + plane] = pixels[i * 4 + 1] / 255
    input[i + 2 * plane] = pixels[i * 4 + 2] / 255
  }
  const tensor = new ort.Tensor('float32', input, [1, 3, SIDE, SIDE])
  const output = await engine.run({ image: tensor })
  const raw = output.predictions.data,
    features = output.features.data
  const anchors = []
  const clamp = (v, limit) => Math.min(limit, Math.max(0, v))
  for (let i = 0; i < ANCHORS; i++) {
    const cx = raw[i],
      cy = raw[i + ANCHORS],
      bw = raw[i + 2 * ANCHORS],
      bh = raw[i + 3 * ANCHORS]
    const box = [
      x + clamp(((cx - bw / 2 - dx) * width) / w, width),
      y + clamp(((cy - bh / 2 - dy) * height) / h, height),
      x + clamp(((cx + bw / 2 - dx) * width) / w, width),
      y + clamp(((cy + bh / 2 - dy) * height) / h, height),
    ]
    if (box[2] - box[0] >= 1 && box[3] - box[1] >= 1)
      anchors.push({ i, box, score: raw[i + 4 * ANCHORS] })
  }
  tensor.dispose()
  // Typed arrays from CPU outputs are ordinary JS-owned buffers.
  output.predictions.dispose()
  output.features.dispose()
  return { anchors, features }
}
const scaleOf = (i) => (i < 6400 ? 0 : i < 8000 ? 1 : 2)
function vector(frame, i) {
  const v = new Float32Array(CHANNELS)
  for (let c = 0; c < CHANNELS; c++)
    v[c] = Math.max(-6, Math.min(6, frame.features[c * ANCHORS + i]))
  return v
}
const logit = (p) => Math.log(Math.max(1e-6, p) / Math.max(1e-6, 1 - p))
const sigmoid = (x) => 1 / (1 + Math.exp(-x))
function shifted(original, layer, values) {
  let s = logit(original) + layer[CHANNELS]
  for (let c = 0; c < CHANNELS; c++) s += layer[c] * values[c]
  return sigmoid(s)
}
function detections(frame, layers, threshold = 0.25) {
  const selected = []
  for (const anchor of frame.anchors) {
    let score = anchor.score
    if (layers) {
      const delta = layers[scaleOf(anchor.i)]
      let value = logit(score) + delta[CHANNELS]
      for (let c = 0; c < CHANNELS; c++)
        value +=
          delta[c] *
          Math.max(-6, Math.min(6, frame.features[c * ANCHORS + anchor.i]))
      score = sigmoid(value)
    }
    if (score >= threshold) selected.push({ box: anchor.box, score })
  }
  return suppress(selected)
}
function addExamples(frame, targets, examples) {
  const positives = new Set(),
    negatives = []
  const byTarget = targets.map(() => [])
  for (const anchor of frame.anchors) {
    let max = 0
    targets.forEach((box, index) => {
      const iou = overlap(anchor.box, box)
      max = Math.max(max, iou)
      if (iou >= 0.45) byTarget[index].push({ anchor, iou })
    })
    if (max < 0.15) negatives.push(anchor)
  }
  for (const candidates of byTarget)
    for (const row of candidates.sort((a, b) => b.iou - a.iou).slice(0, 4))
      positives.add(row.anchor)
  function store(anchor, label) {
    examples.push({
      values: vector(frame, anchor.i),
      scale: scaleOf(anchor.i),
      base: anchor.score,
      label,
    })
  }
  for (const a of positives) store(a, 1)
  negatives.sort((a, b) => b.score - a.score)
  for (const a of negatives.slice(0, Math.max(24, positives.size * 3)))
    store(a, 0)
  for (let i = 48; i < negatives.length; i += 127) store(negatives[i], 0)
}
function fit(rows) {
  const pos = rows.filter((x) => x.label).length,
    neg = rows.length - pos
  if (!pos || !neg)
    throw Error(
      'Недостаточно примеров для обучения. Добавь крупные чёткие снимки с размеченным растением и снимок фона.',
    )
  const layers = Array.from({ length: 3 }, () => Array(CHANNELS + 1).fill(0))
  for (let epoch = 0; epoch < 45; epoch++) {
    const grad = layers.map((layer) => layer.map(() => 0))
    for (const r of rows) {
      const err =
        (shifted(r.base, layers[r.scale], r.values) - r.label) *
        (r.label ? 0.45 / pos : 0.55 / neg)
      for (let c = 0; c < CHANNELS; c++) grad[r.scale][c] += err * r.values[c]
      grad[r.scale][CHANNELS] += err
    }
    for (let s = 0; s < 3; s++)
      for (let c = 0; c <= CHANNELS; c++)
        layers[s][c] -= 0.28 * (grad[s][c] + 0.018 * layers[s][c])
  }
  return layers
}
function count(found, targets, total) {
  const remaining = new Set(targets.keys())
  for (const detection of found) {
    let best = -1,
      bestIou = 0
    for (const i of remaining) {
      const value = overlap(detection.box, targets[i])
      if (value > bestIou) {
        best = i
        bestIou = value
      }
    }
    if (bestIou >= 0.5) {
      remaining.delete(best)
      total.hit++
    } else total.extra++
  }
  total.missed += remaining.size
}
async function frameFor(blob) {
  const bitmap = await createImageBitmap(blob)
  try {
    return await infer(bitmap)
  } finally {
    bitmap.close()
  }
}
const progress = (text) => postMessage({ progress: text })
async function train(samples, scenario) {
  await getSession()
  const examples = [],
    train = samples.filter((s) => s.split === 'train'),
    valid = samples.filter((s) => s.split === 'valid')
  for (const [index, s] of train.entries()) {
    progress('Обучающие снимки · ' + (index + 1) + ' / ' + train.length)
    addExamples(await frameFor(s.blob), s.boxes, examples)
  }
  const layers = fit(examples)
  const thresholds = [
    0.1, 0.15, 0.2, 0.25, 0.35, 0.45, 0.55, 0.65, 0.75, 0.82, 0.88, 0.92, 0.95,
    0.97, 0.98, 0.99, 0.995, 0.998, 0.999, 0.9998,
  ]
  const totals = thresholds.map(() => ({ hit: 0, extra: 0, missed: 0 }))
  const original = { hit: 0, extra: 0, missed: 0 }
  const biasOnly = thresholds.map(() => ({ hit: 0, extra: 0, missed: 0 }))
  for (const [index, s] of train.entries()) {
    progress('Настройка порога · ' + (index + 1) + ' / ' + train.length)
    const frame = await frameFor(s.blob)
    const basePred = detections(frame, null, Math.min(...thresholds))
    count(
      basePred.filter((p) => p.score >= 0.25),
      s.boxes,
      original,
    )
    thresholds.forEach((t, i) =>
      count(
        basePred.filter((p) => p.score >= t),
        s.boxes,
        biasOnly[i],
      ),
    )
    const predictions = detections(frame, layers, Math.min(...thresholds))
    thresholds.forEach((t, i) =>
      count(
        predictions.filter((p) => p.score >= t),
        s.boxes,
        totals[i],
      ),
    )
  }
  const quality = (m) =>
    m.hit / Math.max(1, m.hit + 0.8 * m.extra + 0.2 * m.missed)
  let best = -1,
    keepFeatures = false,
    bestScore = scenario === 'corrections' ? quality(original) : -1
  const options = scenario === 'corrections' ? [biasOnly, totals] : [totals]
  for (const option of options)
    option.forEach((m, i) => {
      if (!m.hit || (scenario === 'corrections' && m.extra > original.extra))
        return
      const score = quality(m)
      if (score > bestScore) {
        best = i
        bestScore = score
        keepFeatures = option === totals
      }
    })
  if (!keepFeatures) for (const layer of layers) layer.fill(0)
  if (best >= 0)
    for (const layer of layers)
      layer[CHANNELS] += logit(0.25) - logit(thresholds[best])
  const adaptation =
    best < 0 ? 'original' : keepFeatures ? 'features' : 'threshold'
  const before = { hit: 0, extra: 0, missed: 0 },
    after = { ...before }
  for (const [index, s] of valid.entries()) {
    progress('Проверка · ' + (index + 1) + ' / ' + valid.length)
    const frame = await frameFor(s.blob)
    count(detections(frame, null), s.boxes, before)
    count(detections(frame, layers), s.boxes, after)
  }
  return {
    layers,
    before,
    after,
    valid: valid.length,
    train: train.length,
    modelVersion,
    adaptation,
  }
}
function origins(length) {
  const end = Math.max(0, length - SIDE),
    out = []
  for (let i = 0; i < end; i += 512) out.push(i)
  out.push(end)
  return out
}
async function inspect({ file, layers, conf, tile, model = 'field-v1' }) {
  await getSession(model)
  const bitmap = await createImageBitmap(file)
  try {
    const { width, height } = bitmap
    const tiled = tile && Math.max(width, height) > 1500
    const xs = tiled ? origins(width) : [0],
      ys = tiled ? origins(height) : [0]
    const total = xs.length * ys.length
    if (total > 180)
      throw Error('Для этого устройства выбери участок до 180 плиток.')
    const all = []
    let current = 0
    for (const y of ys)
      for (const x of xs) {
        progress(
          'Анализ · ' +
            ++current +
            ' / ' +
            total +
            ' ' +
            (tiled ? 'плиток' : 'кадр'),
        )
        const frame = await infer(
          bitmap,
          x,
          y,
          tiled ? Math.min(width, SIDE) : width,
          tiled ? Math.min(height, SIDE) : height,
          model,
        )
        all.push(...detections(frame, layers, conf))
      }
    const boxes = total > 1 ? suppress(all, all.length) : all
    return {
      image_size: { width, height },
      tiles: total,
      detections_count: boxes.length,
      detections: boxes.map((d) => ({
        class_name: 'weed',
        confidence: d.score,
        box: {
          x_min: d.box[0],
          y_min: d.box[1],
          x_max: d.box[2],
          y_max: d.box[3],
        },
      })),
    }
  } finally {
    bitmap.close()
  }
}
self.onmessage = async ({ data }) => {
  try {
    progress(
      'Загрузка детектора и запуск вычислений. При первом открытии требуется около 24 МБ.',
    )
    const result =
      data.type === 'train'
        ? await train(data.samples, data.scenario)
        : await inspect(data)
    postMessage({ result })
  } catch (error) {
    postMessage({ error: error.message || String(error) })
  }
}
