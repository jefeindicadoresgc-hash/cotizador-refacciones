# App de Refacciones y Accesorios — Hyundai Coatzacoalcos

Aplicación web SPA operativa (con diseño editorial unificado al portal `main`) para cotización de refacciones, control de inventario y ubicaciones, almacén, cálculo de pedidos, ventas/compras y venta de accesorios.

> **Nota:** El **Dashboard KPI de Almacén (con medición semanal y auditoría de ubicaciones)** fue trasladado exclusivamente al apartado **Refacciones** del portal Administrador (`Desktop/main`) para mantener separado el análisis gerencial de la operación diaria.

## Estructura de Carpetas

```text
cotizador-refacciones/
├── index.html                   # Shell SPA con dock flotante retraíble y topbar editorial
├── css/
│   └── style.css                # Diseño editorial unificado + anaquel físico ancho inteligente
├── views/                       # 8 vistas parciales (nueva, buscador, inventario, sobrantes, pedido, layout, acme, accesorios)
├── js/
│   ├── main.js                  # Orquestador SPA, dock retraíble, buscador VIN (hoy + historial)
│   ├── config/firebase.js       # Conexiones centralizadas (Firestore + RTDB corporativo)
│   ├── utils/                   # Sanitización, moneda, fechas, semanas ISO y estado
│   └── modules/                 # Módulos independientes (cotizador, whatsapp, recrear, inventario, sobrantes, obsoletos, pedido, layout, anaquel, acme, accesorios)
└── docs/
    └── AUDITORIA_Y_SEGURIDAD.md # Reporte de correcciones y reglas Firebase recomendadas
```

## Ejecución

Abre la raíz del proyecto mediante un servidor HTTP local (**VS Code Live Server**, `npx serve .`, `python -m http.server 8000`) o despliégalo en **GitHub Pages**.
