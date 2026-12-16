# Auditoría de Errores, Vulnerabilidades y Seguridad

Este documento resume los hallazgos técnicos y de seguridad detectados al analizar **Cotizador de Refacciones** y **Venta de Accesorios** durante su unificación, detallando qué se corrigió en el código y qué acciones corresponden a la consola de Firebase.

---

## 1. Vulnerabilidades de Seguridad Detectadas

### A. Corregidas en el código fuente

| Severidad | Vulnerabilidad | Ubicación original | Corrección aplicada |
| :--- | :--- | :--- | :--- |
| **Alta** | **XSS (Cross-Site Scripting)** por inyección sin escapar en `innerHTML` de datos provenientes de Excel y Firebase | `app.js`, `inventario.js`, `sobrantes.js`, `obsoletos.js`, `pedido.js`, `cotizador.js`, `recrear.js`, `anaquel.js`, `ventas_accesorios/index.html` | Se creó `escapeHTML()` en `js/utils/formatters.js` y se aplicó en todos los renderizados dinámicos; además `recrear.js` e `inventario.js` asignan valores/eventos vía DOM API en lugar de concatenar strings en atributos `onclick`. |
| **Alta** | **Path Traversal en Firebase Realtime Database** (`accesorios/vendedores/${id}`) | `ventas_accesorios/index.html` | El campo `ID` del asesor ahora se valida con `isValidFirebaseKey()` (`^[A-Za-z0-9_-]{1,50}$`), impidiendo inyectar rutas con `/`, `..`, `.`, `#`, `$`, `[` o `]`. |
| **Media** | **Excel / CSV Formula Injection** al exportar archivos `.xlsx` | `pedido.js`, `ventas_accesorios/index.html` | Se aplicó `sanitizeExcelCell()` para neutralizar textos que inicien con `=`, `+`, `-`, `@`, `\t` o `\r`. |
| **Media** | **Borrado / sobrescritura sin confirmación en Accesorios** | `ventas_accesorios/index.html` | Se agregaron confirmaciones con SweetAlert2 antes de eliminar asesores, borrar un mes o sobrescribir un mes que ya tiene datos en la nube. |
| **Media** | **Carga dinámica de vistas sin lista blanca** (`fetch(${vista}.html)`) | `app.js` | `js/main.js` valida `vista` contra `VISTAS_PERMITIDAS` antes de realizar el `fetch()`. |
| **Baja** | **Fuga de contexto de pestaña (`window.open`)** en WhatsApp | `whatsapp.js` | Se agregó `"noopener,noreferrer"` al abrir `https://wa.me/...`. |

---

### B. Riesgos arquitectónicos pendientes en consola de Firebase (Acción recomendada)

> **Importante:** Las claves `apiKey` de Firebase en aplicaciones web no son secretos privados (identifican el proyecto), **pero** si las reglas de Firestore o Realtime Database permiten lectura/escritura abierta sin autenticación, cualquier persona con la URL del sitio puede leer, alterar o borrar toda la base de datos.

1. **Ausencia de autenticación real (Firebase Authentication) y código maestro `2099` en cliente**:
   - Actualmente el código `2099` vive en el navegador (`js/main.js` y `js/modules/acme.js`), lo cual sirve como barrera operativa básica pero **no** como control de seguridad real.
   - **Recomendación:** Activar **Firebase Authentication** (Correo/Contraseña) en ambos proyectos (`refacciones-hyundai` y `tablero-pruebas`), asignar `custom claims` o una colección `roles/{uid}` para administradores, y proteger las escrituras desde las reglas de Firebase.
2. **Restricción de API Keys en Google Cloud Console**:
   - En Google Cloud Console → *APIs & Services → Credentials*, restringe cada `apiKey` por **HTTP referrer** únicamente a tu dominio real (por ejemplo, `https://<tu-usuario>.github.io/*`).
3. **Activar Firebase App Check**:
   - Protege tus bases de datos contra scripts automatizados usando reCAPTCHA Enterprise / v3 en la consola de Firebase.

#### Reglas recomendadas para Firestore (`refacciones-hyundai`)
*(Aplicar una vez que habilites Firebase Authentication)*

```javascript
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    function isSignedIn() {
      return request.auth != null;
    }

    match /cotizaciones/{docId} {
      allow read, create: if isSignedIn();
      allow update, delete: if isSignedIn() && request.auth.token.admin == true;
    }

    match /configuracion/{docId} {
      allow read: if isSignedIn();
      allow write: if isSignedIn();
    }

    match /{document=**} {
      allow read, write: if false;
    }
  }
}
```

#### Reglas recomendadas para Realtime Database (`tablero-pruebas`)
*(Aplicar una vez que habilites Firebase Authentication; si aún operas sin Auth, al menos agrega `.validate` para impedir borrados o estructuras inválidas)*

```json
{
  "rules": {
    "respaldos": {
      "$month": {
        ".read": "auth != null",
        ".write": "auth != null && $month.matches(/^\\d{4}-\\d{2}$/)"
      }
    },
    "accesorios": {
      "vendedores": {
        ".read": "auth != null",
        "$id": {
          ".write": "auth != null && $id.matches(/^[A-Za-z0-9_-]{1,50}$/)",
          ".validate": "newData.isString() && newData.val().length > 0 && newData.val().length <= 120"
        }
      },
      "$ventasAnio": {
        ".read": "auth != null",
        ".write": "auth != null && $ventasAnio.matches(/^ventas_\\d{4}$/)"
      }
    }
  }
}
```

---

## 2. Errores Funcionales y de Proceso Corregidos

1. **Clic en íconos del menú lateral y botones ACME no respondía (`app.js`, `acme.js`)**:
   - Se leía `e.target.id`, que fallaba cuando el clic caía sobre el ícono `<i class="bx ...">`. Corregido usando `btn.id` y `e.target.closest(...)`.
2. **Banner de última carga de inventario atrapado en "Verificando en la Nube..." (`inventario.js`)**:
   - El estado se pintaba antes de que `inventario.html` existiera en el DOM. Se extrajo `actualizarBannerInventario()` para sincronizar siempre al abrir la pestaña o cambiar modo prueba.
3. **Desactivar código `2099` dejaba `inventarioAlDia = true` permanentemente y se activaba escribiendo en inputs (`app.js`)**:
   - Ahora ignora pulsaciones dentro de `<input>`, `<textarea>` y `<select>`, y al desactivar restaura `inventarioAlDiaReal`.
4. **Inconsistencia de fechas entre navegadores/equipos (`inventario.js`, `kpi.js`, `cotizador.js`)**:
   - Se normalizó `DD/MM/YYYY` y la comparación por día/mes/año (`isSameDayEsMX`).
5. **Gráfica de KPI ordenada alfabéticamente en lugar de cronológicamente (`kpi.js`)**:
   - Ahora ordena las fechas usando timestamps reales (`parseDDMMYYYYToTime`).
6. **Cambio de número de parte conservaba el precio de la pieza anterior (`cotizador.js`)**:
   - `verificarPieza()` detecta cuando cambia `cleanSerie` y actualiza el precio automáticamente, manteniendo el precio histórico únicamente al recrear cotizaciones.
7. **Totales `NaN` al guardar y corte de texto al final del PDF (`cotizador.js`)**:
   - Se recalculan totales antes de guardar, se imprimen Subtotal/IVA/Total en el PDF y se añade salto de página automático si los términos no caben.
8. **Recarga completa de toda la app (`location.reload()`) al limpiar o generar PDF (`cotizador.js`)**:
   - Reemplazado por `limpiarFormularioCotizacion()` para evitar re-descargar todo el inventario de Firestore en cada cotización.
9. **Error `Cannot set properties of null` en `recrearCotizacion` (`recrear.js`)**:
   - Convertido a `async/await` esperando a que `cambiarVista('nueva')` cargue la vista antes de llenar el formulario.
10. **Desajuste de columnas en tabla de Sobrantes y falta de reset en input (`sobrantes.html`, `sobrantes.js`)**:
    - El encabezado tenía 2 columnas y la tabla insertaba 3. Ahora coincide en 3 columnas (`Serie`, `Descripción`, `Cant.`) y se reinicia el `<input type="file">`.
11. **Inventario limitado a 300 filas sin buscador y chunks huérfanos en Firestore (`inventario.html`, `inventario.js`)**:
    - Se añadió buscador en tiempo real por número de parte, descripción o ubicación, carga paralela de chunks, filtrado de encabezados Excel y limpieza de chunks sobrantes.
12. **Bug de comparación en anaqueles y cierre de etiquetas HTML (`anaquel.js`, `layout.js`, `nueva.html`)**:
    - Corregida comparación `cleanPartNumber` al re-editar piezas con guiones, limpieza de saltos de línea en nombres de anaquel, protección en `soltarPieza`, eliminación del `</div>` huérfano en `nueva.html` y migración de estilos inyectados por JS hacia `css/style.css`.
13. **Módulo Accesorios: año fijo `ventas_2026`, falta de auto-carga de mes guardado y regex rígida (`accesorios.js`)**:
    - Ahora permite elegir año (por defecto 2026 para mantener compatibilidad total con los datos existentes), carga automáticamente los datos guardados al cambiar de mes/año, soporta espacios variables en `VENTAS <id>`, normaliza listas de RTDB y reutiliza una única instancia centralizada de Firebase (`dbCorporativo`).
14. **Archivos huérfanos en `ventas_accesorios/`**:
    - Se detectó que `app.js` y `styles.css` dentro de `ventas_accesorios` pertenecían a otro sistema (Seguimiento de Órdenes) y no eran usados por `index.html`; fueron excluidos de la unificación según lo acordado.
