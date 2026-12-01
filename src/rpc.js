import http from 'node:http';
import https from 'node:https';
import { WatchError, fail } from './errors.js';
import { rpcUrl, timeout, address, blockHash } from './validate.js';
import { BEACON_SELECTOR, BEACON_GAS, MAX_BEACON_RESPONSE_BYTES, MAX_BEACON_TIMEOUT_MS } from './beacon.js';
import { createCapturePolicy } from './capture-policy.js';
import { EVENTS, MAX_EVENT_RESPONSE_BYTES } from './event-logs.js';
import { parseStrictJson } from './strict-json.js';
import { rangeBounds } from './event-range-policy.js';
import { diagnosticHttp, diagnosticRemote } from './rpc-diagnostics.js';

export const MAX_RESPONSE_BYTES = 1024 * 1024;
const READ_METHODS = new Set([
  'eth_chainId', 'eth_getBlockByNumber', 'eth_getBlockByHash', 'eth_getCode', 'eth_getStorageAt'
]);

export function createRpc(endpoint, timeoutMs = 10000, policy = createCapturePolicy(), { strictJson = false, budget, diagnosticErrors = false } = {}) {
  const url = rpcUrl(endpoint);
  timeout(String(timeoutMs));
  let nextId = 0;
  const transient = new WeakMap();

  async function requestRpc(method, params, maxBytes = MAX_RESPONSE_BYTES, requestTimeout = timeoutMs, rangeLimit = false) {
    // Serialize params once; retries cannot mutate the logical read or selector.
    const encodedParams = JSON.stringify(params);
    return policy.read((limit, deadlineLimited) => attemptRpc(method, encodedParams, maxBytes, limit, deadlineLimited, rangeLimit),
      requestTimeout, error => transient.get(error));
  }

  async function attemptRpc(method, encodedParams, maxBytes, requestTimeout, deadlineLimited, rangeLimit) {
    budget?.beforeRequest(method);
    const sizeCode = method === 'eth_call' ? 'BEACON_SIZE' : method === 'eth_getLogs' ? 'EVENT_SIZE' : 'RPC_SIZE';
    const id = policy.nextId ? policy.nextId() : ++nextId;
    const payload = `{"jsonrpc":"2.0","id":${id},"method":${JSON.stringify(method)},"params":${encodedParams}}`;
    return new Promise((resolve, reject) => {
      let settled = false;
      let request;
      let timer;
      let outcome;
      const onAbort = () => {
        stop('CAPTURE_CANCELLED', false);
        request?.destroy();
      };
      const publish = () => {
        policy.signal?.removeEventListener('abort', onAbort);
        return outcome?.error ? reject(outcome.error) : resolve(outcome?.result);
      };
      const finish = (error, result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        outcome = { error, result };
        // Do not release a capture/worker while its failed request still owns a
        // transport. The close handler settles both successful and failed reads.
        if (!request || request.closed) publish();
        else if (error) request.destroy();
      };
      const stop = (code, retryable = code === 'RPC_NETWORK' || code === 'RPC_TIMEOUT') => {
        const error = new WatchError(code);
        if (retryable) transient.set(error, retryable);
        finish(error);
      };
      if (policy.signal?.aborted) { stop('CAPTURE_CANCELLED', false); return; }
      policy.signal?.addEventListener('abort', onAbort, { once: true });
      timer = setTimeout(() => stop(deadlineLimited ? 'CAPTURE_DEADLINE' : 'RPC_TIMEOUT'), Math.ceil(requestTimeout));
      try {
        request = (url.protocol === 'https:' ? https : http).request(url, {
          method: 'POST',
          agent: false,
          maxHeaderSize: 16 * 1024,
          headers: {
            'content-type': 'application/json',
            'accept': 'application/json',
            'accept-encoding': 'identity',
            'content-length': Buffer.byteLength(payload)
          }
        }, response => {
          if (response.statusCode !== 200) {
            stop(diagnosticErrors ? diagnosticHttp(response.statusCode) : 'RPC_HTTP', diagnosticErrors ? false
              : response.statusCode === 429 ? policy.rateLimit(response.rawHeaders)
                : [502, 503, 504].includes(response.statusCode)); response.destroy(); return;
          }
          const encoding = response.headers['content-encoding'];
          if (encoding && encoding !== 'identity') { stop('RPC_ENCODING'); response.destroy(); return; }
          if (Number(response.headers['content-length']) > maxBytes) {
            stop(sizeCode); response.destroy(); return;
          }
          let size = 0;
          const chunks = [];
          response.on('data', chunk => {
            if (settled) return;
            try { budget?.receiveBytes(chunk.length); }
            catch (error) { finish(error); response.destroy(); return; }
            size += chunk.length;
            if (size > maxBytes) { stop(sizeCode); response.destroy(); return; }
            chunks.push(chunk);
          });
          response.on('aborted', () => stop('RPC_NETWORK'));
          response.on('error', () => stop('RPC_NETWORK'));
          response.on('end', () => {
            if (settled) return;
            try {
              const bytes = Buffer.concat(chunks);
              const body = strictJson || diagnosticErrors || method === 'eth_getLogs'
                ? parseStrictJson(bytes, 'RPC_ENVELOPE') : JSON.parse(bytes.toString('utf8'));
              if (!body || typeof body !== 'object' || Array.isArray(body) ||
                  body.jsonrpc !== '2.0' || body.id !== id ||
                  Object.hasOwn(body, 'result') === Object.hasOwn(body, 'error') ||
                  (diagnosticErrors && Object.keys(body).some(key => !['jsonrpc', 'id', 'result', 'error'].includes(key)))) {
                stop('RPC_ENVELOPE'); return;
              }
              if (Object.hasOwn(body, 'error')) {
                if (diagnosticErrors) { stop(diagnosticRemote(body.error), false); return; }
                if (rangeLimit) {
                  const e = body.error;
                  if (!e || typeof e !== 'object' || Array.isArray(e) || !Number.isSafeInteger(e.code) ||
                      typeof e.message !== 'string' || Object.keys(e).some(k => !['code', 'message', 'data'].includes(k))) {
                    stop('RPC_ENVELOPE'); return;
                  }
                  if (e.code === -32005) { stop('RANGE_PROVIDER_LIMIT', false); return; }
                }
                stop('RPC_REMOTE'); return;
              }
              finish(null, body.result);
            } catch { stop('RPC_ENVELOPE'); }
          });
        });
        // Preserve every header pair for duplicate Retry-After detection. The
        // 16 KiB parser byte limit still bounds this list, including tiny fields.
        if (policy.retryEnabled) request.maxHeadersCount = 0;
        request.on('error', error => stop('RPC_NETWORK', !String(error.code).startsWith('HPE_')));
        request.on('close', () => {
          if (!settled) stop('RPC_NETWORK');
          else publish();
        });
        request.end(payload);
      } catch { stop('RPC_NETWORK'); }
    });
  }

  const rpc = async (method, params = []) => {
    if (!READ_METHODS.has(method)) fail('USAGE');
    return requestRpc(method, params);
  };
  // eth_call is not in the generic allowlist. This fixed operation is the only call path.
  rpc.beaconImplementation = async (target, beacon, hash) => requestRpc('eth_call', [
    { from: address(target), to: address(beacon), gas: BEACON_GAS, value: '0x0', input: BEACON_SELECTOR },
    { blockHash: blockHash(hash), requireCanonical: true }
  ], MAX_BEACON_RESPONSE_BYTES, Math.min(timeoutMs, MAX_BEACON_TIMEOUT_MS));
  // eth_getLogs is deliberately absent from the generic allowlist. One target,
  // one explicit block hash, and only these three EIP-1967 signatures.
  rpc.eip1967Logs = async (target, hash) => requestRpc('eth_getLogs', [{
    address: address(target), blockHash: blockHash(hash), topics: [EVENTS.map(event => event.topic)]
  }], MAX_EVENT_RESPONSE_BYTES);
  // Separate explicit bounded range operation. Only its validated -32005 code
  // can request subdivision; single-block events retains RPC_REMOTE unchanged.
  rpc.eip1967RangeLogs = async (target, fromBlock, toBlock) => {
    rangeBounds(fromBlock, toBlock, true);
    return requestRpc('eth_getLogs', [{ address: address(target), fromBlock, toBlock,
      topics: [EVENTS.map(event => event.topic)] }], MAX_EVENT_RESPONSE_BYTES, timeoutMs, true);
  };
  return rpc;
}
