// Lo que se muestra de una empresa que no es del perfil de quien mira (30/12/2026, docs/PERFILES.md «De quién es cada empresa»):
// datos básicos y de quién es. Ni montos, ni teléfonos o mails, ni actividad. El servidor manda solo esto (alcance.ts) y la
// pantalla marca con un candado las demás columnas.
export const EMPRESA_RESUMEN = ['name', 'domain', 'website', 'city', 'state', 'country', 'industry', 'razon_social', 'marcas', 'cuit', 'grupo', 'tipo_de_relacion', 'lifecyclestage', 'unidades_de_negocio',
  'unidad_finnegans', 'estado_cliente', 'fecha_ultima_compra', 'owner_id', 'createdate', 'hs_object_id'] as const;
