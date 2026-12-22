// ============================================================================
// AVISO DE NOVEDADES Y MEJORAS — REFACCIONES (LECTURA ÚNICA CON CONFIRMACIÓN)
// Estado actual: ACTIVO (AVISO_NOVEDADES_ACTIVO = true)
// ============================================================================

export const AVISO_NOVEDADES_ACTIVO = true;
export const VERSION_AVISO_NOVEDADES = "v2026_12_21";

const STORAGE_KEY = `hyundai_aviso_novedades_${VERSION_AVISO_NOVEDADES}_refacciones`;

const PUNTOS_REFACCIONES = [
    {
        titulo: "Cotizador Inteligente por VIN",
        texto: "Al escribir los 17 dígitos del VIN ahora se detecta en automático el Año Modelo y el Vehículo, aprendiendo nuevas versiones con cada cotización guardada."
    },
    {
        titulo: "Piezas Frecuentes y Favoritas por Modelo/Año",
        texto: "Arriba de la tabla aparecerán las piezas más cotizadas para ese vehículo y año para agregarlas con 1 clic. Puedes fijar tus favoritas manualmente con ⭐ (y consultar otros años con aviso de versión)."
    },
    {
        titulo: "Disponibilidad en vivo con Asesores",
        texto: "Cuando un asesor registre un adicional vendido con número de parte, la existencia se descontará al instante en tu cotizador e inventario para evitar vender dos veces la misma pieza."
    },
    {
        titulo: "Año del vehículo en Prepiking Citas",
        texto: "Cada cita en el apartado Prepiking Citas ahora muestra visible el año modelo de la unidad."
    },
    {
        titulo: "Nueva cláusula en Cotizaciones",
        texto: "Se agregó el punto 8 en Términos y Condiciones: “Una vez pagada la refacción o el anticipo, no se aceptan cancelaciones del pedido.”"
    }
];

function renderizarModalRefacciones(forzar = false) {
    if (!forzar) {
        try {
            if (localStorage.getItem(STORAGE_KEY) === "confirmado") return;
        } catch { /* sin storage */ }
    }

    document.getElementById("modalAvisoNovedadesRef")?.remove();

    const listaHtml = PUNTOS_REFACCIONES.map(p => `
        <li style="margin-bottom:10px; line-height:1.45;">
            <strong style="color:#181818;">${p.titulo}:</strong>
            <span style="color:#46423a;">${p.texto}</span>
        </li>
    `).join("");

    document.body.insertAdjacentHTML("beforeend", `
        <div id="modalAvisoNovedadesRef" style="position:fixed; inset:0; background:rgba(15,23,42,0.52); z-index:10120; display:flex; align-items:center; justify-content:center; padding:18px;">
            <div style="width:100%; max-width:520px; background:#ffffff; border:1px solid #dfd9c8; border-radius:18px; padding:24px 26px; box-shadow:0 20px 46px rgba(0,0,0,0.22); font-family:inherit;">
                <div style="display:flex; align-items:center; gap:10px; margin-bottom:6px;">
                    <span style="display:inline-flex; align-items:center; justify-content:center; width:34px; height:34px; border-radius:10px; background:#ece8dc; font-size:1.1rem;">✨</span>
                    <div>
                        <h3 style="margin:0; font-size:1.12rem; color:#181818;">Novedades y Mejoras en Refacciones</h3>
                        <div style="font-size:0.75rem; color:#5c5950; margin-top:2px;">Refacciones · Hyundai Coatzacoalcos</div>
                    </div>
                </div>

                <ul style="margin:14px 0 18px 0; padding-left:18px; font-size:0.86rem;">
                    ${listaHtml}
                </ul>

                <div style="display:flex; justify-content:flex-end; border-top:1px solid #e5e7eb; padding-top:14px;">
                    <button type="button" id="btnConfirmarAvisoNovedadesRef" style="height:40px; padding:0 22px; border:none; border-radius:999px; background:#181818; color:#ffffff; font-weight:700; font-size:0.86rem; cursor:pointer;">
                        ✓ Entendido, continuar
                    </button>
                </div>
            </div>
        </div>
    `);

    document.getElementById("btnConfirmarAvisoNovedadesRef")?.addEventListener("click", () => {
        if (!forzar) {
            try { localStorage.setItem(STORAGE_KEY, "confirmado"); } catch { /* cuota */ }
        }
        document.getElementById("modalAvisoNovedadesRef")?.remove();
    });
}

export function inicializarAvisoNovedadesRefacciones() {
    window.previsualizarAvisoNovedades = () => renderizarModalRefacciones(true);
    if (!AVISO_NOVEDADES_ACTIVO) return;
    setTimeout(() => renderizarModalRefacciones(false), 700);
}
