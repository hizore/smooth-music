import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { ServiceError } from './common.mjs';

export const UI_STORAGE_KEYS = Object.freeze([
  'playlists', 'liked', 'history', 'saved-albums', 'library-tracks', 'settings', 'downloads',
  'current-track-id', 'current-track', 'queue', 'queue-tracks', 'volume', 'has-played',
]);
export const UI_VALUE_LIMIT = 1_000_000;
export const UI_TOTAL_LIMIT = 5_000_000;
const allowedKeys = new Set(UI_STORAGE_KEYS);
const sensitiveNames = new Set([
  'password', 'passwd', 'pwd', 'cookie', 'cookies', 'cookiejar', 'token', 'tokens',
  'accesstoken', 'refreshtoken', 'idtoken', 'sessiontoken', 'authorization', 'authheader',
  'sapisid', 'apisid', 'sid', 'hsid', 'ssid', 'logininfo', 'clientsecret', 'secret',
]);
const reservedNames = new Set(['__proto__', 'prototype', 'constructor']);

function keyName(value) {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function sensitiveName(name) {
  const normalized = keyName(name);
  return sensitiveNames.has(normalized) || /(?:password|passwd|pwd|cookie|cookies|token|authorization|authheader|secret)$/.test(normalized)
    || /^(?:secure[13]p(?:apisid|sid)|logininfo|sapisid|apisid|sid|hsid|ssid)$/.test(normalized);
}

function containsSecretString(value) {
  return /(?:SAPISID(?:1P|3P)?HASH|Bearer)\s+\S+/i.test(value)
    || /(?:^|;\s*)(?:SAPISID|APISID|SID|HSID|SSID|LOGIN_INFO|__Secure-[13]PSID|__Secure-[13]PAPISID)=/i.test(value)
    || /[?&](?:access_token|refresh_token|id_token|token)=/i.test(value);
}

function storageError(message) { return new ServiceError(message, 400, 'UI_STORAGE_INVALID'); }

function jsonValue(value) {
  const seen = new WeakSet();
  let nodes = 0;
  function inspect(item, depth) {
    if (depth > 64 || ++nodes > 100_000) throw storageError('Данные интерфейса слишком сложные или слишком большие.');
    if (typeof item === 'string') {
      if (containsSecretString(item)) throw storageError('Пароли, cookies и токены нельзя сохранять в хранилище интерфейса.');
      return;
    }
    if (item === null || typeof item === 'boolean') return;
    if (typeof item === 'number') {
      if (!Number.isFinite(item)) throw storageError('Настройки интерфейса содержат некорректное число.');
      return;
    }
    if (!item || typeof item !== 'object') throw storageError('Настройки интерфейса должны содержать только JSON-данные.');
    if (seen.has(item)) throw storageError('Циклические данные интерфейса не поддерживаются.');
    const prototype = Object.getPrototypeOf(item);
    if (!Array.isArray(item) && prototype !== Object.prototype && prototype !== null) {
      throw storageError('Настройки интерфейса должны содержать обычные JSON-объекты.');
    }
    seen.add(item);
    if (Array.isArray(item)) {
      for (let index = 0; index < item.length; index += 1) {
        if (!Object.hasOwn(item, index)) throw storageError('Пустые элементы массива настроек не поддерживаются.');
        inspect(item[index], depth + 1);
      }
    } else {
      for (const [key, child] of Object.entries(item)) {
        if (reservedNames.has(key)) throw storageError('Недопустимое поле настроек интерфейса.');
        if (sensitiveName(key)) throw storageError('Пароли, cookies и токены нельзя сохранять в хранилище интерфейса.');
        inspect(child, depth + 1);
      }
    }
    seen.delete(item);
  }
  if (value === undefined) throw storageError('Значение настроек интерфейса должно быть JSON-данными.');
  inspect(value, 0);
  let serialized;
  try { serialized = JSON.stringify(value); }
  catch { throw storageError('Не удалось прочитать JSON-значение настроек интерфейса.'); }
  if (typeof serialized !== 'string') throw storageError('Значение настроек интерфейса должно быть JSON-данными.');
  if (Buffer.byteLength(serialized, 'utf8') > UI_VALUE_LIMIT) throw storageError('Значение настроек интерфейса превышает 1 МБ.');
  return { value: JSON.parse(serialized), bytes: Buffer.byteLength(serialized, 'utf8') };
}

function totalBytes(state) {
  return Buffer.byteLength(JSON.stringify(state), 'utf8') + 1;
}

function plainCopy(state) { return JSON.parse(JSON.stringify(state)); }

async function restrict(filename) {
  try { await fs.promises.chmod(filename, 0o600); } catch { /* Windows uses the private userData directory's ACL. */ }
}

export class UiStorage {
  constructor({ dataDir }) {
    if (typeof dataDir !== 'string' || !path.isAbsolute(dataDir)) throw storageError('Хранилище интерфейса требует личную папку приложения.');
    this.dataDir = path.resolve(dataDir);
    // This filename is fixed and never comes from renderer input.
    this.filename = path.join(this.dataDir, 'ui-storage.json');
    this.state = {};
    this.loaded = false;
    this.loadingPromise = null;
    this.writeChain = Promise.resolve();
    this.needsRecovery = false;
    this.loadError = undefined;
  }

  async load() {
    if (this.loaded) return this.getState();
    if (this.loadingPromise) return this.loadingPromise;
    this.loadingPromise = this.readFile();
    try { await this.loadingPromise; this.loaded = true; return this.getState(); }
    finally { this.loadingPromise = null; }
  }

  async readFile() {
    await fs.promises.mkdir(this.dataDir, { recursive: true, mode: 0o700 });
    try {
      await fs.promises.chmod(this.dataDir, 0o700);
    } catch { /* Keep the existing Windows userData ACL. */ }
    let raw;
    try { raw = await fs.promises.readFile(this.filename, 'utf8'); }
    catch (error) {
      if (error.code === 'ENOENT') {
        this.state = {};
        await this.persist({});
        return;
      }
      throw new ServiceError('Не удалось прочитать сохранённые данные интерфейса.', 500, 'UI_STORAGE_READ_FAILED');
    }
    try {
      if (Buffer.byteLength(raw, 'utf8') > UI_TOTAL_LIMIT) throw storageError('Файл настроек интерфейса слишком большой.');
      const parsed = JSON.parse(raw);
      if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object' || Object.getPrototypeOf(parsed) !== Object.prototype) throw storageError('Некорректный файл настроек интерфейса.');
      const next = {};
      for (const [key, value] of Object.entries(parsed)) {
        if (!allowedKeys.has(key)) { this.needsRecovery = true; continue; }
        try { next[key] = jsonValue(value).value; }
        catch { this.needsRecovery = true; }
      }
      if (totalBytes(next) > UI_TOTAL_LIMIT) throw storageError('Сохранённые настройки интерфейса слишком большие.');
      this.state = next;
      await restrict(this.filename);
      if (this.needsRecovery) this.loadError = 'Некорректные данные хранилища интерфейса сохранены отдельно; используются только безопасные настройки.';
    } catch {
      // Do not erase a user's malformed file. It is renamed to a fixed, private
      // recovery filename before the first subsequent atomic write.
      this.state = {};
      this.needsRecovery = true;
      this.loadError = 'Не удалось прочитать сохранённые данные интерфейса. Они будут сохранены отдельно при следующей записи.';
    }
  }

  getState() { return plainCopy(this.state); }

  async set(key, value) {
    if (typeof key !== 'string' || !allowedKeys.has(key)) throw storageError('Этот ключ нельзя сохранять в хранилище интерфейса.');
    if (!this.loaded) await this.load();
    const normalized = jsonValue(value);
    const next = { ...this.state, [key]: normalized.value };
    if (totalBytes(next) > UI_TOTAL_LIMIT) throw storageError('Хранилище интерфейса превышает общий предел 5 МБ.');
    this.state = next;
    const snapshot = plainCopy(next);
    const task = this.enqueuePersist(snapshot);
    await task;
  }

  enqueuePersist(snapshot) {
    const write = () => this.persist(snapshot);
    const task = this.writeChain.then(write, write);
    // A failed write must not poison later writes. The failed caller still receives an error.
    this.writeChain = task.catch(() => {});
    return task;
  }

  async persist(snapshot) {
    if (totalBytes(snapshot) > UI_TOTAL_LIMIT) throw storageError('Хранилище интерфейса превышает общий предел 5 МБ.');
    await fs.promises.mkdir(this.dataDir, { recursive: true, mode: 0o700 });
    if (this.needsRecovery) {
      const backup = `${this.filename}.invalid-${Date.now()}-${randomUUID().slice(0, 8)}`;
      try {
        await fs.promises.rename(this.filename, backup);
        await restrict(backup);
      } catch (error) {
        if (error.code !== 'ENOENT') throw new ServiceError('Не удалось сохранить прежние некорректные настройки отдельно.', 500, 'UI_STORAGE_WRITE_FAILED');
      }
      this.needsRecovery = false;
      this.loadError = undefined;
    }
    const temporary = `${this.filename}.${process.pid}.${randomUUID()}.tmp`;
    let handle;
    try {
      handle = await fs.promises.open(temporary, 'wx', 0o600);
      await handle.writeFile(`${JSON.stringify(snapshot)}\n`, 'utf8');
      await handle.sync();
      await handle.close();
      handle = null;
      await restrict(temporary);
      await fs.promises.rename(temporary, this.filename);
      await restrict(this.filename);
      if (process.platform !== 'win32') {
        let directory;
        try { directory = await fs.promises.open(this.dataDir, 'r'); await directory.sync(); } catch { /* Directory fsync is optional on some filesystems. */ }
        finally { await directory?.close(); }
      }
    } catch (error) {
      if (handle) await handle.close().catch(() => {});
      await fs.promises.rm(temporary, { force: true }).catch(() => {});
      throw new ServiceError('Не удалось сохранить данные интерфейса в личной папке приложения.', 500, 'UI_STORAGE_WRITE_FAILED');
    }
  }

  async flush() { await this.writeChain; }
}
