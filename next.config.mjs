/** @type {import('next').NextConfig} */
const nextConfig = {
  async headers() {
    return [
      '/vision/field-v1.onnx',
      '/vision/potato-v2.onnx',
      '/vision/cotton-v2.onnx',
    ].map((source) => ({
      source,
      headers: [
        { key: 'Cache-Control', value: 'public, max-age=31536000, immutable' },
      ],
    }))
  },
  images: {
    unoptimized: true,
  },
}

export default nextConfig
