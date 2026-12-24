export class RelayError extends Error {
  constructor(code, message, details = undefined) {
    super(message)
    this.name = 'RelayError'
    this.code = code
    this.details = details
  }
}

export function errorPayload(err) {
  if (err instanceof RelayError) {
    return { code: err.code, message: err.message, ...(err.details !== undefined ? { details: err.details } : {}) }
  }
  return { code: 'unexpected_error', message: err && err.message ? err.message : String(err) }
}
