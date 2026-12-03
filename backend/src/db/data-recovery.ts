import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';

/** SQL históricos inmutables: se conservan sus rutas, bytes y entradas del ledger. */
export const RECUPERACIONES_DATOS: Readonly<Record<string, string>> = Object.freeze({
  '36_sigd_usuarios_ficticios.sql': '00515d0a7d8ca35c1d915c3022e30f93b2e092e97974ce7b4a105f96a9d82028',
  '37_sigd_credenciales_ficticias_hash.sql': 'b0f147ed086a769ceee21901e33f405ec1ccc069b3b8e9dd340f9a539940d084',
});

export function esRecuperacionDatos(nombre: string): boolean {
  return Object.hasOwn(RECUPERACIONES_DATOS, nombre);
}

export function verificarSqlRecuperacion(nombre: string, contenido: string): void {
  if (esRecuperacionDatos(nombre) && createHash('sha256').update(contenido).digest('hex') !== RECUPERACIONES_DATOS[nombre]) {
    throw new Error(`Error de Integridad DDL: recuperación histórica alterada: ${nombre}`);
  }
}

// Identidades del procedimiento histórico; no se crean cuentas ni se almacenan claves aquí.
const CUENTAS = [
  ['superadmin', 'superadmin@sigd.local', 'superadmin'],
  ['12345678', 'aeiou@iestpsuiza.edu.pe', '99000002'],
  ['73546984', 'piero.b@iestpsuiza.edu.pe', '99000003'],
  ['74851201', 'leonadoxd12@iestpsuiza.edu.pe', '99000004'],
  ['76787978', 'pruebita.mesap@iestpsuiza.edu.pe', '99000005'],
  ['DEMO26001', 'demo.director.general@iestpsuiza.edu.pe', '99000006'],
  ['DEMO26002', 'demo.asistente.direccion@iestpsuiza.edu.pe', '99000007'],
  ['DEMO26003', 'demo.tesorero@iestpsuiza.edu.pe', '99000008'],
  ['DEMO26004', 'demo.cajero@iestpsuiza.edu.pe', '99000009'],
  ['DEMO26005', 'demo.jefe.mesapartes@iestpsuiza.edu.pe', '99000010'],
  ['DEMO26006', 'demo.asistente.mesapartes@iestpsuiza.edu.pe', '99000011'],
  ['DEMO26007', 'demo.secretario.academico@iestpsuiza.edu.pe', '99000012'],
  ['DEMO26008', 'demo.asistente.academico@iestpsuiza.edu.pe', '99000013'],
  ['SIGDTESTADMIN001', 'sigd.admin.pruebas@iestpsuiza.edu.pe', '99000014'],
] as const;

/** Solo se invoca tras selección explícita; el lock impide cambiar cuentas durante la recuperación. */
export async function validarEntornoRecuperacion(cliente: Pick<PoolClient, 'query'>): Promise<void> {
  await cliente.query('LOCK TABLE sigd_auth.cuenta_usuario IN EXCLUSIVE MODE');
  const { rows } = await cliente.query<{ usuario: string; correo: string }>(
    'SELECT usuario, correo FROM sigd_auth.cuenta_usuario',
  );
  if (rows.length !== CUENTAS.length || !CUENTAS.every(([antes, correo, despues]) =>
    rows.some((cuenta) => cuenta.correo === correo && (cuenta.usuario === antes || cuenta.usuario === despues)))) {
    throw new Error('Recuperación rechazada: requiere exclusivamente las 14 identidades del procedimiento histórico. No se modificaron cuentas.');
  }
}

/** La confirmación se valida antes de abrir conexiones. No hay activación por entorno. */
export function opcionesRecuperacion(argumentos: readonly string[]): { recuperacionDatos?: 'cuentas-ficticias' } {
  if (argumentos.some((arg) => !['--apply', '--recover-data=cuentas-ficticias', '--confirm-recovery'].includes(arg))) {
    throw new Error('Argumento de migración desconocido. No se abrió ninguna conexión.');
  }
  const seleccion = argumentos.filter((arg) => arg.startsWith('--recover-data'));
  const confirmaciones = argumentos.filter((arg) => arg === '--confirm-recovery');
  if (seleccion.length === 0 && confirmaciones.length === 0) return {};
  if (seleccion.length !== 1 || seleccion[0] !== '--recover-data=cuentas-ficticias'
    || confirmaciones.length !== 1 || !argumentos.includes('--apply')) {
    throw new Error('Recuperación requiere --apply --recover-data=cuentas-ficticias --confirm-recovery.');
  }
  return { recuperacionDatos: 'cuentas-ficticias' };
}
