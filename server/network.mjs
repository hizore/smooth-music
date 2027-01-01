import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';

const execFileAsync = promisify(execFile);
let proxyCache;
let proxyCheckedAt = 0;
let undiciModule;
const agents = new Map();

function normalizeProxy(value) {
  if (!value || typeof value !== 'string') return null;
  let candidate = value.trim();
  const selection = candidate.match(/(?:^|;)https?=([^;]+)/i);
  if (selection) candidate = selection[1];
  if (!candidate) return null;
  if (!/^[a-z]+:\/\//i.test(candidate)) candidate = `http://${candidate}`;
  try {
    const url = new URL(candidate);
    return ['http:', 'https:'].includes(url.protocol) ? url.href : null;
  } catch { return null; }
}

export async function getSystemProxy({ refresh = false } = {}) {
  if (!refresh && Date.now() - proxyCheckedAt < 60_000) return proxyCache;
  let result = normalizeProxy(process.env.SMOOTH_PROXY || process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy || process.env.ALL_PROXY || process.env.all_proxy);
  if (!result && process.platform === 'win32' && process.env.SMOOTH_USE_SYSTEM_PROXY !== 'false') {
    try {
      const key = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';
      const [enabled, server] = await Promise.all([
        execFileAsync('reg.exe', ['query', key, '/v', 'ProxyEnable'], { windowsHide: true, timeout: 3000 }),
        execFileAsync('reg.exe', ['query', key, '/v', 'ProxyServer'], { windowsHide: true, timeout: 3000 }),
      ]);
      if (/ProxyEnable\s+REG_DWORD\s+0x1\b/i.test(enabled.stdout)) {
        const value = server.stdout.match(/ProxyServer\s+REG_\S+\s+(.+)/i)?.[1];
        result = normalizeProxy(value);
      }
    } catch { /* No enabled system HTTP proxy. Direct native fetch is used. */ }
  }
  proxyCache = result;
  proxyCheckedAt = Date.now();
  return result;
}

function bypassesProxy(url) {
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (['localhost', '127.0.0.1', '::1', '0.0.0.0'].includes(hostname)) return true;
  const entries = (process.env.NO_PROXY || process.env.no_proxy || '').split(',').map(value => value.trim().toLowerCase()).filter(Boolean);
  return entries.some(entry => {
    if (entry === '*') return true;
    const domain = entry.replace(/^\./, '').split(':')[0];
    return hostname === domain || hostname.endsWith(`.${domain}`);
  });
}

function abortError() { return new DOMException('The request was aborted.', 'AbortError'); }

// Fallback for a minimal installation without the optional undici dependency.
// HTTPS is always end-to-end TLS: a CONNECT proxy sees the hostname, never account contents.
function nativeProxyFetch(url, init, proxyUrl) {
  return new Promise((resolve, reject) => {
    if (url.protocol !== 'https:' || new URL(proxyUrl).protocol !== 'http:') {
      reject(new Error('This proxy type requires the undici transport. Set SMOOTH_PROXY to an HTTP proxy URL.')); return;
    }
    const proxy = new URL(proxyUrl);
    const signal = init.signal;
    if (signal?.aborted) { reject(abortError()); return; }
    let tunnel;
    let secureSocket;
    let request;
    let settled = false;
    const abort = () => { tunnel?.destroy(); secureSocket?.destroy(); request?.destroy(); if (!settled) { settled = true; reject(abortError()); } };
    signal?.addEventListener('abort', abort, { once: true });
    const finish = () => signal?.removeEventListener('abort', abort);
    const fail = error => { if (!settled) { settled = true; reject(error); finish(); } };
    tunnel = net.createConnection({ host: proxy.hostname, port: Number(proxy.port) || 80 });
    tunnel.setTimeout(12_000, () => tunnel.destroy(new Error('Proxy connection timed out.')));
    tunnel.once('error', fail);
    tunnel.once('connect', () => {
      let authorization = '';
      if (proxy.username || proxy.password) authorization = `Proxy-Authorization: Basic ${Buffer.from(`${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`).toString('base64')}\r\n`;
      tunnel.write(`CONNECT ${url.hostname}:${Number(url.port) || 443} HTTP/1.1\r\nHost: ${url.hostname}:${Number(url.port) || 443}\r\n${authorization}Connection: keep-alive\r\n\r\n`);
      let header = Buffer.alloc(0);
      const onData = chunk => {
        header = Buffer.concat([header, chunk]);
        const end = header.indexOf('\r\n\r\n');
        if (end < 0) { if (header.length > 16_384) tunnel.destroy(new Error('Invalid CONNECT response.')); return; }
        tunnel.removeListener('data', onData);
        const status = Number(header.subarray(0, end).toString('utf8').match(/^HTTP\/\d(?:\.\d)?\s+(\d+)/)?.[1]);
        if (status !== 200) { tunnel.destroy(); fail(new Error(`Proxy CONNECT returned HTTP ${status || 0}.`)); return; }
        tunnel.setTimeout(0);
        const remainder = header.subarray(end + 4);
        if (remainder.length) tunnel.unshift(remainder);
        secureSocket = tls.connect({ socket: tunnel, servername: url.hostname, rejectUnauthorized: true, ALPNProtocols: ['http/1.1'] });
        secureSocket.once('error', fail);
        secureSocket.setTimeout(15_000, () => secureSocket.destroy(new Error('TLS connection timed out.')));
        secureSocket.once('secureConnect', () => {
          secureSocket.setTimeout(0);
          const headers = Object.fromEntries(new Headers(init.headers || {}).entries());
          request = https.request({
            hostname: url.hostname, port: Number(url.port) || 443,
            path: `${url.pathname}${url.search}`, method: init.method || 'GET',
            headers: { ...headers, Host: url.host, Connection: 'close' },
            createConnection: () => secureSocket,
          }, response => {
            const body = [204, 205, 304].includes(response.statusCode) ? null : new ReadableStream({
              start(controller) {
                response.on('data', chunk => controller.enqueue(chunk));
                response.once('end', () => { try { controller.close(); } catch {} finish(); });
                response.once('error', error => { try { controller.error(error); } catch {} finish(); });
              },
              cancel() { response.destroy(); finish(); },
            });
            settled = true;
            resolve(new Response(body, { status: response.statusCode, statusText: response.statusMessage, headers: response.headers }));
          });
          request.once('error', fail);
          if (init.body !== undefined && init.body !== null) request.write(typeof init.body === 'string' ? init.body : Buffer.from(init.body));
          request.end();
        });
      };
      tunnel.on('data', onData);
    });
  });
}

export async function proxyFetch(input, init = {}) {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
  if (!['https:', 'http:'].includes(url.protocol)) throw new Error('Only HTTP(S) network requests are allowed.');
  const proxyUrl = bypassesProxy(url) ? null : await getSystemProxy();
  if (!proxyUrl) return fetch(input, init);
  if (undiciModule === undefined) {
    try { undiciModule = await import('undici'); } catch { undiciModule = null; }
  }
  if (undiciModule?.ProxyAgent) {
    let dispatcher = agents.get(proxyUrl);
    if (!dispatcher) {
      dispatcher = new undiciModule.ProxyAgent({ uri: proxyUrl, requestTls: { rejectUnauthorized: true }, proxyTls: { rejectUnauthorized: true }, connectTimeout: 12_000 });
      agents.set(proxyUrl, dispatcher);
    }
    return undiciModule.fetch(url, { ...init, dispatcher });
  }
  return nativeProxyFetch(url, init, proxyUrl);
}
