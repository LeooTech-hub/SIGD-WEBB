# Diseño: contraste y efectos de Administración

## Intención

Hacer legibles y previsibles todas las pantallas bajo `/administracion`, corrigiendo el choque entre los estilos globales azul oscuro y el tema claro institucional.

## Objetivos y límites

- Usar superficies claras, texto oscuro, bordes visibles y estados con contraste suficiente en filtros, tablas, tarjetas, botones, alertas y diálogos.
- Mantener la identidad institucional azul, con acento dorado discreto; reservar colores semánticos para estados y mensajes.
- Usar hover, foco y transiciones que ayuden a identificar la interacción sin velos blancos, brillos excesivos ni desplazamientos que oculten contenido.
- Limitar el rediseño visual al módulo de Administración; no cambiar navegación global, comportamiento, permisos ni contenido de datos.

## Enfoques considerados

1. Corregir solo Gestión de Usuarios: es el cambio más pequeño, pero deja el mismo conflicto visual en las otras pantallas administrativas.
2. Normalizar todas las pantallas de Administración con estilos compartidos y acotados al módulo: cubre el alcance elegido y corrige la causa sin alterar los otros módulos. **Enfoque elegido.**

## Propuesta y decisiones

Marcar las páginas administrativas con un ámbito visual compartido y normalizar dentro de ese ámbito fondos, tipografía, filas de tablas, formularios, estados, acciones, foco y diálogos. Retirar la influencia de las reglas oscuras heredadas en esos componentes y conservar el tema del resto de la aplicación. La propuesta toma como referencia las capturas adjuntas: fondo de página gris muy claro, paneles blancos, títulos azul marino, texto secundario legible y botones azules sólidos o neutros según su acción.

## Restricciones

No alterar lógica de negocio, datos, permisos, rutas, autenticación ni estilos de páginas fuera de `/administracion`. El resultado debe seguir respondiendo a teclado y movimiento reducido.

## A cargo de implementación

El cambio puede usar las clases utilitarias existentes y CSS de alcance administrativo; no requiere nuevas dependencias ni componentes de negocio.
