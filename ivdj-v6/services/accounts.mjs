// SPDX-License-Identifier: MIT
import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCallback);
export const validName = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,47}$/.test(value)
  && !['constructor', 'prototype', '__proto__'].includes(value);

export async function passwordRecord(password) {
  if (typeof password !== 'string' || Buffer.byteLength(password) < 16 || Buffer.byteLength(password) > 256) {
    throw new Error('Password must be 16–256 UTF-8 bytes');
  }
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, 32);
  return { salt: salt.toString('hex'), hash: hash.toString('hex') };
}

export function loadAccounts(doc = {}) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc) || Object.keys(doc).length > 120) throw new Error('Invalid account configuration');
  const accounts = new Map();
  for (const [id, data] of Object.entries(doc)) {
    if (!validName(id) || !data || !/^[a-f0-9]{32}$/.test(data.salt) || !/^[a-f0-9]{64}$/.test(data.hash)) {
      throw new Error('Invalid account configuration');
    }
    const rooms = new Map();
    for (const [room, role] of Object.entries(data.rooms ?? {})) {
      if (!validName(room) || !['owner', 'editor', 'viewer'].includes(role) || rooms.size >= 20) {
        throw new Error('Invalid room roles');
      }
      rooms.set(room, role);
    }
    accounts.set(id, { salt: Buffer.from(data.salt, 'hex'), hash: Buffer.from(data.hash, 'hex'), rooms });
  }
  return accounts;
}

const dummySalt = randomBytes(16);
const dummyHash = randomBytes(32);

export async function checkPassword(accounts, id, password) {
  if (!validName(id) || typeof password !== 'string' || Buffer.byteLength(password) > 256) return false;
  const account = accounts.get(id);
  const actual = await scrypt(password, account?.salt ?? dummySalt, 32);
  return timingSafeEqual(actual, account?.hash ?? dummyHash) && !!account;
}
