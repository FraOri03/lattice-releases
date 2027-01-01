import { ALL_FORMATS, AudioBufferSink, BlobSource, CanvasSink, CustomSource, Input } from 'mediabunny'
import type { FileBytes } from '@/lib/storage/fileBytes'

/** What reads films and sounds, by itself: fetched the first time there is one to read (`probe.ts`, `reading`). */

export { AudioBufferSink, CanvasSink }
export const openMedia = (file: FileBytes): Input =>
  new Input({
    source: file instanceof Blob ? new BlobSource(file) : new CustomSource({ getSize: () => file.size, read: (start, end) => file.read(start, end), prefetchProfile: 'fileSystem' }),
    formats: ALL_FORMATS,
  })
