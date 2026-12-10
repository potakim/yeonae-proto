/**
 * 저장 전 암호화 (AES-256-GCM).
 * 대화 본문·메모·초안·제목·출생정보처럼 유출되면 피해가 큰 값은 DB 에 넣기 전에 여기서 암호화한다.
 * 키는 환경변수(운영: 네이버클라우드 Secret Manager)로만 받는다. 코드·저장소·로그에 두지 않는다.
 *
 *   DATA_KEYS="1:<base64 32바이트>,2:<base64 32바이트>"   키 번호:키
 *   DATA_KEY_ACTIVE=2                                      새로 쓸 때 쓸 키 번호 (비우면 가장 큰 번호)
 *
 * 저장 형식: [형식 1바이트=1][키 번호 2바이트][IV 12바이트][태그 16바이트][암호문]
 * 키를 바꿀 때는 새 번호를 추가하고 ACTIVE 를 옮긴다. 옛 번호는 옛 데이터를 읽기 위해 남겨 둔다.
 * aad(어느 표·어느 행의 값인지)를 함께 묶어, 암호문을 다른 행에 옮겨 붙이면 풀리지 않게 한다.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

const FORMAT = 1;
const HEADER = 1 + 2 + 12 + 16;

export interface Keyring {
  active: number;
  keys: Map<number, Buffer>;
}

export class CryptoConfigError extends Error {}

/** 설정이 없으면 null. 형식이 틀리면 오류 (값 자체는 오류 문구에 넣지 않는다) */
export function loadKeyring(env: Record<string, string | undefined>): Keyring | null {
  const raw = (env.DATA_KEYS ?? '').trim();
  if (!raw) return null;
  const keys = new Map<number, Buffer>();
  for (const part of raw.split(',')) {
    const at = part.indexOf(':');
    const id = Number(part.slice(0, at).trim());
    const key = Buffer.from(part.slice(at + 1).trim(), 'base64');
    if (at < 1 || !Number.isInteger(id) || id < 1 || id > 65535) throw new CryptoConfigError('DATA_KEYS 의 키 번호는 1~65535 사이 정수여야 해요.');
    if (key.length !== 32) throw new CryptoConfigError(`DATA_KEYS 의 ${id}번 키는 base64 로 적은 32바이트여야 해요.`);
    if (keys.has(id)) throw new CryptoConfigError(`DATA_KEYS 에 ${id}번 키가 두 번 있어요.`);
    keys.set(id, key);
  }
  const active = env.DATA_KEY_ACTIVE ? Number(env.DATA_KEY_ACTIVE) : Math.max(...keys.keys());
  if (!keys.has(active)) throw new CryptoConfigError('DATA_KEY_ACTIVE 가 DATA_KEYS 에 없는 번호예요.');
  return { active, keys };
}

export function seal(ring: Keyring, plain: string, aad: string): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', ring.keys.get(ring.active)!, iv);
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const head = Buffer.alloc(3);
  head.writeUInt8(FORMAT, 0);
  head.writeUInt16BE(ring.active, 1);
  return Buffer.concat([head, iv, cipher.getAuthTag(), body]);
}

export function open(ring: Keyring, blob: Uint8Array, aad: string): string {
  const buf = Buffer.from(blob.buffer, blob.byteOffset, blob.byteLength);
  if (buf.length < HEADER || buf.readUInt8(0) !== FORMAT) throw new Error('암호화 형식을 알 수 없어요.');
  const key = ring.keys.get(buf.readUInt16BE(1));
  if (!key) throw new Error(`복호화 키 ${buf.readUInt16BE(1)}번이 설정에 없어요.`);
  const decipher = createDecipheriv('aes-256-gcm', key, buf.subarray(3, 15));
  decipher.setAAD(Buffer.from(aad, 'utf8'));
  decipher.setAuthTag(buf.subarray(15, 31));
  return Buffer.concat([decipher.update(buf.subarray(31)), decipher.final()]).toString('utf8');
}

/** 이 값이 어느 키로 암호화됐는지 (키 교체 진행 확인용) */
export const keyIdOf = (blob: Uint8Array): number => Buffer.from(blob.buffer, blob.byteOffset, blob.byteLength).readUInt16BE(1);

export const sealJson = (ring: Keyring, value: unknown, aad: string): Buffer => seal(ring, JSON.stringify(value), aad);
export const openJson = <T>(ring: Keyring, blob: Uint8Array, aad: string): T => JSON.parse(open(ring, blob, aad)) as T;

/* ───────────── 이용자 토큰 ───────────── */

const TOKEN_PREFIX = 'ya1_';

/** 토큰 원문은 발급할 때 한 번만 돌려주고, 서버에는 해시만 남긴다 */
export function newToken(): { token: string; hash: Buffer } {
  const token = TOKEN_PREFIX + randomBytes(32).toString('base64url');
  return { token, hash: hashToken(token) };
}

export const hashToken = (token: string): Buffer => createHash('sha256').update(token, 'utf8').digest();

export const looksLikeToken = (v: string): boolean => /^ya1_[A-Za-z0-9_-]{43}$/.test(v);
