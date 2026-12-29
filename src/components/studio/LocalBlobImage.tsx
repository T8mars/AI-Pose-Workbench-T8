import { useLayoutEffect, useRef } from 'react'

// Keep the Blob URL out of component state. Switching files clears the old
// preview before paint; closing the panel drops the URL and the file reference.
export function LocalBlobImage({ file, alt, className }: {
  file: Blob; alt: string; className?: string
}) {
  const ref = useRef<HTMLImageElement>(null)
  useLayoutEffect(() => {
    const img = ref.current
    if (!img) return
    const src = URL.createObjectURL(file)
    img.src = src
    return () => {
      img.removeAttribute('src')
      URL.revokeObjectURL(src)
    }
  }, [file])
  return <img ref={ref} alt={alt} className={className} />
}
