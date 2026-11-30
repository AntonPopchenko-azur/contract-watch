import { matchMinimalProxy } from './minimal-proxy.js';
import { data, address, MAX_CODE_BYTES } from './validate.js';
import { SLOTS } from './snapshot.js';
import { slotDetails } from './report.js';
import { fail } from './errors.js';

export const PATH_LIMITS = Object.freeze({ visits: 16, responseBytes: 8 * 1024 * 1024,
  reportBytes: 128 * 1024, codeBytes: MAX_CODE_BYTES, headerBytes: 16 * 1024 });
export const ZERO_ADDRESS = `0x${'0'.repeat(40)}`;

export function visitLimit(value) {
  if (typeof value !== 'string' || !/^(?:[1-9]|1[0-6])$/.test(value)) fail('PATH_VISITS');
  return Number(value);
}

// One ordered evidence walk, never an execution-path resolver. Even agreeing
// sources are ambiguous: slot contents cannot establish which code uses them.
export function pathSelection(code, target, rawSlots) {
  code = data(code); target = address(target);
  const minimal = matchMinimalProxy(code, target), slots = {}, sources = [];
  for (const [name, position] of Object.entries(SLOTS)) {
    slots[name] = { position, ...slotDetails(data(rawSlots[name], 32)) };
  }
  if (minimal.status === 'matched') sources.push({ kind: 'minimal-runtime',
    address: minimal.delegateTarget.address, field: 'code', firstByte: 10, lastByte: 29 });
  if (slots.implementation.status === 'address') sources.push({ kind: 'implementation-slot',
    address: slots.implementation.address, position: SLOTS.implementation, raw: slots.implementation.raw });
  if (slots.beacon.status === 'address') sources.push({ kind: 'beacon-slot',
    beacon: slots.beacon.address, position: SLOTS.beacon, raw: slots.beacon.raw });
  let reason;
  if (code === '0x') reason = 'empty-code';
  else if (Object.values(slots).some(slot => slot.status === 'noncanonical')) reason = 'noncanonical-slot';
  else if (sources.length > 1) reason = 'ambiguous-sources';
  else if (sources.length === 0) reason = 'no-supported-target';
  return { minimal, slots, sources, reason: reason ?? null };
}

export function pathBudget(visits) {
  const maxRequests = 7 + 5 * visitLimit(String(visits));
  let requests = 0, responseBytes = 0, codeBytes = 0;
  return {
    beforeRequest() {
      if (requests >= maxRequests) fail('PATH_REQUESTS');
      requests++;
    },
    receiveBytes(count) {
      responseBytes += count;
      if (responseBytes > PATH_LIMITS.responseBytes) fail('PATH_BYTES');
    },
    receiveCode(count) {
      codeBytes += count;
      if (count > PATH_LIMITS.codeBytes || codeBytes > visits * PATH_LIMITS.codeBytes) fail('PATH_CODE');
    },
    snapshot: () => ({ requests, responseBytes, codeBytes })
  };
}
