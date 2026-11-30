# Blueprint — Historias Médicas PWA (Ortho Spine Center)

## Estado Actual del Sistema

- **Fase 1 (Datos y Migración)**: Completada y validada en PostgreSQL 16+ y Cloud SQL.
- **Fase 2 (Vertical Slice y Funcionalidad Clínica)**: Completada al 100%.
- **Fase 3 (Multi-médico, Órdenes Múltiples, Referencias e Impresión Dinámica)**: Completada, probada y en producción.
- **Compilación**: Data Connect SDK generado y build de producción verificado (`npm run firebase:compile`, `npm run build`).

---

## Stack Tecnológico Definitivo

- **Frontend**:
  - React 19, TypeScript, Vite, React Router 7.
  - Gestión de Estado y Cache: TanStack Query v5.
  - Estilos y Componentes: Tailwind CSS + sistema de diseño institucional accesible, diseño responsivo y optimizado para móvil y escritorio.
  - Iconografía: Lucide React.
  - PWA: `vite-plugin-pwa`, Workbox, manifest clínico instalable, service worker con estrategia `injectManifest` y sincronización offline en IndexedDB.
- **Backend y Persistencia**:
  - **Firebase Data Connect** + **PostgreSQL 16** (Cloud SQL / Local Emulator) con tipos fuertemente tipados en GraphQL (`schema.gql`, `queries.gql`, `mutations.gql`).
  - **Firebase Auth**: Autenticación segura por correo y contraseña con sesión persistente y soporte para creación administrativa de usuarios mediante instancia secundaria sin cierre de sesión.
  - **Fastify ESM** (opcional/híbrido local): Servidor API Node.js con `pg` y auditoría de eventos.
  - **Almacenamiento de Archivos**: Firebase Storage (módulo de estudios clínicos/adjuntos disponible).

---

## Arquitectura de Datos y Esquema

### Tablas y Entidades Clave

1. **`users` (`User`)**:
   - Identidad del profesional en el sistema (`id`, `clinic_id`, `firebase_uid`, `username`, `email`, `full_name`, `role`, `permissions`, `is_active`).
   - Roles: `admin`, `medico`, `enfermeria`, `recepcion`, `facturacion`, `solo_lectura`.
2. **`user_profiles` (`UserProfile`)**:
   - Perfil clínico y configuración de impresión (`id`, `clinic_id`, `user_id`, `firebase_uid`, `full_name`, `specialties`, `template_type`, `created_at`, `updated_at`).
   - `template_type`:
     - `PRINCIPAL_DRX`: Plantilla oficial institucional del Dr. Jhaxel Ameed García Rizo (Ortho Spine Center + Marca de agua DRX 9000).
     - `GENERICA_MEDICO`: Plantilla personalizada para los demás médicos (sin logo de Ortho Spine Center ni marca de agua DRX 9000).
3. **`patients` (`Patient`)**:
   - Registro demográfico y médico (`id`, `clinic_id`, `doctor_id`, `created_by`, `record_number`, `document_type`, `document_number`, `full_name`, `birth_date`, `sex`, `allergies_notes`, `notes`, `deleted_at`).
4. **`consultations` (`Consultation`)**:
   - Encuentro clínico (`id`, `clinic_id`, `patient_id`, `professional_id`, `doctor_id`, `created_by`, `consulted_at`, `reason`, `status`, `evolution_text`, `studies_text`, `prescription_text`, `referral_specialty`, `referral_note`, `studies_list`, `prescriptions_list`, `referrals_list`, `signed_at`, `signed_by_id`, `deleted_at`).
5. **`appointments` (`Appointment`)**:
   - Citas y agenda diaria (`id`, `clinic_id`, `patient_id`, `professional_id`, `doctor_id`, `created_by`, `starts_at`, `ends_at`, `duration_minutes`, `reason`, `status`).

---

## Arquitectura Multi-Médico y Aislamiento Estricto de Privacidad

1. **Igualdad Operativa para Cada Doctor**:
   - Todos los médicos creados en el centro tienen acceso pleno e igualitario a todas las herramientas clínicas: **Agenda**, **Pacientes**, **Consultas**, **Ayuda** y **Mi Perfil Profesional** en Configuración.
   - Cada médico tiene autonomía total para crear, buscar, consultar, editar, firmar y eliminar sus propios pacientes, citas, consultas, estudios, recetas y referencias sin bloqueos ni errores `PERMISSION_DENIED`.
2. **Aislamiento Total de Privacidad (Cero Cruce de Datos)**:
   - Todo paciente, cita y consulta queda vinculado de forma estricta a su médico propietario (`doctor_id` / `doctorId = auth.uid`).
   - Las queries y mutaciones filtran obligatoriamente por pertenencia (`doctorId == auth.uid` o `createdBy.firebaseUid == auth.uid`).
   - Ningún médico puede ver ni modificar los registros de otros doctores ni del Administrador.
3. **Gestión de Médicos en Configuración (Exclusiva de Admin)**:
   - El Administrador principal (`Dr. Jhaxel Ameed García Rizo` / `role === 'admin'`) cuenta con la pestaña exclusiva **"Gestión de Médicos / Usuarios"** en `/configuracion`.
   - Permite registrar nuevos médicos ingresando:
     - Credenciales de acceso (correo y contraseña).
     - Datos clínicos (nombre con título profesional, especialidades multilínea y selección de plantilla).
   - Creación en Firebase Auth aislada con instancia secundaria de Auth sin afectar ni cerrar la sesión del Administrador.
   - Prevención de autocompletado del navegador (`autoComplete="off"` en correo y `autoComplete="new-password"` en contraseñas).
   - Incluye directorio de médicos activos con opción de editar perfil clínico y actualizar contraseña de cualquier médico mediante Firebase Admin SDK (`POST /api/auth/admin/change-password` / `POST /api/doctors/:id/password`).
4. **Gestión de Contraseñas y Seguridad**:
   - Componente `PasswordInput` reutilizable con botón para mostrar u ocultar contraseña (`Eye` / `EyeOff`) implementado en:
     1. Inicio de sesión (`LoginPage`).
     2. Modal "Registrar Nuevo Médico".
     3. Modal "Editar Médico".
     4. "Mi Perfil Profesional" (cambio de contraseña propia).
   - Cambio de contraseña propia desde "Mi Perfil Profesional" para cualquier usuario autenticado sin requerir acceso a la consola de Firebase.
   - Cambio administrativo de contraseñas de médicos con autorización por rol `admin` y actualización atómica en Firebase Auth y PostgreSQL.

---

## Módulo de Consulta Médica Evolucionado

La consulta clínica cuenta con cuatro pestañas especializadas con persistencia atómica y retrocompatibilidad total:

1. **Pestaña "Evolución / Nota médica"**:
   - Área amplia para redactar la historia de la enfermedad actual, examen físico y nota de evolución.
   - Botón **`Imprimir evolución`** en la barra superior de acciones y dentro de la pestaña.
   - Impresión multi-página: Si el texto abarca 2 o más páginas, el contenido fluye naturalmente sin cortes ni texto oculto (`overflow: visible`, `height: auto`, `break-inside: avoid` en párrafos y firma).
2. **Pestaña "Estudios clínicos" (Órdenes Múltiples)**:
   - Soporte para lista dinámica de estudios independientes mediante el botón **`+ Agregar otro estudio`**.
   - Tarjetas numeradas e independientes (*Orden de Estudio #1*, *#2*, etc.).
   - Acciones individuales por tarjeta:
     - **Imprimir orden individual**: genera documento independiente en formato de una sola hoja con membrete del médico.
     - **Eliminar tarjeta**: quita la orden específica protegiendo que siempre quede al menos una disponible.
   - Botón general **`Imprimir estudios`** para consolidar todas las órdenes en un solo documento.
3. **Pestaña "Receta de medicamentos" (Recetas Múltiples)**:
   - Soporte para lista dinámica de recetas independientes mediante el botón **`+ Agregar otra receta`**.
   - Tarjetas numeradas e independientes (*Receta #1*, *#2*, etc.).
   - Acciones individuales por tarjeta:
     - **Imprimir receta individual**: imprime únicamente los medicamentos de esa tarjeta en formato membretado de hoja física.
     - **Enviar por correo**: redacta y envía la receta individual directamente al correo del paciente.
     - **Eliminar tarjeta**: con protección de mínimo 1 tarjeta.
   - Botón general **`Imprimir receta`** para imprimir la prescripción completa.
4. **Pestaña "Referencia" (Interconsulta a Especialista)**:
   - Soporte para interconsultas y referencias múltiples mediante **`+ Agregar otra referencia`**.
   - Cada referencia incluye:
     - Campo superior: **"Especialidad / Médico al que se refiere"** (ej. *Neurocirugía, Fisioterapia, Medicina Interna*).
     - Área de texto para motivo de referencia, resumen clínico y hallazgos.
   - Acciones por referencia:
     - **Imprimir referencia individual**.
     - **Imprimir todas las referencias** o referencia general.
     - **Eliminar tarjeta**.
5. **Acciones Globales de la Consulta**:
   - **`Guardar borrador`**: persiste todos los cambios de todas las pestañas sin bloquear edición.
   - **`Firmar consulta`**: finaliza el encuentro clínico, actualiza la cita asociada a "atendida", estampa fecha/hora y profesional firmante.
   - **`Imprimir consulta completa`**: unifica evolución, estudios, recetas y referencias en un documento clínico formal.

---

## Sistema de Impresión y Plantillas Dinámicas

Implementado en `src/lib/prescription-print.ts` y `src/lib/consultation-print.ts`:

1. **Plantilla Principal (`PRINCIPAL_DRX` - Dr. Jhaxel Ameed García Rizo)**:
   - Logotipo oficial de **Ortho Spine Center** en la cabecera izquierda.
   - Nombre oficial del doctor y credenciales de alta especialidad:
     *Cirujano de Columna Vertebral / Ortopedista y Traumatólogo / Cirugía Mínimamente Invasiva de Columna / (INR / MÉXICO, STANFORD UNIVERSITY, UMASS MEMORIAL MEDICAL CENTER, USA)*.
   - **Marca de agua centrada del equipo DRX 9000** en el fondo del documento.
   - Pie de página institucional con dirección, contactos y línea de *"Firma y sello del médico"*.
2. **Plantilla para los Demás Doctores (`GENERICA_MEDICO`)**:
   - **Diseño limpio sin marcas de la clínica principal**: NO muestra la marca de agua del DRX 9000 ni el logo de Ortho Spine Center.
   - **Encabezado dinámico**: Nombre del doctor en fuente cursiva script elegante (`Segoe Script`, `Brush Script MT`, cursive) y sus especialidades multilínea guardadas en su perfil.
   - **Pie de página dinámico**: En la sección de firma, imprime automáticamente el nombre y especialidad del doctor autor de la consulta debajo de la línea de *"Firma y sello del médico"*.
3. **Estándar Físico de Impresión**:
   - Formato predeterminado tamaño Carta (o A4 según configuración).
   - Hojas individuales con `min-height: 250mm` y pie de firma fijo al final de la página.
   - Para textos extensos, flujo continuo multi-página sin cortes artificiales.

---

## Modo Offline y Resiliencia PWA

- Service worker activo con precacheo de assets estáticos de la aplicación.
- Guardado de sesión de usuario en IndexedDB (`historias-offline-v1`) para permitir operar y redactar notas sin conexión activa a internet.
- Sincronización automática de consultas y pacientes pendientes al restablecerse la conexión de red.

---

## Estructura del Proyecto

```text
Sistema de Historias Médicas pwa/
├── dataconnect/                    # Esquema y conectores Firebase Data Connect
│   ├── schema/
│   │   └── schema.gql              # Entidades: User, UserProfile, Patient, Consultation, Appointment
│   └── connector/
│       ├── queries.gql             # Consultas con filtro doctorId == auth.uid
│       └── mutations.gql           # Mutaciones con validación doctorId
├── db/                             # Migraciones SQL y esquemas PostgreSQL
│   ├── 001_schema.sql              # Esquema base completo con doctor_id y user_profiles
│   └── migrations/
│       ├── 20261127_consultation_orders_and_referral.sql
│       └── 20261127_multi_doctor_isolation.sql
├── scripts/
│   └── compile-dataconnect.mjs     # Compilador local de Data Connect y generador de SDK
├── server/                         # Servidor Fastify API híbrido/local
│   ├── routes/                     # auth, patients, agenda, consultations, catalogs
│   └── db.mjs                      # Pool de conexiones PostgreSQL
├── src/
│   ├── auth/
│   │   └── AuthProvider.tsx        # Contexto de autenticación y refresco de sesión
│   ├── components/
│   │   ├── AppShell.tsx            # Navegación responsive y marco de aplicación
│   │   └── ui.tsx                  # Componentes base: Button, Input, Select, Textarea, Modal, Badge
│   ├── lib/
│   │   ├── api.ts                  # Cliente de llamadas a API local / tipado
│   │   ├── clinical-email.ts       # Envío de recetas y notas por correo
│   │   ├── consultation-print.ts   # Impresión de consulta completa
│   │   ├── data.ts                 # Enrutador de llamadas backend (Firebase vs Local)
│   │   └── prescription-print.ts   # Motor de impresión dinámico (@media print, DRX vs Genérica)
│   ├── pages/
│   │   ├── AgendaPage.tsx          # Agenda diaria y citas médicas
│   │   ├── ConsultationPage.tsx    # Consulta médica (Evolución, Estudios, Recetas, Referencias)
│   │   ├── PatientsPage.tsx        # Búsqueda y listado de pacientes
│   │   ├── PatientDetailPage.tsx   # Expediente clínico integral
│   │   └── SettingsPage.tsx        # Mi Perfil, Gestión de Médicos (Admin) y Preferencias
│   ├── services/
│   │   └── firebase/
│   │       ├── api.ts              # Adaptador de Data Connect para el frontend
│   │       ├── auth.ts             # Auth Firebase y creación secundaria de médicos
│   │       ├── client.ts           # Inicialización de Firebase Apps y emuladores
│   │       └── dataconnect/        # SDK generado de Data Connect (@historias/dataconnect)
│   └── types.ts                    # Interfaces TypeScript (Patient, Consultation, UserProfile, etc.)
└── package.json                    # Scripts: dev, build, firebase:compile, firebase:sdk
```

---

## Checklist de Hitos

- [x] Esquema PostgreSQL con soporte `doctor_id` y tabla `user_profiles`.
- [x] Compilación y SDK Data Connect con seguridad `@auth(level: USER)` y scoping por médico.
- [x] Gestión de Médicos en Configuración (exclusiva para Administrador principal).
- [x] Creación de cuentas médicas en Firebase Auth sin cerrar la sesión del Administrador.
- [x] Aislamiento estricto de privacidad: cero cruce de datos entre médicos.
- [x] Pestaña de Consulta: Soporte de múltiples órdenes de estudios independientes.
- [x] Pestaña de Consulta: Soporte de múltiples recetas de medicamentos independientes.
- [x] Pestaña de Consulta: Nueva pestaña y soporte de múltiples referencias médicas / interconsultas.
- [x] Botón "Imprimir evolución" en cabecera y pestaña de evolución.
- [x] Impresión multi-página fluida sin cortes para notas médicas extensas (2+ páginas).
- [x] Plantilla `PRINCIPAL_DRX` para el Dr. Jhaxel Ameed García Rizo (Logo + DRX 9000).
- [x] Plantilla `GENERICA_MEDICO` para los demás doctores (sin logo principal ni DRX 9000, cabecera y firma dinámicas).
- [x] Componente `PasswordInput` reutilizable con botón para mostrar/ocultar contraseña en Login, Registrar Médico, Editar Médico y Mi Perfil.
- [x] Prevención de autocompletado en registro de médicos (`autoComplete="off"` / `autoComplete="new-password"`).
- [x] Cambio de contraseña de médicos por parte del Admin mediante Firebase Admin SDK (`/api/auth/admin/change-password`).
- [x] Cambio de contraseña propia desde "Mi Perfil Profesional" para cualquier usuario logueado (`/api/auth/change-password`).
- [x] Scripts de compilación offline para Data Connect (`npm run firebase:compile`).
- [x] Compilación de tipos TypeScript (`tsc --noEmit`) con 0 errores.
- [x] Build de producción PWA (`npm run build`) validado con éxito.
