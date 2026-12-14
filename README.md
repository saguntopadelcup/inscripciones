# Sagunto Padel Cup — Inscripciones 3.ª prueba

Aplicación privada para gestionar las inscripciones de parejas de Sagunto Padel
Cup. Está construida con HTML, CSS y JavaScript vanilla. Supabase proporciona
autenticación, base de datos PostgreSQL, almacenamiento y funciones de servidor.

## Estado de esta entrega

Incluye:

- Formulario público responsive para inscribir parejas.
- Validación de datos de los dos jugadores.
- Verificación individual de las direcciones de correo mediante códigos OTP.
- Registro de inscripciones en Supabase.
- Envío de confirmaciones individuales por correo mediante Resend.
- Interfaz de acceso y panel privado de administración.
- Gestión de categorías y reservas de comida.
- Políticas de seguridad RLS y funciones Edge de Supabase.

## Requisitos

- Node.js 20 o superior.
- Proyecto Supabase.
- Cuenta de Resend.
- Dominio o dirección de remitente verificada en Resend.
- Supabase CLI para desplegar las funciones.

## Instalación local

```bash
npm install
cp .env.example .env
```

Completar en `.env` exclusivamente:

```env
VITE_SUPABASE_URL=https://TU-PROJECT-REF.supabase.co
VITE_SUPABASE_ANON_KEY=TU_CLAVE_ANON_PUBLICA
```

Iniciar el entorno:

```bash
npm run dev
```

Para generar la versión de producción:

```bash
npm run build
```

Publicar el contenido de `dist/` en un hosting estático compatible con Vite.

## Configuración de Supabase

1. Crear o utilizar el proyecto Supabase correspondiente a esta aplicación
   privada.
2. Comprobar el esquema remoto antes de ejecutar migraciones.
3. Aplicar las migraciones necesarias en el proyecto correcto.
4. Crear el usuario administrador desde Supabase Auth.
5. Copiar su UUID y ejecutar:

```sql
insert into public.admin_users(user_id)
values ('UUID-DEL-USUARIO-ADMIN');
```

No existe registro público de administradores. El acceso al panel requiere
autenticación y pertenencia a `admin_users`.

La clave `service_role` solo puede utilizarse en el servidor. Nunca debe
incluirse en el frontend ni en variables `VITE_`.

## Configuración de correo electrónico

El único proveedor de correo utilizado es Resend.

Configurar los siguientes secretos en Supabase Edge Functions:

```bash
supabase secrets set RESEND_API_KEY="TU_CLAVE_RESEND"
supabase secrets set RESEND_FROM_EMAIL="Sagunto Padel Cup <inscripciones@TU-DOMINIO-VERIFICADO>"
supabase secrets set EMAIL_VERIFICATION_SECRET="TU_SECRETO_ALEATORIO_LARGO"
```

Supabase proporciona las variables de entorno de servidor necesarias para
acceder al proyecto. Si alguna función requiere `SUPABASE_ANON_KEY`, debe
configurarse también como secreto.

### Comportamiento de las notificaciones

- Cada jugador recibe su propio correo.
- No se incluyen las direcciones de correo del otro participante.
- La confirmación se envía después de guardar correctamente la inscripción.
- Un error de envío no debe eliminar una inscripción ya registrada.
- Las notificaciones fallidas deben conservarse para permitir su revisión y
  reintento.

El remitente debe pertenecer a un dominio verificado en Resend y tener
correctamente configurados los registros SPF y DKIM.

## Funciones Edge

Funciones de esta versión:

- `create-registration`: valida y registra la inscripción.
- `send-notification`: envía las confirmaciones individuales.
- `send-email-verification`: genera y envía los códigos OTP.
- `verify-email-verification`: comprueba los códigos y su validez.

Despliegue en el proyecto privado:

```bash
supabase functions deploy send-email-verification --project-ref TU_PROJECT_REF --no-verify-jwt
supabase functions deploy verify-email-verification --project-ref TU_PROJECT_REF --no-verify-jwt
supabase functions deploy create-registration --project-ref TU_PROJECT_REF --no-verify-jwt
supabase functions deploy send-notification --project-ref TU_PROJECT_REF
```

Sustituir `TU_PROJECT_REF` por la referencia del proyecto privado
correspondiente.

## Seguridad y privacidad

Antes de abrir las inscripciones:

- Comprobar las políticas RLS de todas las tablas.
- Revisar los permisos de las funciones Edge.
- Mantener las claves privadas exclusivamente en el servidor.
- Incorporar protección contra spam y abuso de los endpoints públicos.
- Revisar la política de privacidad y los consentimientos.
- Comprobar los permisos de acceso al panel administrativo.
- Probar los procesos de inscripción y notificación con datos ficticios.

La autorización para utilizar imágenes debe gestionarse separadamente de la
inscripción y conforme a la política de privacidad definitiva.

## Estructura del proyecto

- `index.html`: formulario público.
- `privacy.html`: información de privacidad.
- `admin/`: acceso y panel de administración.
- `assets/`: recursos gráficos.
- `css/`: variables y estilos.
- `js/`: conexión con Supabase y lógica del frontend.
- `supabase/migrations/`: migraciones SQL.
- `supabase/functions/`: funciones Edge.

## Consideraciones

- La aplicación de inscripciones es independiente de la web pública de Sagunto
  Padel Cup.
- Los datos de la prueba se vinculan mediante el identificador del evento.
- Las inscripciones no se cobran online.
- El pago se realiza presencialmente según las condiciones de la organización.
- Las confirmaciones por correo no sustituyen la comprobación administrativa de
  una inscripción.
- No deben utilizarse datos reales hasta completar las pruebas de seguridad y
  funcionamiento.
