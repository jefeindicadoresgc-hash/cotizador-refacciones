import "./utils/state.js";
import { db } from "./config/firebase.js";
import { collection, query, where, orderBy, limit, getDocs } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
import { escapeHTML, formatMoney, getTodayDDMMYYYY, isSameDayEsMX, parseDDMMYYYYToTime } from "./utils/formatters.js";
import { cargarSobrantesDesdeDB } from "./modules/sobrantes.js";
import { cargarInventarioDesdeDB, actualizarBannerInventario, inicializarMonitorConsumosDia } from "./modules/inventario.js";
import { cargarCatalogoCotizadasDesdeDB } from "./modules/catalogoCotizadas.js";
import { cargarCotizadorInteligenteDesdeDB } from "./modules/cotizadorInteligente.js";
import { cargarObsoletosDesdeDB } from "./modules/obsoletos.js";
import { cargarEstadisticoDesdeDB, actualizarBannerEstadistico } from "./modules/pedido.js";
import { recrearCotizacion } from "./modules/recrear.js";
import { inicializarMonitorOrdenesPedidos, montarVistaOrdenesPedidos } from "./modules/ordenesPedidos.js";
import { inicializarMonitorPrepikingCitas, montarVistaPrepikingCitas } from "./modules/prepikingCitas.js";
import { iniciarLepaRefacciones, evaluarAlertasLepa } from "./modules/lepa.js";
import { inicializarAvisoNovedadesRefacciones } from "./modules/avisoNovedades.js";

const VISTAS_PERMITIDAS = new Set([
    "nueva", "buscador", "inventario", "sobrantes",
    "pedido", "layout", "prepiking", "ordenes", "acme", "accesorios"
]);

// Vistas que no dependen de la carga diaria del inventario de refacciones
const VISTAS_LIBRES = new Set(["inventario", "prepiking", "ordenes", "acme", "accesorios"]);

const TITULOS_VISTAS = {
    nueva: "Generar Cotización · Hyundai Coatzacoalcos",
    buscador: "Buscador por VIN · Hyundai Coatzacoalcos",
    inventario: "Inventario y Ubicaciones · Hyundai Coatzacoalcos",
    sobrantes: "Almacén y Obsoletos · Hyundai Coatzacoalcos",
    pedido: "Cálculo de Pedido · Hyundai Coatzacoalcos",
    layout: "Layout del Almacén · Hyundai Coatzacoalcos",
    prepiking: "Prepiking Citas (Confirmación) · Hyundai Coatzacoalcos",
    ordenes: "Control de Órdenes · Hyundai Coatzacoalcos",
    acme: "Ventas y Compras (Planta) · Hyundai Coatzacoalcos",
    accesorios: "Venta de Accesorios · Hyundai Coatzacoalcos"
};

window.modoPrueba = false;
let secretCode = "";

// Código de Modo Prueba (2099): ignora tecleos dentro de campos de entrada
document.addEventListener("keydown", (e) => {
    const tag = document.activeElement?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

    if (e.key === "Escape") {
        document.querySelectorAll(".modal-overlay").forEach(m => {
            m.style.display = "none";
        });
        return;
    }

    if (e.key.length !== 1) return;

    secretCode += e.key;
    if (secretCode.length > 4) secretCode = secretCode.slice(-4);

    if (secretCode === "2099") {
        window.modoPrueba = !window.modoPrueba;
        window.inventarioAlDia = window.modoPrueba ? true : Boolean(window.inventarioAlDiaReal);

        const banner = document.getElementById("banner-prueba");
        if (banner) banner.style.display = window.modoPrueba ? "block" : "none";

        actualizarBannerInventario();
        evaluarAlertasLepa(false);

        Swal.fire({
            toast: true,
            position: "top-end",
            icon: window.modoPrueba ? "warning" : "info",
            title: window.modoPrueba ? "🔓 MODO PRUEBA ACTIVO\nCandado Abierto." : "🔒 MODO PRUEBA DESACTIVADO",
            showConfirmButton: false,
            timer: 3000
        });
        secretCode = "";
    }
});

// Cerrar cualquier modal haciendo clic en el fondo difuminado
document.addEventListener("click", (e) => {
    if (e.target && e.target.classList && e.target.classList.contains("modal-overlay")) {
        if (e.target.id === "modal-ver-anaquel" && window.cerrarModalAnaquel) {
            window.cerrarModalAnaquel();
        } else {
            e.target.style.display = "none";
        }
    }
});

window.onload = async () => {
    if (window.inicializarMapas) window.inicializarMapas();

    await Promise.all([
        cargarSobrantesDesdeDB(),
        cargarInventarioDesdeDB(),
        cargarCatalogoCotizadasDesdeDB(),
        cargarCotizadorInteligenteDesdeDB(),
        cargarObsoletosDesdeDB(),
        cargarEstadisticoDesdeDB()
    ]);

    // Monitor en vivo de piezas vendidas como Adicional por Asesores (descuento de disponibilidad en tiempo real)
    inicializarMonitorConsumosDia();

    // Monitor ligero en tiempo real de Control de Órdenes y Prepiking Citas (badge + Lepa)
    inicializarMonitorOrdenesPedidos();
    inicializarMonitorPrepikingCitas();
    iniciarLepaRefacciones();
    inicializarAvisoNovedadesRefacciones();

    document.querySelectorAll(".menu-btn").forEach(btn => {
        btn.addEventListener("click", () => {
            const vistaTarget = btn.id.replace("btn-nav-", "");
            window.cambiarVista(vistaTarget);
        });
    });

    const dockMenu = document.getElementById("dockMenu");
    const areaTrabajo = document.getElementById("areaTrabajo");
    document.getElementById("btnToggleDock")?.addEventListener("click", () => {
        if (!dockMenu || !areaTrabajo) return;
        const escondido = dockMenu.classList.toggle("escondido");
        areaTrabajo.classList.toggle("dock-oculto", escondido);
    });

    const vistaInicialParam = new URLSearchParams(window.location.search).get("vista");
    if (vistaInicialParam === "ordenes") {
        await window.cambiarVista("ordenes");
    } else if (!window.inventarioAlDia && !window.modoPrueba) {
        await window.cambiarVista("inventario");
        actualizarBannerInventario();
        evaluarAlertasLepa(false);

        Swal.fire({
            icon: "error",
            title: "🔒 Sistema de Refacciones Bloqueado",
            html: `Debes subir el reporte de inventario de <b>HOY</b> para habilitar cotizaciones y almacén.<br><small>(Órdenes en Pedido, Ventas/Compras y Accesorios siguen disponibles)</small><br><br><span style="color:#E63312; font-weight:bold;">Última vez que se subió: ${escapeHTML(window.fechaUltimoInventario)}</span>`,
            confirmButtonText: "Entendido",
            allowOutsideClick: false,
            allowEscapeKey: false
        });
    } else {
        await window.cambiarVista("nueva");
    }
};

window.cambiarVista = async function (vista) {
    if (!VISTAS_PERMITIDAS.has(vista)) return;

    if (!window.inventarioAlDia && !window.modoPrueba && !VISTAS_LIBRES.has(vista)) {
        Swal.fire({
            icon: "error",
            title: "🔒 Acceso Denegado",
            html: `Sube el inventario de hoy primero.<br><br>Última carga: <b>${escapeHTML(window.fechaUltimoInventario)}</b>`
        });
        vista = "inventario";
    }

    document.querySelectorAll(".menu-btn").forEach(btn => btn.classList.remove("active"));
    const botonActivo = document.getElementById(`btn-nav-${vista}`);
    if (botonActivo) botonActivo.classList.add("active");

    const tituloEl = document.getElementById("tituloRefacciones");
    if (tituloEl) tituloEl.innerText = TITULOS_VISTAS[vista] || "Refacciones y Accesorios · Hyundai Coatzacoalcos";

    const contentArea = document.getElementById("content-area");
    let seccion = document.getElementById(`sec-${vista}`);

    if (!seccion) {
        Swal.fire({ title: "Cargando módulo...", allowOutsideClick: false, didOpen: () => Swal.showLoading() });
        try {
            const response = await fetch(`./views/${vista}.html`);
            if (!response.ok) throw new Error("Archivo no encontrado");

            const htmlText = await response.text();
            const tempDiv = document.createElement("div");
            tempDiv.innerHTML = htmlText;

            seccion = tempDiv.firstElementChild;
            contentArea.appendChild(seccion);

            if (vista === "layout" && window.inicializarMapas) window.inicializarMapas();

            if (vista === "nueva") {
                if (window.generarFolioYFecha) window.generarFolioYFecha();
                if (window.agregarFila) window.agregarFila();
            }
            if (vista === "pedido") actualizarBannerEstadistico();
            if (vista === "acme" && window.inicializarAcme) window.inicializarAcme();
            if (vista === "accesorios" && window.inicializarAccesorios) await window.inicializarAccesorios();

            Swal.close();
        } catch (error) {
            console.error(`Error cargando vista ${vista}:`, error);
            Swal.fire("Error de Sistema", `No se encontró el archivo <b>views/${escapeHTML(vista)}.html</b>.<br>Asegúrate de estar corriendo el proyecto mediante un servidor web (Live Server / GitHub Pages).`, "error");
            return;
        }
    }

    Array.from(contentArea.children).forEach(child => {
        child.style.display = "none";
    });
    seccion.style.display = "block";

    if (vista === "prepiking") {
        montarVistaPrepikingCitas();
    }
    if (vista === "ordenes") {
        montarVistaOrdenesPedidos();
    }
    if (vista === "inventario") {
        if (window.renderTablaInventario) window.renderTablaInventario();
        if (window.renderTablaCatalogoSinStock) window.renderTablaCatalogoSinStock();
    }
    if (vista === "sobrantes") {
        if (window.renderTablaSobrantes) window.renderTablaSobrantes();
        if (window.renderTablaObsoletos) window.renderTablaObsoletos();
    }
    if (vista === "pedido") {
        actualizarBannerEstadistico();
    }
    if (vista === "buscador" && document.getElementById("vin-search") && document.getElementById("vin-search").value.trim() === "") {
        window.cargarUltimasCotizaciones();
    }
};

function obtenerTimestampDoc(data) {
    if (data?.timestamp && typeof data.timestamp.toMillis === "function") {
        return data.timestamp.toMillis();
    }
    return parseDDMMYYYYToTime(data?.fecha || "");
}

window.armarTarjeta = function (data, etiquetaExtra = "") {
    const totalVal = Number(data?.totales?.total) || 0;
    const totalFmt = formatMoney(totalVal);

    let listaPiezas = `<ul class="lista-piezas">`;
    if (Array.isArray(data?.refacciones)) {
        data.refacciones.forEach(ref => {
            const importeVal = Number(ref?.importe) || 0;
            listaPiezas += `<li><b>${escapeHTML(ref?.cantidad)}x</b> ${escapeHTML(ref?.numeroParte)} - ${escapeHTML(ref?.descripcion)} <i>($${importeVal.toFixed(2)})</i></li>`;
        });
    }
    listaPiezas += `</ul>`;

    const badgeHtml = etiquetaExtra
        ? `<span style="background:#e0f2fe; color:var(--hyundai-blue); font-size:11px; font-weight:800; padding:3px 8px; border-radius:6px; margin-right:8px;">${escapeHTML(etiquetaExtra)}</span>`
        : "";

    const card = document.createElement("div");
    card.className = "history-card toast-cursor";
    card.style.transition = "0.25s";
    card.onmouseover = () => { card.style.boxShadow = "0 5px 15px rgba(0,170,210,0.3)"; };
    card.onmouseout = () => { card.style.boxShadow = "none"; };
    card.onclick = () => recrearCotizacion(data);
    card.innerHTML = `
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
            <h4 style="margin:0;">${badgeHtml}Folio: ${escapeHTML(data?.folio)}</h4>
            <span style="font-size:12px; font-weight:bold; color:var(--hyundai-light);">🔄 RECREAR</span>
        </div>
        <p style="font-size:12px; color:#666; margin:6px 0 10px;">
            ${escapeHTML(data?.fecha)} · <b>${escapeHTML(data?.tipoCotizacion || "MOSTRADOR")}</b>${data?.modelo ? ` · ${escapeHTML(data.modelo)}` : ""}
        </p>
        <p style="margin:4px 0;"><strong>VIN:</strong> ${escapeHTML(data?.vin || "N/A")} &nbsp;|&nbsp; <strong>Total:</strong> <span style="color:var(--hyundai-blue); font-weight:800;">${totalFmt}</span></p>
        <div style="margin-top:12px; border-top:1px dashed #cbd5e1; padding-top:10px;">${listaPiezas}</div>
    `;
    return card;
};

// Muestra ÚNICAMENTE las cotizaciones generadas el día de HOY
window.cargarUltimasCotizaciones = async function () {
    const div = document.getElementById("resultados-busqueda");
    if (!div) return;
    div.innerHTML = "<p style='color:var(--text-muted);'>Cargando cotizaciones de hoy...</p>";

    try {
        const q = query(collection(db, "cotizaciones"), orderBy("timestamp", "desc"), limit(150));
        const qs = await getDocs(q);
        const hoyStr = getTodayDDMMYYYY();

        const deHoy = [];
        qs.forEach((docSnap) => {
            const data = docSnap.data();
            if (isSameDayEsMX(data?.fecha)) {
                deHoy.push(data);
            }
        });

        if (deHoy.length === 0) {
            div.innerHTML = `
                <div class="vin-summary-banner" style="background:#f8fafc; border-color:#cbd5e1;">
                    <div>
                        <h3 style="margin:0; color:var(--hyundai-blue);">📅 Cotizaciones de Hoy (${escapeHTML(hoyStr)})</h3>
                        <p style="margin:6px 0 0; color:var(--text-muted); font-size:13px;">Aún no se han generado cotizaciones hoy. Para consultar registros de días anteriores, ingresa un VIN de 17 dígitos arriba.</p>
                    </div>
                    <span class="vin-count-badge" style="background:#e2e8f0; color:var(--text-main);">0 hoy</span>
                </div>
            `;
            return;
        }

        const montoHoy = deHoy.reduce((acc, c) => acc + (Number(c?.totales?.total) || 0), 0);

        div.innerHTML = `
            <div class="vin-summary-banner">
                <div>
                    <h3 style="margin:0; color:var(--hyundai-blue);">📅 Cotizaciones de Hoy (${escapeHTML(hoyStr)})</h3>
                    <p style="margin:5px 0 0; color:var(--text-muted); font-size:13px;">Monto total cotizado hoy: <strong style="color:var(--hyundai-blue);">${formatMoney(montoHoy)}</strong> · Haz clic en una tarjeta para recrearla.</p>
                </div>
                <span class="vin-count-badge">${deHoy.length} ${deHoy.length === 1 ? "cotización hoy" : "cotizaciones hoy"}</span>
            </div>
        `;
        deHoy.forEach((data, idx) => div.appendChild(window.armarTarjeta(data, `#${deHoy.length - idx}`)));
    } catch (e) {
        console.error("Error cargando cotizaciones de hoy:", e);
        div.innerHTML = "<p style='color:var(--danger);'>Error al cargar las cotizaciones de hoy.</p>";
    }
};

async function ejecutarBusquedaVin(vinRaw) {
    const vinBusqueda = String(vinRaw || "").replace(/[^A-Z0-9]/ig, "").toUpperCase().slice(0, 17);
    const vinInput = document.getElementById("vin-search");
    if (vinInput) vinInput.value = vinBusqueda;

    if (vinBusqueda.length !== 17) {
        Swal.fire("VIN Incompleto", "Se requieren exactamente 17 dígitos alfanuméricos para buscar en el historial.", "error");
        return;
    }

    const div = document.getElementById("resultados-busqueda");
    if (!div) return;
    div.innerHTML = "<p style='color:var(--text-muted);'>Buscando historial completo del VIN...</p>";

    try {
        const q = query(collection(db, "cotizaciones"), where("vin", "==", vinBusqueda));
        const qs = await getDocs(q);

        if (qs.empty) {
            div.innerHTML = `
                <div class="vin-summary-banner" style="background:#fff5f5; border-color:#fecaca;">
                    <div>
                        <h3 style="margin:0; color:var(--danger);">Sin historial para el VIN: ${escapeHTML(vinBusqueda)}</h3>
                        <p style="margin:5px 0 0; color:var(--text-muted); font-size:13px;">Este vehículo tiene <b>0 cotizaciones</b> registradas en el sistema.</p>
                    </div>
                    <span class="vin-count-badge" style="background:#fee2e2; color:#b91c1c;">0 cotizaciones</span>
                </div>
            `;
            return;
        }

        const historial = [];
        qs.forEach((docSnap) => historial.push(docSnap.data()));

        // Ordenar de la más reciente a la más antigua
        historial.sort((a, b) => obtenerTimestampDoc(b) - obtenerTimestampDoc(a));

        const totalCots = historial.length;
        const montoAcumulado = historial.reduce((acc, c) => acc + (Number(c?.totales?.total) || 0), 0);
        const modeloDetectado = historial.find(c => c.modelo)?.modelo || "No especificado";
        const ultimaFecha = historial[0]?.fecha || "N/A";
        const primeraFecha = historial[historial.length - 1]?.fecha || "N/A";

        div.innerHTML = `
            <div class="vin-summary-banner">
                <div>
                    <h3 style="margin:0; color:var(--hyundai-blue);">🔎 Historial del VIN: ${escapeHTML(vinBusqueda)}</h3>
                    <p style="margin:6px 0 0; color:var(--text-muted); font-size:13px;">
                        Vehículo: <strong>${escapeHTML(modeloDetectado)}</strong> &nbsp;|&nbsp;
                        Primera cotización: <strong>${escapeHTML(primeraFecha)}</strong> &nbsp;|&nbsp;
                        Última: <strong>${escapeHTML(ultimaFecha)}</strong> &nbsp;|&nbsp;
                        Acumulado: <strong style="color:var(--hyundai-blue);">${formatMoney(montoAcumulado)}</strong>
                    </p>
                </div>
                <span class="vin-count-badge">📊 ${totalCots} ${totalCots === 1 ? "cotización" : "cotizaciones"}</span>
            </div>
        `;

        historial.forEach((data, idx) => {
            div.appendChild(window.armarTarjeta(data, `Cotización #${totalCots - idx} de ${totalCots}`));
        });
    } catch (err) {
        console.error("Error buscando VIN:", err);
        div.innerHTML = "<p style='color:var(--danger);'>Error al buscar el VIN en la nube.</p>";
    }
}

window.buscarVinEnBuscador = async function (vin) {
    await window.cambiarVista("buscador");
    await ejecutarBusquedaVin(vin);
};

document.addEventListener("click", async (e) => {
    if (e.target.closest("#btn-buscar")) {
        const vinVal = document.getElementById("vin-search")?.value || "";
        await ejecutarBusquedaVin(vinVal);
        return;
    }

    if (e.target.closest("#btn-ver-hoy")) {
        const vinInput = document.getElementById("vin-search");
        if (vinInput) vinInput.value = "";
        await window.cargarUltimasCotizaciones();
    }
});

document.addEventListener("keydown", async (e) => {
    if (e.target && e.target.id === "vin-search" && e.key === "Enter") {
        e.preventDefault();
        await ejecutarBusquedaVin(e.target.value);
    }
});
