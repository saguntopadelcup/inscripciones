# Sagunto Padel Cup — Inscripciones 3.ª prueba

Aplicación de inscripción de parejas y administración privada construida con HTML, CSS y JavaScript vanilla. Supabase proporciona persistencia, autenticación, PostgreSQL y seguridad RLS.

## Estado de esta entrega

Incluye el formulario responsive, validación cliente, interfaz de acceso y panel privado, migración SQL inicial y dos Supabase Edge Functions (alta y notificaciones). Las conexiones reales requieren configurar un proyecto Supabase y los secretos de proveedores. No se simulan envíos cuando faltan credenciales.

## Requisitos

- Node.js 20+
- Proyecto Supabase
- Cuenta Resend para email
- Cuenta Meta WhatsApp Business Platform y plantilla aprobada para WhatsApp

## Instalación local

```bash
npm install
cp .env.example .env
# Completar VITE_SUPABASE_URL y VITE_SUPABASE_ANON_KEY
npm run dev
```

Vite sirve el sitio localmente. Para desplegar, ejecutar `npm run build` y publicar `dist/` en un hosting estático compatible con Vite. Las funciones Edge se despliegan en Supabase.

## Configuración de Supabase

1. Crear un proyecto Supabase.
2. Ejecutar `supabase/migrations/0001_initial.sql` en SQL Editor o mediante Supabase CLI.
3. Crear el usuario administrador desde Supabase Auth (Dashboard > Authentication > Users).
4. Copiar el UUID de ese usuario y ejecutar, sustituyendo el UUID:

```sql
insert into public.admin_users(user_id)
values ('UUID-DEL-USUARIO-ADMIN');
```

No se ofrece registro público de administradores. La aplicación comprueba la pertenencia a `admin_users` después del login. La tabla no concede permisos de escritura al navegador.

5. Copiar `.env.example` a `.env` y completar exclusivamente las dos variables `VITE_` con la URL del proyecto y la clave anon/public.
6. Configurar secretos de las Edge Functions (no ponerlos en el frontend):

```bash
supabase secrets set SUPABASE_URL="https://YOUR_PROJECT.supabase.co"
supabase secrets set SUPABASE_SERVICE_ROLE_KEY="YOUR_SERVICE_ROLE_KEY"
supabase secrets set SUPABASE_ANON_KEY="YOUR_SUPABASE_ANON_KEY"
supabase secrets set RESEND_API_KEY="YOUR_RESEND_KEY"
supabase secrets set RESEND_FROM_EMAIL="Sagunto Padel Cup <inscripciones@tu-dominio-verificado.es>"
supabase secrets set WHATSAPP_ACCESS_TOKEN="YOUR_META_TOKEN"
supabase secrets set WHATSAPP_PHONE_NUMBER_ID="YOUR_PHONE_NUMBER_ID"
supabase secrets set WHATSAPP_TEMPLATE_NAME="spc_confirmacion_inscripcion"
supabase secrets set WHATSAPP_TEMPLATE_LANGUAGE="es"
```

7. Desplegar funciones:

```bash
supabase functions deploy create-registration --no-verify-jwt
supabase functions deploy send-notification
```

La función `create-registration` es pública para permitir inscripciones sin cuenta. Valida el contenido y escribe con la clave de servicio en el servidor. Antes de abrir al público se recomienda añadir CAPTCHA/Turnstile y rate limiting en el proveedor de hosting o gateway.

## Configuración de WhatsApp

Crear y conseguir aprobación de una plantilla de utilidad en WhatsApp Manager. La función espera una plantilla con siete variables en el cuerpo, en este orden:

1. Código de inscripción
2. Nombres de la pareja
3. Categoría
4. Número de jugadores comensales
5. Número de acompañantes
6. Fecha
7. Club y ubicación

El texto y los placeholders deben coincidir exactamente con la plantilla aprobada en Meta. Configurar el consentimiento para mensajes de gestión en el flujo de inscripción y conservar evidencia de ese permiso. Verificar las políticas vigentes de Meta antes de activar envíos.

## Notas importantes antes de producción

- Completar y revisar legalmente `privacy.html`: base jurídica, conservación, destinatarios/encargados, transferencias, derechos y procedimiento de ejercicio.
- Revisar la redacción y el alcance de la autorización de imagen con asesoría jurídica. La autorización promocional es opcional; una negativa no bloquea la inscripción.
- Configurar dominio verificado en Resend y SPF/DKIM.
- Configurar webhooks de Meta para reflejar estados `delivered` y errores posteriores. Esta primera versión registra aceptación por proveedor (`sent`), no confirma entrega final.
- Añadir protección anti-spam y límites de frecuencia al endpoint público antes de anunciar el enlace.
- Revisar que el teléfono se normalice a formato internacional E.164 para WhatsApp. En esta versión se envía el número eliminando caracteres no numéricos; conviene validar prefijo del país.
- Añadir proceso de retirada de consentimiento y eliminación/anonimización conforme a la política definitiva.
- Realizar pruebas de seguridad y de permisos con cuentas no administradoras antes de cargar datos reales.

## Estructura

- `index.html`: formulario público.
- `privacy.html`: información inicial de privacidad, pendiente de revisión.
- `admin/`: login y panel privado.
- `css/`: tokens, estilos base, formulario y administración.
- `js/`: conexión Supabase y lógica cliente.
- `supabase/migrations/`: esquema y RLS.
- `supabase/functions/`: alta pública y notificaciones.

## Límites conocidos de esta primera versión

- El panel implementa lectura y edición de categoría y reservas de comida; la edición completa de datos personales, anulación y reenvío manual de notificaciones quedan para una siguiente iteración.
- No existe todavía interfaz de configuración dinámica de evento: los datos de esta prueba están definidos en el frontend y la función de alta consulta el evento por slug.
- Los estados de entrega de correo/WhatsApp requieren webhooks de los proveedores.
- No se ha ejecutado un despliegue contra un proyecto Supabase real porque no se han proporcionado credenciales.
