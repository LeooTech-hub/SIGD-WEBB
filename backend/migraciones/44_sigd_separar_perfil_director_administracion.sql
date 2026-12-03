-- El perfil Director conserva firma y gestión resolutiva, pero no accede al
-- panel de Administración de plataforma.
DELETE FROM sigd_org.rol_permiso rp
 USING sigd_org.rol_sistema r,
       sigd_org.permiso_sistema p
 WHERE rp.rol_id = r.rol_id
   AND rp.permiso_id = p.permiso_id
   AND r.codigo = 'DIRECTOR'
   AND p.codigo = 'admin:acceso';
