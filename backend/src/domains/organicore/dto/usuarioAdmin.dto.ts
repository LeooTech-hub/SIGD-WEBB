import { z } from 'zod';

const DOMINIO_INSTITUCIONAL = '@iestpsuiza.edu.pe';
const uuid = (mensaje: string) => z.string().uuid(mensaje);

export const estadoUsuarioSchema = z.enum(['ACTIVO', 'INACTIVO', 'BLOQUEADO']);
export const tipoDocumentoIdentidadSchema = z.enum(['DNI', 'CE', 'PASAPORTE']);
export const alcancePermisoSchema = z.enum(['PERSONAL', 'AREA', 'SUBAREAS', 'GLOBAL']);

const listaRolesSchema = z.array(uuid('El ID del rol no es válido')).max(20).transform((roles) => [...new Set(roles)]);

export const telefonoInstitucionalSchema = z
  .string()
  .trim()
  .max(20, 'El teléfono no puede superar los 20 caracteres')
  .refine(
    (valor) => valor === '' || (/^[0-9+\-\s()]{6,20}$/.test(valor) && !valor.includes('@')),
    { message: 'Ingrese un número telefónico válido (solo dígitos, +, -, espacios o paréntesis).' },
  );

export const correoInstitucionalSchema = z
  .string()
  .trim()
  .email('El correo electrónico no tiene un formato válido')
  .refine((correo) => correo.toLowerCase().endsWith(DOMINIO_INSTITUCIONAL), {
    message: 'El correo debe pertenecer al dominio institucional @iestpsuiza.edu.pe',
  });

export const passwordSeguraSchema = z
  .string()
  .min(8, 'La contraseña debe tener al menos 8 caracteres')
  .max(128, 'La contraseña no debe superar los 128 caracteres')
  .refine((valor) => /[A-Z]/.test(valor) && /[a-z]/.test(valor) && /[0-9]/.test(valor), {
    message: 'La contraseña debe incluir al menos una mayúscula, una minúscula y un número.',
  });

function validarNumeroDocumentoPorTipo(
  tipoDocumento: z.infer<typeof tipoDocumentoIdentidadSchema>,
  numeroDocumento: string,
  contexto: z.RefinementCtx,
): void {
  const valor = numeroDocumento.trim();
  if (tipoDocumento === 'DNI' && !/^[0-9]{8}$/.test(valor)) {
    contexto.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['numeroDocumento'],
      message: 'El DNI debe contener exactamente 8 dígitos numéricos.',
    });
  } else if (tipoDocumento === 'CE' && !/^[A-Za-z0-9]{9,12}$/.test(valor)) {
    contexto.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['numeroDocumento'],
      message: 'El Carné de Extranjería debe tener entre 9 y 12 caracteres alfanuméricos.',
    });
  } else if (tipoDocumento === 'PASAPORTE' && !/^[A-Za-z0-9]{6,12}$/.test(valor)) {
    contexto.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['numeroDocumento'],
      message: 'El Pasaporte debe tener entre 6 y 12 caracteres alfanuméricos.',
    });
  }
}

export const listarUsuariosQuerySchema = z
  .object({
    busqueda: z.string().trim().max(150).optional(),
    areaId: uuid('El ID del área no es válido').optional(),
    rolId: uuid('El ID del rol no es válido').optional(),
    estado: estadoUsuarioSchema.optional(),
    pagina: z.coerce.number().int().positive().default(1),
    limite: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();

export const crearUsuarioAdminSchema = z
  .object({
    tipo: z.enum(['NATURAL', 'JURIDICA']).default('NATURAL'),
    tipoDocumento: tipoDocumentoIdentidadSchema.default('DNI'),
    numeroDocumento: z.string().trim().min(6, 'El número de documento es obligatorio').max(20),
    nombres: z.string().trim().min(2, 'Ingrese los nombres').max(120),
    apellidos: z.string().trim().min(2, 'Ingrese los apellidos').max(120),
    telefono: telefonoInstitucionalSchema.optional().nullable(),
    correo: correoInstitucionalSchema,
    passwordInicial: passwordSeguraSchema,
    requiereCambioPassword: z.boolean().default(false),
    areaId: uuid('El ID del área no es válido'),
    cargoId: uuid('El ID del cargo no es válido'),
    rolId: uuid('El ID del rol no es válido').optional(),
    rolIds: listaRolesSchema.optional(),
    alcance: alcancePermisoSchema.optional(),
  })
  .strict()
  .superRefine((datos, contexto) => {
    validarNumeroDocumentoPorTipo(datos.tipoDocumento, datos.numeroDocumento, contexto);
  });

const actualizarUsuarioAdminBaseSchema = z
  .object({
    nombres: z.string().trim().min(2).max(120).optional(),
    apellidos: z.string().trim().min(2).max(120).optional(),
    telefono: telefonoInstitucionalSchema.optional().nullable(),
    correo: correoInstitucionalSchema.optional(),
    areaId: uuid('El ID del área no es válido').optional(),
    cargoId: uuid('El ID del cargo no es válido').optional(),
    rolId: uuid('El ID del rol no es válido').optional(),
    rolesAgregar: listaRolesSchema.optional(),
    rolesQuitar: listaRolesSchema.optional(),
    alcance: alcancePermisoSchema.optional(),
    requiereCambioPassword: z.boolean().optional(),
    estado: estadoUsuarioSchema.optional(),
  })
  .strict();

export const actualizarUsuarioAdminSchema = actualizarUsuarioAdminBaseSchema.refine(
  (datos) => Object.keys(datos).length > 0,
  { message: 'Debe enviar al menos un campo para actualizar' },
).superRefine((datos, contexto) => {
  const agregar = new Set([...(datos.rolesAgregar ?? []), ...(datos.rolId ? [datos.rolId] : [])]);
  for (const rolId of datos.rolesQuitar ?? []) {
    if (agregar.has(rolId)) {
      contexto.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['rolesQuitar'],
        message: 'Un rol no puede agregarse y retirarse en la misma operación',
      });
    }
  }
});

export const usuarioIdParamSchema = z
  .object({ id: uuid('El ID del usuario no es un UUID válido') })
  .strict();

export const eliminarUsuarioAdminSchema = z
  .object({
    motivo: z
      .string()
      .trim()
      .min(10, 'El motivo de eliminación debe tener al menos 10 caracteres.')
      .max(500, 'El motivo de eliminación no debe superar los 500 caracteres.'),
    reasignarAId: uuid('El ID del usuario destinatario para reasignación no es válido').optional(),
  })
  .strict();

export type EstadoUsuario = z.infer<typeof estadoUsuarioSchema>;
export type TipoDocumentoIdentidad = z.infer<typeof tipoDocumentoIdentidadSchema>;
export type AlcancePermiso = z.infer<typeof alcancePermisoSchema>;
export type ListarUsuariosQuery = z.infer<typeof listarUsuariosQuerySchema>;
export type CrearUsuarioAdminDTO = z.input<typeof crearUsuarioAdminSchema>;
export type ActualizarUsuarioAdminDTO = z.infer<typeof actualizarUsuarioAdminSchema>;
export type UsuarioIdParam = z.infer<typeof usuarioIdParamSchema>;
export type EliminarUsuarioAdminDTO = z.infer<typeof eliminarUsuarioAdminSchema>;
