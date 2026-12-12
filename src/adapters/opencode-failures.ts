// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import type { OutsideFailure } from '../types.js';

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : {};
}

const connectionCodes = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENOTFOUND',
  'EAI_AGAIN',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_SOCKET',
]);

export function isConnectionFailure(error: unknown): boolean {
  const exception = record(error);
  return [exception.code, record(exception.cause).code].some(
    (code) => typeof code === 'string' && connectionCodes.has(code),
  );
}

function providerCode(body: unknown): unknown {
  if (typeof body !== 'string') return;
  try {
    return record(record(JSON.parse(body)).error).code;
  } catch {
    return undefined;
  }
}

// HTTP-date also permits the obsolete RFC 850 and asctime forms. Round-trip
// through IMF-fixdate so Date.parse cannot accept prose or normalize bad dates.
function httpDate(value: string, observedAt: number): number | undefined {
  const legacy =
    /^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), (\d\d)-(\w{3})-(\d\d) (\d\d:\d\d:\d\d) GMT$/.exec(
      value,
    );
  const ascii = /^(\w{3}) (\w{3}) ([ \d]\d) (\d\d:\d\d:\d\d) (\d{4})$/.exec(
    value,
  );
  if (legacy) {
    const [, day, date, month, shortYear, time] = legacy;
    const limit = new Date(observedAt).getUTCFullYear() + 50;
    const year = limit - ((limit - Number(shortYear)) % 100);
    value = `${day.slice(0, 3)}, ${date} ${month} ${year} ${time} GMT`;
  } else if (ascii) {
    const [, day, month, date, time, year] = ascii;
    value = `${day}, ${date.replace(' ', '0')} ${month} ${year} ${time} GMT`;
  }
  const instant = Date.parse(value);
  if (Number.isFinite(instant) && new Date(instant).toUTCString() === value)
    return instant;
}

function retryTime(headers: unknown, observedAt: number): number | undefined {
  const entries = Object.entries(record(headers));
  for (const [name, unit] of [
    ['retry-after-ms', 1],
    ['retry-after', 1000],
  ] as const) {
    const raw = entries.find(([key]) => key.toLowerCase() === name)?.[1];
    if (typeof raw !== 'string') continue;
    const value = raw.trim();
    if (/^\d+$/.test(value)) {
      const instant = observedAt + Number(value) * unit;
      if (Number.isSafeInteger(instant)) return instant;
    } else if (name === 'retry-after') {
      return httpDate(value, observedAt);
    }
  }
}

/** Only a root session's native provider error can supply response evidence. */
export function providerFailure(
  error: unknown,
  observedAt: number,
): OutsideFailure | undefined {
  const { name, data } = record(error);
  if (name === 'ProviderAuthError') return { kind: 'authentication' };
  if (name !== 'APIError') return;

  const { statusCode, responseBody, responseHeaders, metadata } = record(data);
  const code = providerCode(responseBody);
  const transport = record(metadata).code;
  const auth = statusCode === 401;
  const limited = statusCode === 429 || code === 'insufficient_quota';
  const unavailable =
    (typeof statusCode === 'number' &&
      [500, 502, 503, 504, 529].includes(statusCode)) ||
    code === 'server_is_overloaded' ||
    code === 'server_error' ||
    transport === 'ECONNRESET' ||
    transport === 'ProviderHeaderTimeoutError';
  if (Number(auth) + Number(limited) + Number(unavailable) !== 1) return;
  if (auth) return { kind: 'authentication' };
  if (unavailable) return { kind: 'unavailable' };
  const retryAtMs = retryTime(responseHeaders, observedAt);
  return retryAtMs === undefined
    ? { kind: 'rate_limit' }
    : { kind: 'rate_limit', retryAtMs };
}
