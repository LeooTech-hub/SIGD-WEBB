import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { Redis, type RedisOptions } from 'ioredis';

export const TTL_SESION_FIRMA_PERU_SEGUNDOS = 15 * 60;
const PREFIJO = 'sigd:docucore:firmaperu';

export interface SesionFirmaPeru {
  id: string;
  paramTokenHash: string;
  uploadTokenHash: string;
  usuarioId: string;
  expedienteId: string;
  resolucionId: string;
  documentoId: string;
  s3Bucket: string;
  s3Key: string;
  nombreArchivo: string;
  hashOriginal: string;
  cut: string;
  numeroBorrador: string;
  asunto: string;
  firmanteNombre: string;
  firmanteDni: string;
  expiraEn: string;
}

export interface FirmaPeruSessionStore {
  crear(sesion: SesionFirmaPeru, paramToken: string, ttlSegundos: number): Promise<boolean>;
  obtener(id: string): Promise<SesionFirmaPeru | null>;
  consumirParametros(id: string, paramToken: string): Promise<SesionFirmaPeru | null>;
  consumirSubida(id: string, uploadToken: string): Promise<SesionFirmaPeru | null>;
  eliminar(id: string): Promise<void>;
  disponible(): Promise<boolean>;
  cerrar(): Promise<void>;
}

function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

function compararHash(a: string, b: string): boolean {
  const izquierda = Buffer.from(a, 'hex');
  const derecha = Buffer.from(b, 'hex');
  return izquierda.length === derecha.length && timingSafeEqual(izquierda, derecha);
}

export function generarTokenFirmaPeru(): string {
  return randomBytes(32).toString('base64url');
}

export class RedisFirmaPeruSessionStore implements FirmaPeruSessionStore {
  private readonly redis: Redis;

  constructor(url = process.env.REDIS_URL, opciones: RedisOptions = {}) {
    if (!url) throw new Error('Falta REDIS_URL para habilitar las sesiones de Firma Perú.');
    this.redis = new Redis(url, {
      maxRetriesPerRequest: 2,
      enableReadyCheck: true,
      lazyConnect: true,
      ...opciones,
    });
  }

  async crear(sesion: SesionFirmaPeru, paramToken: string, ttlSegundos: number): Promise<boolean> {
    const sesionKey = this.claveSesion(sesion.id);
    const paramKey = this.claveParametros(paramToken);
    const resultado = await this.redis.eval(
      `if redis.call('EXISTS', KEYS[1]) == 1 or redis.call('EXISTS', KEYS[2]) == 1 then
         return 0
       end
       redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[2])
       redis.call('SET', KEYS[2], ARGV[3], 'EX', ARGV[2])
       return 1`,
      2,
      sesionKey,
      paramKey,
      JSON.stringify(sesion),
      String(ttlSegundos),
      sesion.id,
    );
    return Number(resultado) === 1;
  }

  async obtener(id: string): Promise<SesionFirmaPeru | null> {
    const raw = await this.redis.get(this.claveSesion(id));
    return raw ? this.parsear(raw) : null;
  }

  async consumirParametros(id: string, paramToken: string): Promise<SesionFirmaPeru | null> {
    const idSesion = await this.redis.getdel(this.claveParametros(paramToken));
    if (idSesion !== id) return null;
    const sesion = await this.obtener(id);
    return sesion && compararHash(sesion.paramTokenHash, hashToken(paramToken)) ? sesion : null;
  }

  async consumirSubida(id: string, uploadToken: string): Promise<SesionFirmaPeru | null> {
    const raw = await this.redis.eval(
      `local valor = redis.call('GET', KEYS[1])
       if not valor then return nil end
       local sesion = cjson.decode(valor)
       if sesion.uploadTokenHash ~= ARGV[1] then return false end
       redis.call('DEL', KEYS[1])
       return valor`,
      1,
      this.claveSesion(id),
      hashToken(uploadToken),
    );
    if (typeof raw !== 'string') return null;
    const sesion = this.parsear(raw);
    if (!sesion || !compararHash(sesion.uploadTokenHash, hashToken(uploadToken))) return null;
    return sesion;
  }

  async eliminar(id: string): Promise<void> {
    const sesion = await this.obtener(id);
    if (sesion) {
      await this.redis.del(this.claveSesion(id), this.claveParametros(sesion.paramTokenHash, true));
    } else {
      await this.redis.del(this.claveSesion(id));
    }
  }

  async disponible(): Promise<boolean> {
    try {
      if (this.redis.status === 'wait') await this.redis.connect();
      return (await this.redis.ping()) === 'PONG';
    } catch {
      return false;
    }
  }

  async cerrar(): Promise<void> {
    if (this.redis.status !== 'end') await this.redis.quit();
  }

  private claveSesion(id: string): string {
    return `${PREFIJO}:sesion:${id}`;
  }

  private claveParametros(token: string, yaHash = false): string {
    const hash = yaHash ? token : hashToken(token);
    return `${PREFIJO}:param:${hash}`;
  }

  private parsear(raw: string): SesionFirmaPeru | null {
    try {
      return JSON.parse(raw) as SesionFirmaPeru;
    } catch {
      return null;
    }
  }
}

export class InMemoryFirmaPeruSessionStore implements FirmaPeruSessionStore {
  private readonly sesiones = new Map<string, { sesion: SesionFirmaPeru; expira: number }>();
  private readonly parametros = new Map<string, string>();

  async crear(sesion: SesionFirmaPeru, paramToken: string, ttlSegundos: number): Promise<boolean> {
    const paramHash = hashToken(paramToken);
    if (this.sesiones.has(sesion.id) || this.parametros.has(paramHash)) return false;
    this.sesiones.set(sesion.id, { sesion, expira: Date.now() + ttlSegundos * 1000 });
    this.parametros.set(paramHash, sesion.id);
    return true;
  }

  async obtener(id: string): Promise<SesionFirmaPeru | null> {
    const registro = this.sesiones.get(id);
    if (!registro) return null;
    if (registro.expira <= Date.now()) {
      await this.eliminar(id);
      return null;
    }
    return registro.sesion;
  }

  async consumirParametros(id: string, paramToken: string): Promise<SesionFirmaPeru | null> {
    const hash = hashToken(paramToken);
    const idGuardado = this.parametros.get(hash);
    this.parametros.delete(hash);
    if (idGuardado !== id) return null;
    const sesion = await this.obtener(id);
    return sesion && compararHash(sesion.paramTokenHash, hash) ? sesion : null;
  }

  async consumirSubida(id: string, uploadToken: string): Promise<SesionFirmaPeru | null> {
    const sesion = await this.obtener(id);
    if (!sesion || !compararHash(sesion.uploadTokenHash, hashToken(uploadToken))) return null;
    await this.eliminar(id);
    return sesion;
  }

  async eliminar(id: string): Promise<void> {
    const registro = this.sesiones.get(id);
    if (registro) this.parametros.delete(registro.sesion.paramTokenHash);
    this.sesiones.delete(id);
  }

  async disponible(): Promise<boolean> {
    return true;
  }

  async cerrar(): Promise<void> {
    this.sesiones.clear();
    this.parametros.clear();
  }
}
