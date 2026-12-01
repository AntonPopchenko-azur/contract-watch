// Opt-in classifications for provider-check only. Never inspect message/data
// text or retain a raw provider envelope in an error or report.
export function diagnosticHttp(status) {
  if (status === 401) return 'DIAG_AUTH';
  if (status === 403) return 'DIAG_FORBIDDEN';
  if (status === 429) return 'DIAG_RATE_LIMIT';
  if (status >= 500 && status <= 599) return 'DIAG_SERVER';
  return 'RPC_HTTP';
}

export function diagnosticRemote(error) {
  if (!error || typeof error !== 'object' || Array.isArray(error) ||
      !Object.hasOwn(error, 'code') || !Object.hasOwn(error, 'message') ||
      !Number.isSafeInteger(error.code) || typeof error.message !== 'string' ||
      Object.keys(error).some(key => !['code', 'message', 'data'].includes(key))) return 'RPC_ENVELOPE';
  if (error.code === -32601) return 'DIAG_METHOD_NOT_FOUND';
  if (error.code === -32001) return 'DIAG_RESOURCE_NOT_FOUND';
  if (error.code === -32602) return 'DIAG_INVALID_PARAMS';
  if (error.code === -32603) return 'DIAG_SERVER';
  return 'DIAG_REJECTED';
}
