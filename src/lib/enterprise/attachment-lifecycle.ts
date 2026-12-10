export type AttachmentPhase = 'empty' | 'selected' | 'validating' | 'processing' | 'saving' | 'ready' | 'failed' | 'removing' | 'canceled'
export interface AttachmentState {
  id: number
  phase: AttachmentPhase
  name: string
}
export const initialAttachments: AttachmentState = { id: 0, phase: 'empty', name: '' }

/** Only the current operation may publish a result or persist an attachment. */
export class AttachmentLifecycle {
  private sequence = 0
  private active?: { id: number; controller: AbortController }

  constructor(private publish: (state: AttachmentState) => void) {}

  begin(phase: 'selected' | 'removing', name: string) {
    this.invalidate()
    const id = ++this.sequence
    const controller = new AbortController()
    this.active = { id, controller }
    this.publish({ id, phase, name })
    return { id, signal: controller.signal }
  }

  current(id: number) { return this.active?.id === id }

  step(id: number, phase: AttachmentPhase, name: string) {
    if (!this.current(id)) return false
    this.publish({ id, phase, name })
    if (['empty', 'ready', 'failed', 'canceled'].includes(phase)) this.invalidate()
    return true
  }

  invalidate() {
    this.active?.controller.abort()
    this.active = undefined
  }
}
