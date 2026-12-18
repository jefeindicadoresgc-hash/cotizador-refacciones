import { dbOrdenes } from "../config/firebase.js";
import {
    ref,
    onValue,
    onChildAdded,
    onChildChanged,
    onChildRemoved,
    query,
    limitToLast,
    get,
    update,
    push,
    serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";
import { escapeHTML, sanitizeExcelCell } from "../utils/formatters.js";

// =========================================================================
// MÓDULO DE CONTROL DE ÓRDENES — REFACCIONES (YCD0)
// Conectado en tiempo real a `tablero-servicio-hyundai` (dbOrdenes).
// Estructura en 4 secciones independientes:
//   1. En Pedido              -> estatus_pieza === "En Pedido"
//   2. Incompletos (Siniestros) -> letra === "A" y estatus_pieza === "Llegó Incompleto"
//   3. Back Order (BO)        -> Seguimiento === "BO" (todas las secciones)
//   4. Pendiente Cargar       -> Garantías (G) cuya pieza llegó y tienen
//                                carga_garantia === "Pendiente de Cargar"
//                                (proceso paralelo independiente de Citas)
// =========================================================================

const CLAVE_USUARIO = "YCD0";
const CACHE_EXCEL_KEY = "hyundai_ordenes_excel_cache_v2";
const CACHE_EXCEL_META_KEY = "hyundai_ordenes_excel_meta_v2";
const STORAGE_FILTROS_KEY = "hyundai_ordenes_filtros_YCD0";

const METADATOS_SECCIONES = {
    A: { titulo: "Siniestros (A)" },
    S: { titulo: "Seminuevos (S)" },
    N: { titulo: "Normales (N)" },
    V: { titulo: "Ventas / Previas (V)" },
    G: { titulo: "Garantías (G)" },
    I: { titulo: "Internas (I)" }
};
const TODAS_LAS_SECCIONES = ["A", "S", "N", "V", "G", "I"];

export const ESTATUS_PIEZA = {
    EN_PEDIDO: "En Pedido",
    PIEZA_INCOMPLETA: "Llegó Incompleto",
    PIEZA_LLEGO: "Pieza Llegó",
    CITADA: "Citada",
    UNIDAD_LLEGO: "Unidad Llegó",
    NO_SHOW: "No Show"
};

export const ESTADO_CARGA_GARANTIA = {
    PENDIENTE: "Pendiente de Cargar",
    CARGADA: "Cargada"
};

const TABS_VALIDOS = new Set(["pedido", "incompletos", "bo", "garantias"]);

const SVG_FILTRO = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" width="12" height="12" aria-hidden="true"><polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/></svg>`;

const moneyFormat = new Intl.NumberFormat("es-MX", {
    style: "currency",
    currency: "MXN",
    minimumFractionDigits: 2
});

// Estado compartido entre monitor de fondo (badge + Lepa) y vista montada
let monitorIniciado = false;
let vistaMontada = false;
let accesoRegistradoEnSesion = false;
let nombreUsuario = "Refacciones";
let claveRealFirebase = CLAVE_USUARIO;

let rawExcelData = null;
let excelFechaCargada = "";
let dbNotas = {};
let notasInicialesListas = false;

let tabActivo = "pedido"; // "pedido" | "incompletos" | "bo" | "garantias"
let datosGlobales = null;
let indiceOrdenesVisibles = new Map();
let avisosColapsados = true;
let avisosSuscritos = false;
const aperturaPorTab = { pedido: false, incompletos: false, bo: false, garantias: false };

const ordenPorSeccion = {};
let ordenGlobal = { campo: "dias", dir: "desc" };
const filtrosRapidos = { busqueda: "", asesor: "", semaforo: "todos" };
let filtrosSeguimientoPorSeccion = {};
const seccionesAbiertasPorTab = {
    pedido: new Set(),
    incompletos: new Set(),
    bo: new Set(),
    garantias: new Set()
};

let resumenConteosGlobal = {
    enPedido: 0,
    siniestrosIncompletos: 0,
    backOrder: 0,
    pendienteCargar: 0,
    topEnPedido: [],
    topSiniestrosIncompletos: [],
    topBackOrder: [],
    topPendienteCargar: [],
    fechaExcel: ""
};

let rootEl = null;
let floatingApi = null;

try {
    const guardado = localStorage.getItem(STORAGE_FILTROS_KEY);
    if (guardado) {
        const parsed = JSON.parse(guardado);
        for (const k in parsed) {
            if (Array.isArray(parsed[k])) filtrosSeguimientoPorSeccion[k] = new Set(parsed[k]);
        }
    }
} catch (_) { /* sin filtros previos */ }

// =========================================================================
// UTILIDADES DE FORMATO Y EXTRACCIÓN
// =========================================================================
function normalizarTexto(str) {
    return String(str || "")
        .toUpperCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/\s+/g, " ")
        .trim();
}

export function esSeguimientoBO(comentario) {
    const norm = normalizarTexto(comentario);
    return norm === "BO" || norm === "B.O." || norm === "B.O" || norm === "BACK ORDER" || norm === "BACKORDER";
}

function formatearIsoADmy(iso) {
    const p = String(iso || "").split("-");
    return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : String(iso || "");
}

function fechaCortaHoy() {
    return new Date().toLocaleDateString("es-MX", { day: "2-digit", month: "2-digit" });
}

function fechaModStr() {
    return new Date().toLocaleString("es-MX", {
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit"
    });
}

function fechaAccesoStr() {
    return new Date().toLocaleString("es-MX", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit"
    });
}

function parseFechaModOrden(str) {
    const raw = String(str || "").trim();
    if (!raw) return 0;
    const m = raw.match(/(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?(?:[,\s]+(\d{1,2}):(\d{2}))?/);
    if (!m) return 0;
    const dia = parseInt(m[1], 10) || 0;
    const mes = parseInt(m[2], 10) || 0;
    let anio = m[3] ? parseInt(m[3], 10) : new Date().getFullYear();
    if (anio < 100) anio += 2000;
    const hora = parseInt(m[4] || "0", 10);
    const min = parseInt(m[5] || "0", 10);
    return new Date(anio, mes - 1, dia, hora, min).getTime() || 0;
}

function getPastelColor(texto) {
    if (!texto || texto.trim() === "") return "";
    let hash = 0;
    const limpio = texto.toLowerCase().trim();
    for (let i = 0; i < limpio.length; i++) {
        hash = limpio.charCodeAt(i) + ((hash << 5) - hash);
    }
    return `hsl(${Math.abs(hash) % 360}, 45%, 96%)`;
}

function obtenerImporteFila(fila) {
    const raw = fila["Importe  S/iva "]
        ?? fila["Importe S/iva "]
        ?? fila["Importe S/iva"]
        ?? fila["Importe"]
        ?? "0";
    return parseFloat(String(raw).replace(/[^0-9.-]+/g, "")) || 0;
}

function extraerCampoPorClaves(fila, regexClave) {
    if (!fila || typeof fila !== "object") return "";
    for (const k of Object.keys(fila)) {
        if (regexClave.test(normalizarTexto(k))) {
            const val = String(fila[k] ?? "").trim();
            if (val) return val;
        }
    }
    return "";
}

function extraerPlacasFila(fila) {
    return extraerCampoPorClaves(fila, /\bPLACAS?\b/);
}

function extraerVinFila(fila) {
    return extraerCampoPorClaves(fila, /\b(VIN|NIV|SERIE|NO\.?\s*SERIE|CHASIS)\b/);
}

function claseBadgeEstatus(est) {
    if (est === ESTATUS_PIEZA.EN_PEDIDO) return "pedido";
    if (est === ESTATUS_PIEZA.PIEZA_INCOMPLETA) return "incompleto";
    if (est === ESTATUS_PIEZA.PIEZA_LLEGO) return "llego";
    if (est === ESTATUS_PIEZA.CITADA) return "citada";
    if (est === ESTATUS_PIEZA.UNIDAD_LLEGO) return "unidad-llego";
    if (est === ESTATUS_PIEZA.NO_SHOW) return "noshow";
    return "neutro";
}

function toastOrdenes(mensaje, icono = "success") {
    if (window.Swal) {
        Swal.fire({
            toast: true,
            position: "top-end",
            icon: icono,
            title: mensaje,
            showConfirmButton: false,
            timer: 2800
        });
    }
}

function copiarTablaHtml(idTabla, mensajeOk) {
    const tabla = document.getElementById(idTabla);
    if (!tabla) return;
    const range = document.createRange();
    range.selectNode(tabla);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    document.execCommand("copy");
    sel.removeAllRanges();
    toastOrdenes(mensajeOk || "Copiado al portapapeles", "info");
}

function leerDatosNota(orden) {
    const n = dbNotas?.[orden];
    return {
        comentario: n?.comentario || "",
        observaciones: n?.observaciones || "",
        fecha: n?.fecha || "",
        modificado_por: n?.modificado_por || "",
        estatus_pieza: n?.estatus_pieza || "",
        fecha_pedido: n?.fecha_pedido || "",
        fecha_llegada_pieza: n?.fecha_llegada_pieza || "",
        confirmado_por: n?.confirmado_por || "",
        fecha_incompleto: n?.fecha_incompleto || "",
        incompleto_por: n?.incompleto_por || "",
        detalle_incompleto: n?.detalle_incompleto || "",
        fecha_cita: n?.fecha_cita || "",
        llegada_verificada_fecha: n?.llegada_verificada_fecha || "",
        carga_garantia: n?.carga_garantia || "",
        fecha_pendiente_carga: n?.fecha_pendiente_carga || "",
        fecha_carga_garantia: n?.fecha_carga_garantia || "",
        cargada_por: n?.cargada_por || ""
    };
}

function perteneceATab(tab, letra, notas) {
    if (tab === "pedido") {
        return notas.estatus_pieza === ESTATUS_PIEZA.EN_PEDIDO;
    }
    if (tab === "incompletos") {
        return letra === "A" && notas.estatus_pieza === ESTATUS_PIEZA.PIEZA_INCOMPLETA;
    }
    if (tab === "bo") {
        return esSeguimientoBO(notas.comentario);
    }
    if (tab === "garantias") {
        return letra === "G" && notas.carga_garantia === ESTADO_CARGA_GARANTIA.PENDIENTE;
    }
    return false;
}

// =========================================================================
// CACHÉ LOCAL DE EXCEL + PERFIL Y REGISTRO DE ACCESO YCD0
// =========================================================================
function guardarCacheExcelLocal(fechaSubida, datosJsonStr) {
    try {
        localStorage.setItem(CACHE_EXCEL_META_KEY, fechaSubida || "");
        localStorage.setItem(CACHE_EXCEL_KEY, datosJsonStr || "");
    } catch (_) { /* cuota llena */ }
}

function cargarCacheExcelLocal() {
    try {
        const fecha = localStorage.getItem(CACHE_EXCEL_META_KEY);
        const raw = localStorage.getItem(CACHE_EXCEL_KEY);
        if (fecha && raw) return { fecha, datos: JSON.parse(raw) };
    } catch (_) { /* sin caché */ }
    return null;
}

async function obtenerExcelDesdeNube() {
    const snap = await get(ref(dbOrdenes, "excel_compartido"));
    const datosEnNube = snap.val();
    if (datosEnNube && datosEnNube.datos_json) {
        const datos = JSON.parse(datosEnNube.datos_json);
        const fecha = datosEnNube.fecha_subida || "Actualizado";
        guardarCacheExcelLocal(fecha, datosEnNube.datos_json);
        return { datos, fecha };
    }
    return { datos: null, fecha: "" };
}

async function cargarPerfilYCD0() {
    try {
        const snap = await get(ref(dbOrdenes, `usuarios/${CLAVE_USUARIO}`));
        const val = snap.val();
        if (val && typeof val === "object") {
            claveRealFirebase = CLAVE_USUARIO;
            if (val.nombre) nombreUsuario = String(val.nombre).trim();
            return;
        }

        const allSnap = await get(ref(dbOrdenes, "usuarios"));
        const todos = allSnap.val() || {};
        for (const [k, u] of Object.entries(todos)) {
            if (String(k).trim().toUpperCase() === CLAVE_USUARIO && u) {
                claveRealFirebase = k;
                if (u.nombre) nombreUsuario = String(u.nombre).trim();
                break;
            }
        }
    } catch (err) {
        console.warn("No se pudo leer perfil YCD0 en Órdenes:", err);
    }
}

export async function registrarAccesoYCD0() {
    if (accesoRegistradoEnSesion || window.modoPrueba) return;
    accesoRegistradoEnSesion = true;
    try {
        await update(ref(dbOrdenes, `usuarios/${claveRealFirebase}`), {
            ultimo_acceso: fechaAccesoStr(),
            timestamp_acceso: Date.now()
        });
    } catch (err) {
        accesoRegistradoEnSesion = false;
        console.warn("No se pudo actualizar último acceso de YCD0:", err);
    }
}

// =========================================================================
// CONTEOS GLOBALES, BADGE EN MENÚ Y SINCRONIZACIÓN CON LEPA
// =========================================================================
export function obtenerResumenOrdenesRefacciones() {
    return { ...resumenConteosGlobal };
}

function recalcularConteosGlobales() {
    const pedidos = [];
    const incompletos = [];
    const bos = [];
    const garantias = [];

    if (Array.isArray(rawExcelData)) {
        for (let i = 0; i < rawExcelData.length; i++) {
            const fila = rawExcelData[i];
            const orden = String(fila["Orden"] || "").trim().toUpperCase();
            if (orden.length <= 1) continue;
            const letra = orden.charAt(0);
            if (!METADATOS_SECCIONES[letra]) continue;

            const notas = leerDatosNota(orden);
            const dias = parseFloat(fila["Dias"]) || 0;
            const cliente = String(fila["Nombre"] || "Sin Nombre");
            const itemCorto = { orden, letra, cliente, dias };

            if (perteneceATab("pedido", letra, notas)) pedidos.push(itemCorto);
            if (perteneceATab("incompletos", letra, notas)) incompletos.push(itemCorto);
            if (perteneceATab("bo", letra, notas)) bos.push(itemCorto);
            if (perteneceATab("garantias", letra, notas)) garantias.push(itemCorto);
        }
    }

    pedidos.sort((a, b) => b.dias - a.dias);
    incompletos.sort((a, b) => b.dias - a.dias);
    bos.sort((a, b) => b.dias - a.dias);
    garantias.sort((a, b) => b.dias - a.dias);

    resumenConteosGlobal = {
        enPedido: pedidos.length,
        siniestrosIncompletos: incompletos.length,
        backOrder: bos.length,
        pendienteCargar: garantias.length,
        topEnPedido: pedidos.slice(0, 5),
        topSiniestrosIncompletos: incompletos.slice(0, 5),
        topBackOrder: bos.slice(0, 5),
        topPendienteCargar: garantias.slice(0, 5),
        fechaExcel: excelFechaCargada || ""
    };

    // Badge en el menú lateral: suma de acciones pendientes (En Pedido + Siniestros Incompletos + Garantías Pendiente de Cargar)
    const badge = document.getElementById("badge-nav-ordenes");
    if (badge) {
        const totalAccionable = pedidos.length + incompletos.length + garantias.length;
        badge.textContent = totalAccionable > 99 ? "99+" : String(totalAccionable);
        badge.classList.toggle("ord-oculto", totalAccionable <= 0);
    }

    // Contadores de las 4 sub-pestañas si la vista está montada
    const cPed = q("#ord-tab-count-pedido");
    const cInc = q("#ord-tab-count-incompletos");
    const cBo = q("#ord-tab-count-bo");
    const cGar = q("#ord-tab-count-garantias");
    if (cPed) cPed.textContent = String(pedidos.length);
    if (cInc) {
        cInc.textContent = String(incompletos.length);
        q("#ord-subtab-incompletos")?.classList.toggle("has-warn", incompletos.length > 0);
    }
    if (cBo) {
        cBo.textContent = String(bos.length);
        q("#ord-subtab-bo")?.classList.toggle("has-bo", bos.length > 0);
    }
    if (cGar) {
        cGar.textContent = String(garantias.length);
        q("#ord-subtab-garantias")?.classList.toggle("has-alert", garantias.length > 0);
    }

    // Notificar a Lepa en tiempo real
    if (typeof window.actualizarDatosOrdenesLepa === "function") {
        window.actualizarDatosOrdenesLepa(resumenConteosGlobal);
    }
}

// =========================================================================
// MONITOR EN TIEMPO REAL (INICIA EN ARRANQUE PARA BADGE Y LEPA)
// =========================================================================
async function cargarExcelDesdeNube() {
    const { datos, fecha } = await obtenerExcelDesdeNube();
    if (datos) {
        rawExcelData = datos;
        excelFechaCargada = fecha;
    } else {
        rawExcelData = null;
        excelFechaCargada = "";
    }
    recalcularConteosGlobales();
    if (vistaMontada) refrescarVistaCompleta();
}

export function inicializarMonitorOrdenesPedidos() {
    if (monitorIniciado) return;
    monitorIniciado = true;

    cargarPerfilYCD0();

    const cacheLocal = cargarCacheExcelLocal();
    if (cacheLocal && Array.isArray(cacheLocal.datos)) {
        rawExcelData = cacheLocal.datos;
        excelFechaCargada = cacheLocal.fecha;
    }

    const notasRef = ref(dbOrdenes, "notas");
    const onNotaCambio = (childSnap) => {
        dbNotas[childSnap.key] = childSnap.val() || {};
        if (!notasInicialesListas) return;
        recalcularConteosGlobales();
        if (vistaMontada && rawExcelData) analizarDatos(rawExcelData);
    };

    onChildAdded(notasRef, (s) => {
        if (!notasInicialesListas) {
            dbNotas[s.key] = s.val() || {};
            return;
        }
        onNotaCambio(s);
    });
    onChildChanged(notasRef, onNotaCambio);
    onChildRemoved(notasRef, (s) => {
        delete dbNotas[s.key];
        if (!notasInicialesListas) return;
        recalcularConteosGlobales();
        if (vistaMontada && rawExcelData) analizarDatos(rawExcelData);
    });
    onValue(notasRef, () => {
        notasInicialesListas = true;
        recalcularConteosGlobales();
        if (vistaMontada && rawExcelData) analizarDatos(rawExcelData);
    }, (err) => console.error("Error leyendo notas de órdenes:", err), { onlyOnce: true });

    onValue(ref(dbOrdenes, "excel_meta"), (snap) => {
        const meta = snap.val();
        if (meta?.fecha_subida) {
            if (meta.fecha_subida !== excelFechaCargada || !rawExcelData) {
                cargarExcelDesdeNube().catch(console.error);
            } else {
                recalcularConteosGlobales();
                if (vistaMontada) refrescarVistaCompleta();
            }
        } else if (!rawExcelData) {
            cargarExcelDesdeNube().catch(console.error);
        } else {
            get(ref(dbOrdenes, "excel_compartido/fecha_subida")).then((fSnap) => {
                const fRemota = fSnap.val();
                if (fRemota && fRemota !== excelFechaCargada) {
                    cargarExcelDesdeNube().catch(() => {});
                }
            }).catch(() => {});
        }
    }, () => {
        const elCarga = q("#ord-ultima-carga");
        if (elCarga) elCarga.textContent = "Sin conexión";
    });
}

// =========================================================================
// ACCIONES EN FIREBASE:
//   1. confirmarLlegadaPieza -> marca "Pieza Llegó" (notifica a Citas igual)
//      y si es Garantías (G), activa proceso paralelo "Pendiente de Cargar".
//   2. marcarGarantiaCargada -> cierra el proceso paralelo de Garantías
//      SIN modificar `estatus_pieza` ni afectar a Citas.
// =========================================================================
export async function confirmarLlegadaPieza(orden) {
    if (window.modoPrueba) {
        Swal.fire("Modo Prueba", "Desactiva el Modo Prueba (2099) para confirmar llegadas en la nube.", "info");
        return false;
    }

    const ordenLimpia = String(orden || "").trim().toUpperCase();
    if (!ordenLimpia) return false;

    const esGarantia = ordenLimpia.charAt(0) === "G";
    const esSiniestro = ordenLimpia.charAt(0) === "A";
    const ahoraStr = fechaModStr();
    const updates = {};
    updates[`notas/${ordenLimpia}/estatus_pieza`] = ESTATUS_PIEZA.PIEZA_LLEGO;
    updates[`notas/${ordenLimpia}/fecha_llegada_pieza`] = ahoraStr;
    updates[`notas/${ordenLimpia}/confirmado_por`] = nombreUsuario;
    updates[`notas/${ordenLimpia}/detalle_incompleto`] = null;
    updates[`notas/${ordenLimpia}/modificado_por`] = nombreUsuario;
    updates[`notas/${ordenLimpia}/fecha`] = ahoraStr;

    // Proceso paralelo exclusivo de Garantías (no altera estatus_pieza ni el flujo de Citas)
    if (esGarantia) {
        updates[`notas/${ordenLimpia}/carga_garantia`] = ESTADO_CARGA_GARANTIA.PENDIENTE;
        updates[`notas/${ordenLimpia}/fecha_pendiente_carga`] = ahoraStr;
    }

    try {
        await update(ref(dbOrdenes), updates);
        toastOrdenes(
            esGarantia
                ? `Pieza confirmada en ${ordenLimpia}. Enviada a Citas y movida a Pendiente de Cargar.`
                : (esSiniestro
                    ? `Llegada completa confirmada en Siniestro ${ordenLimpia}.`
                    : `Pieza confirmada en ${ordenLimpia}. Enviada a Citas.`),
            "success"
        );
        return true;
    } catch (err) {
        console.error("Error al confirmar llegada:", err);
        Swal.fire("Error", "No se pudo confirmar la llegada en la nube: " + (err?.message || err), "error");
        return false;
    }
}

export async function marcarLlegadaIncompletaSiniestro(orden, itemInfo = null) {
    if (window.modoPrueba) {
        Swal.fire("Modo Prueba", "Desactiva el Modo Prueba (2099) para registrar llegadas incompletas en la nube.", "info");
        return false;
    }

    const ordenLimpia = String(orden || "").trim().toUpperCase();
    if (!ordenLimpia || ordenLimpia.charAt(0) !== "A") {
        toastOrdenes("Esta opción aplica únicamente para órdenes de Siniestros (A).", "info");
        return false;
    }

    const notaActual = dbNotas?.[ordenLimpia] || {};
    const detallePrevio = String(notaActual.detalle_incompleto || "").trim();
    let detalleNuevo = detallePrevio;

    if (window.Swal) {
        const subDetalle = itemInfo
            ? `<p style="margin:4px 0 10px; font-size:0.84rem; color:#5c5950;"><b>${escapeHTML(ordenLimpia)}</b> · ${escapeHTML(itemInfo.nombre || "")} (${escapeHTML(itemInfo.asesor || "")})</p>`
            : `<p style="margin:4px 0 10px; font-size:0.84rem; color:#5c5950;">Orden de Siniestros <b>${escapeHTML(ordenLimpia)}</b></p>`;

        const res = await Swal.fire({
            title: detallePrevio ? "Editar faltante del pedido" : "Marcar pedido como Llegó Incompleto",
            html: `${subDetalle}<p style="margin:0 0 8px; font-size:0.78rem; color:#7c5206;">Anota qué pieza(s) faltan para que Siniestros (Williams) lo vea al instante. El comentario escrito por Siniestros se conservará.</p>`,
            input: "text",
            inputValue: detallePrevio,
            inputPlaceholder: "Ej. Falta fascia delantera y faro izquierdo...",
            showCancelButton: true,
            confirmButtonText: "Guardar como Incompleto",
            cancelButtonText: "Cancelar",
            confirmButtonColor: "#c2410c"
        });
        if (!res.isConfirmed) return false;
        detalleNuevo = String(res.value || "").trim();
    }

    const ahoraStr = fechaModStr();
    const updates = {};
    updates[`notas/${ordenLimpia}/estatus_pieza`] = ESTATUS_PIEZA.PIEZA_INCOMPLETA;
    updates[`notas/${ordenLimpia}/detalle_incompleto`] = detalleNuevo;
    updates[`notas/${ordenLimpia}/fecha_incompleto`] = ahoraStr;
    updates[`notas/${ordenLimpia}/incompleto_por`] = nombreUsuario;
    updates[`notas/${ordenLimpia}/modificado_por`] = nombreUsuario;
    updates[`notas/${ordenLimpia}/fecha`] = ahoraStr;

    try {
        await update(ref(dbOrdenes), updates);
        toastOrdenes(`Siniestro ${ordenLimpia} marcado como Llegó Incompleto → movido a Incompletos (Siniestros).`, "warning");
        return true;
    } catch (err) {
        console.error("Error al marcar llegada incompleta:", err);
        Swal.fire("Error", "No se pudo actualizar en la nube: " + (err?.message || err), "error");
        return false;
    }
}

export async function marcarGarantiaCargada(orden, itemInfo = null) {
    if (window.modoPrueba) {
        Swal.fire("Modo Prueba", "Desactiva el Modo Prueba (2099) para registrar la carga en la nube.", "info");
        return false;
    }

    const ordenLimpia = String(orden || "").trim().toUpperCase();
    if (!ordenLimpia) return false;

    if (window.Swal) {
        const detalle = itemInfo
            ? `<p style="margin:6px 0 0; font-size:0.86rem; color:#5c5950;"><b>${escapeHTML(ordenLimpia)}</b> · ${escapeHTML(itemInfo.nombre || "")} (${escapeHTML(itemInfo.asesor || "")})</p>`
            : `<p style="margin:6px 0 0; font-size:0.86rem; color:#5c5950;">Orden <b>${escapeHTML(ordenLimpia)}</b></p>`;

        const conf = await Swal.fire({
            title: "¿Confirmar garantía cargada?",
            html: `${detalle}<p style="margin:10px 0 0; font-size:0.8rem; color:#5c5950;">Esta orden saldrá de <b>Pendiente de Cargar</b> sin afectar el estatus de Citas.</p>`,
            icon: "question",
            showCancelButton: true,
            confirmButtonText: "Sí, marcar como cargada",
            cancelButtonText: "Cancelar",
            confirmButtonColor: "#256d47"
        });
        if (!conf.isConfirmed) return false;
    }

    const ahoraStr = fechaModStr();
    const updates = {};
    // Solo toca campos del proceso paralelo de carga de garantías (estatus_pieza queda intacto)
    updates[`notas/${ordenLimpia}/carga_garantia`] = ESTADO_CARGA_GARANTIA.CARGADA;
    updates[`notas/${ordenLimpia}/fecha_carga_garantia`] = ahoraStr;
    updates[`notas/${ordenLimpia}/cargada_por`] = nombreUsuario;

    try {
        await update(ref(dbOrdenes), updates);
        toastOrdenes(`Garantía ${ordenLimpia} marcada como cargada.`, "success");
        return true;
    } catch (err) {
        console.error("Error al marcar garantía cargada:", err);
        Swal.fire("Error", "No se pudo actualizar en la nube: " + (err?.message || err), "error");
        return false;
    }
}

async function publicarAvisoGeneral(texto) {
    if (window.modoPrueba) {
        Swal.fire("Modo Prueba", "Desactiva el Modo Prueba (2099) para publicar avisos.", "info");
        return;
    }
    const fechaActual = new Date().toLocaleString("es-MX", {
        day: "2-digit",
        month: "short",
        hour: "2-digit",
        minute: "2-digit"
    });
    await push(ref(dbOrdenes, "comentarios_generales"), {
        autor: nombreUsuario,
        texto,
        fecha: fechaActual,
        timestamp: serverTimestamp()
    });
}

function exportarOrdenesVisiblesExcel() {
    if (!rawExcelData || rawExcelData.length === 0 || indiceOrdenesVisibles.size === 0) {
        toastOrdenes("No hay órdenes visibles para exportar.", "info");
        return;
    }
    if (!window.XLSX) {
        Swal.fire("Error", "Librería Excel (XLSX) no disponible.", "error");
        return;
    }

    const dataAExportar = [];
    rawExcelData.forEach((fila) => {
        const orden = String(fila["Orden"] || "").trim().toUpperCase();
        if (!indiceOrdenesVisibles.has(orden)) return;
        const notas = leerDatosNota(orden);
        const filaSanitizada = {};
        Object.entries(fila).forEach(([k, v]) => {
            filaSanitizada[k] = sanitizeExcelCell(v);
        });
        dataAExportar.push({
            ...filaSanitizada,
            "Estatus": sanitizeExcelCell(notas.estatus_pieza || ""),
            "Faltante Siniestros": sanitizeExcelCell(notas.detalle_incompleto || ""),
            "Proceso Garantía": sanitizeExcelCell(notas.carga_garantia || ""),
            "Fecha Cita": sanitizeExcelCell(notas.fecha_cita ? formatearIsoADmy(notas.fecha_cita) : ""),
            "Seguimiento": sanitizeExcelCell(notas.comentario || ""),
            "Comentarios": sanitizeExcelCell(notas.observaciones || ""),
            "Autor Comentario": sanitizeExcelCell(notas.modificado_por || ""),
            "Fecha Mod.": sanitizeExcelCell(notas.fecha || "")
        });
    });

    if (dataAExportar.length === 0) {
        toastOrdenes("No hay órdenes visibles para exportar.", "info");
        return;
    }

    const prefijo = tabActivo === "bo"
        ? "Ordenes_BackOrder"
        : (tabActivo === "garantias"
            ? "Garantias_Pendiente_Cargar"
            : (tabActivo === "incompletos" ? "Siniestros_Incompletos" : "Ordenes_En_Pedido"));
    const hoja = tabActivo === "bo"
        ? "BackOrder"
        : (tabActivo === "garantias"
            ? "Pendiente_Cargar"
            : (tabActivo === "incompletos" ? "Siniestros_Incompletos" : "En_Pedido"));

    const wb = window.XLSX.utils.book_new();
    window.XLSX.utils.book_append_sheet(wb, window.XLSX.utils.json_to_sheet(dataAExportar), hoja);
    const fecha = new Date().toLocaleDateString("es-MX").replace(/\//g, "-");
    window.XLSX.writeFile(wb, `${prefijo}_${fecha}.xlsx`);
    toastOrdenes("Excel exportado correctamente", "success");
}

// =========================================================================
// PLANTILLA Y RENDERIZADO (SIN TARJETAS KPI + 3 SECCIONES SEPARADAS)
// =========================================================================
function htmlEstructuraBase() {
    return `
        <div class="ord-wrap">
            <div class="ord-toolbar">
                <div class="ord-toolbar-info">
                    <span class="ord-sync-pill">
                        <span class="ord-sync-dot"></span>
                        <span>Última carga Excel: <strong id="ord-ultima-carga">Cargando...</strong></span>
                    </span>
                    <span class="ord-scope-pill" id="ord-scope-pill">Refacciones · En Pedido</span>
                </div>

                <div class="ord-toolbar-actions">
                    <button type="button" class="btn-pildora ord-btn-sm" id="ord-btn-toggle-avisos">
                        Avisos <span class="ord-avisos-count ord-oculto" id="ord-avisos-count">0</span>
                    </button>
                    <button type="button" class="btn-pildora ord-btn-sm" id="ord-btn-export">Exportar Excel</button>
                </div>
            </div>

            <div class="ord-subtabs" role="tablist" aria-label="Secciones de Control de Órdenes">
                <button type="button" class="ord-subtab activo" id="ord-subtab-pedido" data-tab="pedido" role="tab">
                    <span>En Pedido</span>
                    <span class="ord-subtab-count" id="ord-tab-count-pedido">0</span>
                </button>
                <button type="button" class="ord-subtab" id="ord-subtab-incompletos" data-tab="incompletos" role="tab">
                    <span>Incompletos (Siniestros)</span>
                    <span class="ord-subtab-count" id="ord-tab-count-incompletos">0</span>
                </button>
                <button type="button" class="ord-subtab" id="ord-subtab-bo" data-tab="bo" role="tab">
                    <span>Back Order (BO)</span>
                    <span class="ord-subtab-count" id="ord-tab-count-bo">0</span>
                </button>
                <button type="button" class="ord-subtab" id="ord-subtab-garantias" data-tab="garantias" role="tab">
                    <span>Pendiente de Cargar (Garantías)</span>
                    <span class="ord-subtab-count" id="ord-tab-count-garantias">0</span>
                </button>
            </div>

            <div class="ord-avisos-card ord-oculto" id="ord-avisos-panel">
                <div class="ord-avisos-head">
                    <div>
                        <strong>Tablero de Avisos Generales</strong>
                        <span class="ord-avisos-sub">Últimos 30 avisos del equipo de Órdenes</span>
                    </div>
                    <button type="button" class="ord-btn-cerrar-x" id="ord-close-avisos">✕</button>
                </div>
                <div class="ord-avisos-lista" id="ord-avisos-lista">
                    <div class="ord-vacio-mini">Cargando avisos...</div>
                </div>
                <div class="ord-avisos-form">
                    <input type="text" id="ord-nuevo-aviso" class="ord-input-texto" placeholder="Escribe un aviso o actualización para el equipo..." autocomplete="off">
                    <button type="button" id="ord-btn-enviar-aviso" class="btn-oscuro ord-btn-sm">Enviar</button>
                </div>
            </div>

            <div class="ord-controls-bar ord-oculto" id="ord-controls-bar">
                <input type="search" id="ord-ctrl-buscar" class="ord-search-input" placeholder="Buscar orden, cliente, placas, VIN o asesor..." autocomplete="off">

                <label class="ord-control-group">
                    <span>Asesor:</span>
                    <select id="ord-ctrl-asesor" class="ord-ctrl-select">
                        <option value="">Todos los asesores</option>
                    </select>
                </label>

                <label class="ord-control-group" id="ord-ctrl-semaforo-wrap">
                    <span>Antigüedad:</span>
                    <select id="ord-ctrl-semaforo" class="ord-ctrl-select">
                        <option value="todos">Todas</option>
                        <option value="verde">Verde (&lt; 15 días)</option>
                        <option value="amarillo">Amarillo (15-29 días)</option>
                        <option value="rojo">Rojo (≥ 30 días)</option>
                        <option value="bo">Back Order (BO)</option>
                    </select>
                </label>

                <label class="ord-control-group">
                    <span>Ordenar por:</span>
                    <select id="ord-ctrl-ordenar" class="ord-ctrl-select">
                        <option value="dias:desc">Días (Mayor a menor)</option>
                        <option value="dias:asc">Días (Menor a mayor)</option>
                        <option value="asesor:asc">Asesor (A → Z)</option>
                        <option value="fecha:desc">Fecha Mod. (Más reciente)</option>
                        <option value="fecha:asc">Fecha Mod. (Más antigua)</option>
                        <option value="importe:desc">Importe (Mayor a menor)</option>
                    </select>
                </label>

                <button type="button" class="btn-pildora ord-btn-sm ord-oculto" id="ord-btn-toggle-all">
                    Expandir todas
                </button>

                <button type="button" class="btn-pildora ord-btn-sm ord-oculto" id="ord-btn-reset-ctrl" style="color:var(--color-error); border-color:var(--color-error);">
                    Limpiar
                </button>
            </div>

            <div class="ord-filter-banner ord-oculto" id="ord-filter-banner">
                <span>Filtros de Seguimiento activos en <strong id="ord-filtros-seccion"></strong> (ocultando <strong id="ord-filtros-count">0</strong> estatus).</span>
                <button type="button" class="btn-pildora ord-btn-sm" id="ord-btn-clear-filters" style="color:var(--color-error); border-color:var(--color-error);">Quitar Filtros</button>
            </div>

            <div class="ord-empty-state ord-oculto" id="ord-empty-state">
                <div class="ord-empty-title" id="ord-empty-title">Sin piezas pendientes en pedido</div>
                <div class="ord-empty-sub" id="ord-empty-sub">Cuando Garantías o Normales marquen una orden como "En Pedido", aparecerá aquí para confirmar su llegada.</div>
            </div>

            <div class="ord-dashboard" id="ord-dashboard"></div>
        </div>
    `;
}

function indicadorOrden(sortCfg, campo) {
    if (sortCfg.campo !== campo) return '<span class="ord-sort-ind">⇅</span>';
    return `<span class="ord-sort-ind">${sortCfg.dir === "asc" ? "▲" : "▼"}</span>`;
}

function ordenarListaOrdenes(ordenes, sortCfg) {
    const mult = sortCfg.dir === "asc" ? 1 : -1;
    ordenes.sort((a, b) => {
        if (sortCfg.campo === "asesor") {
            const cmp = a.asesor.localeCompare(b.asesor);
            return cmp !== 0 ? cmp * mult : b.dias - a.dias;
        }
        if (sortCfg.campo === "fecha") {
            const cmp = (a.fecha_mod_ts || 0) - (b.fecha_mod_ts || 0);
            return cmp !== 0 ? cmp * mult : b.dias - a.dias;
        }
        if (sortCfg.campo === "importe") return (a.importe - b.importe) * mult;
        return (a.dias - b.dias) * mult;
    });
}

function htmlCeldaAccionPorTab(item) {
    const esSiniestro = item.letra === "A";

    if (tabActivo === "pedido") {
        return `
            <div class="ord-estatus-stack">
                <span class="ord-est-pill pedido">En Pedido</span>
                ${item.fecha_pedido ? `<small class="ord-est-meta">${escapeHTML(item.fecha_pedido)}</small>` : ""}
                <div class="ord-btn-col">
                    <button type="button" class="btn-oscuro ord-btn-mini" data-action="confirmar-pieza" data-orden="${escapeHTML(item.orden)}">
                        ${esSiniestro ? "✓ Llegó Completo" : "✓ Confirmar llegada"}
                    </button>
                    ${esSiniestro ? `
                        <button type="button" class="btn-pildora ord-btn-mini ord-btn-incompleto" data-action="marcar-incompleto" data-orden="${escapeHTML(item.orden)}">
                            ⚠ Llegó Incompleto
                        </button>
                    ` : ""}
                </div>
            </div>
        `;
    }

    if (tabActivo === "incompletos") {
        return `
            <div class="ord-estatus-stack">
                <span class="ord-est-pill incompleto">⚠ Llegó Incompleto</span>
                ${item.fecha_incompleto ? `<small class="ord-est-meta">Registrado: ${escapeHTML(item.fecha_incompleto)}</small>` : ""}
                ${item.detalle_incompleto ? `<div class="ord-faltante-note">Falta: ${escapeHTML(item.detalle_incompleto)}</div>` : ""}
                <div class="ord-btn-col">
                    <button type="button" class="btn-oscuro ord-btn-mini ord-btn-cargar-garantia" data-action="confirmar-pieza" data-orden="${escapeHTML(item.orden)}">
                        ✓ Confirmar llegada completa
                    </button>
                    <button type="button" class="btn-pildora ord-btn-mini ord-btn-incompleto" data-action="marcar-incompleto" data-orden="${escapeHTML(item.orden)}">
                        ✎ ${item.detalle_incompleto ? "Editar faltante" : "Anotar faltante"}
                    </button>
                </div>
            </div>
        `;
    }

    if (tabActivo === "bo") {
        const est = item.estatus_pieza || "";
        const pillEstatus = est
            ? `<span class="ord-est-pill ${claseBadgeEstatus(est)}">${escapeHTML(est)}</span>`
            : `<span class="ord-est-pill bo">Back Order</span>`;
        const btnConfirm = est === ESTATUS_PIEZA.EN_PEDIDO
            ? `<button type="button" class="btn-oscuro ord-btn-mini" data-action="confirmar-pieza" data-orden="${escapeHTML(item.orden)}">${esSiniestro ? "✓ Llegó Completo" : "✓ Confirmar llegada"}</button>`
            : (esSiniestro && est === ESTATUS_PIEZA.PIEZA_INCOMPLETA
                ? `<button type="button" class="btn-oscuro ord-btn-mini ord-btn-cargar-garantia" data-action="confirmar-pieza" data-orden="${escapeHTML(item.orden)}">✓ Llegó Completo</button>`
                : "");
        const btnInc = esSiniestro && est === ESTATUS_PIEZA.EN_PEDIDO
            ? `<button type="button" class="btn-pildora ord-btn-mini ord-btn-incompleto" data-action="marcar-incompleto" data-orden="${escapeHTML(item.orden)}">⚠ Llegó Incompleto</button>`
            : "";
        return `
            <div class="ord-estatus-stack">
                ${pillEstatus}
                ${item.fecha_pedido && est === ESTATUS_PIEZA.EN_PEDIDO ? `<small class="ord-est-meta">Pedido: ${escapeHTML(item.fecha_pedido)}</small>` : ""}
                ${esSiniestro && est === ESTATUS_PIEZA.PIEZA_INCOMPLETA && item.detalle_incompleto ? `<div class="ord-faltante-note">Falta: ${escapeHTML(item.detalle_incompleto)}</div>` : ""}
                ${btnConfirm}
                ${btnInc}
            </div>
        `;
    }

    // tabActivo === "garantias" (Pendiente de Cargar)
    const estCitas = item.estatus_pieza || ESTATUS_PIEZA.PIEZA_LLEGO;
    const metaFecha = item.fecha_pendiente_carga || item.fecha_llegada_pieza || "";
    const metaCita = estCitas === ESTATUS_PIEZA.CITADA && item.fecha_cita
        ? ` · Cita ${formatearIsoADmy(item.fecha_cita)}`
        : "";
    return `
        <div class="ord-estatus-stack">
            <span class="ord-est-pill pendiente-carga">Pendiente de Cargar</span>
            <small class="ord-est-meta">Citas: <strong>${escapeHTML(estCitas)}</strong>${escapeHTML(metaCita)}</small>
            ${metaFecha ? `<small class="ord-est-meta">Llegó: ${escapeHTML(metaFecha)}</small>` : ""}
            <button type="button" class="btn-oscuro ord-btn-mini ord-btn-cargar-garantia" data-action="marcar-cargada" data-orden="${escapeHTML(item.orden)}">
                ✓ Marcar como Cargada
            </button>
        </div>
    `;
}

function htmlTablaSeccion(key, sec, sortCfg, tieneFiltro) {
    const tituloColAccion = tabActivo === "pedido"
        ? "Confirmar Pieza"
        : (tabActivo === "incompletos"
            ? "Pedido Incompleto"
            : (tabActivo === "bo" ? "Estatus / Acción" : "Carga de Garantía"));

    const filasHtml = sec.ordenes.map((item) => {
        const badgeClass = item.semaforo === "bo"
            ? "bo"
            : (item.semaforo === "verde" ? "ok" : (item.semaforo === "amarillo" ? "warn" : "alert"));
        const bgColor = getPastelColor(item.comentario);
        const rowStyle = bgColor ? `style="background-color:${bgColor};"` : "";
        const subInfoAuto = item.placas || item.vin
            ? `<div class="ord-sub-vehiculo">${item.placas ? `Placas: <strong>${escapeHTML(item.placas)}</strong>` : ""}${item.placas && item.vin ? " · " : ""}${item.vin ? `VIN: ${escapeHTML(item.vin)}` : ""}</div>`
            : "";

        return `
            <tr id="ord-row-${escapeHTML(item.orden)}" ${rowStyle}>
                <td class="ord-cell-orden"><strong>${escapeHTML(item.orden)}</strong></td>
                <td>${escapeHTML(item.nombre)}${subInfoAuto}</td>
                <td><span class="ord-asesor-txt">${escapeHTML(item.asesor)}</span></td>
                <td style="text-align:center;">
                    <span class="ord-badge-dias ${badgeClass}">${item.semaforo === "bo" ? `BO · ${item.dias}d` : item.dias}</span>
                </td>
                <td class="ord-cell-money">${moneyFormat.format(item.importe)}</td>
                <td>${htmlCeldaAccionPorTab(item)}</td>
                <td><input type="text" class="ord-cell-input" readonly disabled value="${escapeHTML(item.comentario)}" placeholder="—"></td>
                <td><input type="text" class="ord-cell-input" readonly disabled value="${escapeHTML(item.observaciones)}" placeholder="—"></td>
                <td><span class="ord-autor-txt">${escapeHTML(item.autor || "—")}</span></td>
                <td class="ord-date-cell">${escapeHTML(item.fecha_mod || "")}</td>
            </tr>
        `;
    }).join("");

    const mostrarFiltroSeg = tabActivo !== "bo";

    return `
        <table class="ord-table">
            <thead>
                <tr>
                    <th>Orden</th>
                    <th>Cliente</th>
                    <th class="ord-th-sort ${sortCfg.campo === "asesor" ? "active" : ""}" data-action="sort" data-sec="${key}" data-campo="asesor" title="Clic para ordenar por Asesor">
                        Asesor ${indicadorOrden(sortCfg, "asesor")}
                    </th>
                    <th class="ord-th-sort ${sortCfg.campo === "dias" ? "active" : ""}" style="text-align:center;" data-action="sort" data-sec="${key}" data-campo="dias" title="Clic para ordenar por Días">
                        Días ${indicadorOrden(sortCfg, "dias")}
                    </th>
                    <th class="ord-th-sort ${sortCfg.campo === "importe" ? "active" : ""}" style="text-align:right;" data-action="sort" data-sec="${key}" data-campo="importe" title="Clic para ordenar por Importe">
                        Importe ${indicadorOrden(sortCfg, "importe")}
                    </th>
                    <th style="min-width:165px;">${tituloColAccion}</th>
                    <th style="min-width:140px;">
                        <div class="ord-th-filter-wrap">
                            <span>Seguimiento</span>
                            ${mostrarFiltroSeg ? `<button type="button" class="ord-btn-filter ${tieneFiltro ? "activo" : ""}" data-action="open-filter" data-sec="${key}" title="Filtrar por Seguimiento">${SVG_FILTRO}</button>` : ""}
                        </div>
                    </th>
                    <th style="min-width:165px;">Comentarios</th>
                    <th>Autor</th>
                    <th class="ord-th-sort ${sortCfg.campo === "fecha" ? "active" : ""}" data-action="sort" data-sec="${key}" data-campo="fecha" title="Clic para ordenar por Fecha de modificación">
                        Fecha Mod. ${indicadorOrden(sortCfg, "fecha")}
                    </th>
                </tr>
            </thead>
            <tbody>${filasHtml}</tbody>
        </table>
    `;
}

function q(sel) {
    return rootEl ? rootEl.querySelector(sel) : null;
}

function actualizarUiSubtabs() {
    const scopePill = q("#ord-scope-pill");
    const semWrap = q("#ord-ctrl-semaforo-wrap");

    ["pedido", "incompletos", "bo", "garantias"].forEach((t) => {
        q(`#ord-subtab-${t}`)?.classList.toggle("activo", tabActivo === t);
    });

    if (scopePill) {
        scopePill.textContent = tabActivo === "pedido"
            ? "Refacciones · En Pedido"
            : (tabActivo === "incompletos"
                ? "Refacciones · Siniestros con Pedido Incompleto"
                : (tabActivo === "bo" ? "Refacciones · Back Order (BO)" : "Refacciones · Garantías Pendiente de Cargar"));
    }

    if (semWrap) {
        semWrap.classList.toggle("ord-oculto", tabActivo === "bo");
        if (tabActivo === "bo" && filtrosRapidos.semaforo !== "todos") {
            filtrosRapidos.semaforo = "todos";
            const selSem = q("#ord-ctrl-semaforo");
            if (selSem) selSem.value = "todos";
        }
    }
}

function actualizarBannersYSelectores(asesoresSet) {
    const elBtnResetCtrl = q("#ord-btn-reset-ctrl");
    const elFilterBanner = q("#ord-filter-banner");
    const elFiltrosCount = q("#ord-filtros-count");
    const elFiltrosSeccion = q("#ord-filtros-seccion");
    const elCtrlAsesor = q("#ord-ctrl-asesor");

    const hayRapido = Boolean(filtrosRapidos.busqueda || filtrosRapidos.asesor || (tabActivo !== "bo" && filtrosRapidos.semaforo !== "todos"));
    if (elBtnResetCtrl) elBtnResetCtrl.classList.toggle("ord-oculto", !hayRapido);

    let total = 0;
    const secs = [];
    if (tabActivo !== "bo") {
        for (const k in filtrosSeguimientoPorSeccion) {
            if (METADATOS_SECCIONES[k] && filtrosSeguimientoPorSeccion[k]?.size > 0) {
                total += filtrosSeguimientoPorSeccion[k].size;
                secs.push(METADATOS_SECCIONES[k].titulo);
            }
        }
    }
    if (elFilterBanner && elFiltrosCount && elFiltrosSeccion) {
        if (total > 0) {
            elFiltrosCount.textContent = String(total);
            elFiltrosSeccion.textContent = secs.join(", ");
            elFilterBanner.classList.remove("ord-oculto");
        } else {
            elFilterBanner.classList.add("ord-oculto");
        }
    }

    if (elCtrlAsesor) {
        const ordenados = [...asesoresSet].sort((a, b) => a.localeCompare(b));
        elCtrlAsesor.innerHTML = `<option value="">Todos los asesores</option>` +
            ordenados.map(a => `<option value="${escapeHTML(a)}" ${filtrosRapidos.asesor === a ? "selected" : ""}>${escapeHTML(a)}</option>`).join("");
    }
}

function renderizarTablaSeccion(key) {
    const wrap = q(`#ord-table-wrap-${key}`);
    if (!wrap || !datosGlobales?.[key]) return;
    const sec = datosGlobales[key];
    const sortCfg = ordenPorSeccion[key] || ordenGlobal;
    ordenarListaOrdenes(sec.ordenes, sortCfg);

    const tieneFiltro = tabActivo !== "bo" && (filtrosSeguimientoPorSeccion[key] || new Set()).size > 0;
    wrap.innerHTML = htmlTablaSeccion(key, sec, sortCfg, tieneFiltro);
    wrap.dataset.rendered = "1";
}

function renderizarTablero(secciones) {
    const elDashboard = q("#ord-dashboard");
    const elEmptyState = q("#ord-empty-state");
    const elEmptyTitle = q("#ord-empty-title");
    const elEmptySub = q("#ord-empty-sub");
    const elBtnToggleAll = q("#ord-btn-toggle-all");
    if (!elDashboard) return;

    const seccionesOrden = tabActivo === "garantias"
        ? ["G"]
        : (tabActivo === "incompletos" ? ["A"] : TODAS_LAS_SECCIONES);
    const seccionesConDatos = seccionesOrden.filter(k => secciones[k]?.ordenes.length > 0);
    const seccionesAbiertas = seccionesAbiertasPorTab[tabActivo];

    if (seccionesConDatos.length === 0) {
        elDashboard.innerHTML = "";
        if (tabActivo === "pedido") {
            if (elEmptyTitle) elEmptyTitle.textContent = "Sin piezas pendientes en pedido";
            if (elEmptySub) elEmptySub.textContent = "Cuando Garantías, Normales o Siniestros marquen una orden como 'En Pedido', aparecerá aquí para confirmar su llegada.";
        } else if (tabActivo === "incompletos") {
            if (elEmptyTitle) elEmptyTitle.textContent = "Sin pedidos incompletos de Siniestros";
            if (elEmptySub) elEmptySub.textContent = "Cuando marques una orden de Siniestros (A) como 'Llegó Incompleto', permanecerá aquí hasta confirmar la llegada completa.";
        } else if (tabActivo === "bo") {
            if (elEmptyTitle) elEmptyTitle.textContent = "Sin órdenes en Back Order (BO)";
            if (elEmptySub) elEmptySub.textContent = "Todas las órdenes marcadas con Seguimiento 'BO' aparecerán concentradas en esta sección.";
        } else {
            if (elEmptyTitle) elEmptyTitle.textContent = "Sin garantías pendientes de cargar";
            if (elEmptySub) elEmptySub.textContent = "Cuando confirmes la llegada de una pieza en órdenes de Garantías (G), permanecerá aquí hasta marcarla como cargada.";
        }
        elEmptyState?.classList.remove("ord-oculto");
        elBtnToggleAll?.classList.add("ord-oculto");
        return;
    }

    elEmptyState?.classList.add("ord-oculto");

    if (!aperturaPorTab[tabActivo]) {
        aperturaPorTab[tabActivo] = true;
        const totalFilasInit = seccionesConDatos.reduce((acc, k) => acc + secciones[k].ordenes.length, 0);
        if (seccionesConDatos.length === 1 || totalFilasInit <= 35) {
            seccionesConDatos.forEach(k => seccionesAbiertas.add(k));
        }
    }

    const hayFiltroActivo = Boolean(filtrosRapidos.busqueda || filtrosRapidos.asesor || filtrosRapidos.semaforo !== "todos");
    if (hayFiltroActivo) {
        const totalFilas = seccionesConDatos.reduce((acc, k) => acc + secciones[k].ordenes.length, 0);
        if (totalFilas <= 40) seccionesConDatos.forEach(k => seccionesAbiertas.add(k));
    }

    elDashboard.innerHTML = seccionesConDatos.map((key) => {
        const sec = secciones[key];
        const estaAbierta = seccionesAbiertas.has(key);
        const clsCollapsed = estaAbierta ? "" : " collapsed";
        const tieneFiltroSeg = tabActivo !== "bo" && (filtrosSeguimientoPorSeccion[key] || new Set()).size > 0;
        return `
            <div class="ord-card${clsCollapsed}" data-sec="${key}" id="ord-card-${key}">
                <div class="ord-card-head" data-action="toggle-card" data-sec="${key}">
                    <div class="ord-card-title">
                        <span>${escapeHTML(sec.titulo)}</span>
                        <span class="ord-count-pill">${sec.ordenes.length}</span>
                    </div>
                    <div class="ord-card-right">
                        <span class="ord-card-money">${moneyFormat.format(sec.total)}</span>
                        <span class="ord-chevron">▾</span>
                    </div>
                </div>
                <div class="ord-card-body">
                    <div class="ord-breakdown-bar">
                        <div class="ord-bd-stats">
                            <span class="ord-bd-chip ok">Verde: ${sec.countOk}</span>
                            <span class="ord-bd-chip warn">Amarillo: ${sec.countWarn}</span>
                            <span class="ord-bd-chip alert">Rojo: ${sec.countAlert}</span>
                            <span class="ord-bd-chip bo">BO: ${sec.countBO}</span>
                        </div>
                        <div class="ord-bd-actions">
                            ${tabActivo !== "bo" ? `<button type="button" class="btn-pildora ord-btn-sm ${tieneFiltroSeg ? "ord-btn-filter activo" : ""}" data-action="open-filter" data-sec="${key}">${SVG_FILTRO} Filtrar Seguimiento</button>` : ""}
                            <button type="button" class="btn-pildora ord-btn-sm" data-action="open-desglose" data-sec="${key}">
                                Ver Desglose
                            </button>
                        </div>
                    </div>
                    <div class="ord-tabla-scroll" id="ord-table-wrap-${key}" data-rendered="0"></div>
                </div>
            </div>
        `;
    }).join("");

    seccionesConDatos.forEach((key) => {
        if (seccionesAbiertas.has(key)) renderizarTablaSeccion(key);
    });

    if (elBtnToggleAll) {
        elBtnToggleAll.classList.toggle("ord-oculto", seccionesConDatos.length <= 1);
        const todasAbiertas = seccionesConDatos.length > 0 && seccionesConDatos.every(k => seccionesAbiertas.has(k));
        elBtnToggleAll.textContent = todasAbiertas ? "Colapsar todas" : "Expandir todas";
    }
}

function analizarDatos(datos) {
    if (!vistaMontada || !rootEl) return;

    actualizarUiSubtabs();

    const secciones = {};
    TODAS_LAS_SECCIONES.forEach((k) => {
        secciones[k] = {
            titulo: METADATOS_SECCIONES[k].titulo,
            ordenes: [],
            total: 0,
            countOk: 0,
            countWarn: 0,
            countAlert: 0,
            countBO: 0
        };
    });

    const asesoresSet = new Set();
    const busqNorm = normalizarTexto(filtrosRapidos.busqueda);
    indiceOrdenesVisibles = new Map();

    datos.forEach((fila) => {
        const orden = String(fila["Orden"] || "").trim().toUpperCase();
        if (orden.length <= 1) return;
        const letra = orden.charAt(0);
        const sec = secciones[letra];
        if (!sec) return;

        const notas = leerDatosNota(orden);
        if (!perteneceATab(tabActivo, letra, notas)) return;

        const asesorLimpio = String(fila["Asesor"] || "No Asignado").replace(/^\d+\s*ASE-\s*/i, "").trim().substring(0, 22);
        asesoresSet.add(asesorLimpio);

        const estatusFiltro = notas.comentario ? notas.comentario.trim() : "(Vacío)";
        if (tabActivo !== "bo" && (filtrosSeguimientoPorSeccion[letra] || new Set()).has(estatusFiltro)) return;

        const dias = parseFloat(fila["Dias"]) || 0;
        const importe = obtenerImporteFila(fila);
        const esBO = esSeguimientoBO(notas.comentario);
        const semaforo = esBO ? "bo" : (dias >= 30 ? "rojo" : (dias >= 15 ? "amarillo" : "verde"));
        const placas = extraerPlacasFila(fila);
        const vin = extraerVinFila(fila);
        const nombreCliente = String(fila["Nombre"] || "Sin Nombre");

        if (filtrosRapidos.asesor && asesorLimpio !== filtrosRapidos.asesor) return;
        if (tabActivo !== "bo" && filtrosRapidos.semaforo !== "todos" && semaforo !== filtrosRapidos.semaforo) return;
        if (busqNorm) {
            const hay = `${orden} ${normalizarTexto(nombreCliente)} ${normalizarTexto(placas)} ${normalizarTexto(vin)} ${normalizarTexto(asesorLimpio)} ${normalizarTexto(notas.comentario)} ${normalizarTexto(notas.observaciones)}`;
            if (!hay.includes(busqNorm)) return;
        }

        const registro = {
            orden,
            letra,
            nombre: nombreCliente,
            asesor: asesorLimpio,
            placas,
            vin,
            dias,
            importe,
            semaforo,
            comentario: notas.comentario,
            observaciones: notas.observaciones,
            autor: notas.modificado_por,
            fecha_mod: notas.fecha,
            fecha_mod_ts: parseFechaModOrden(notas.fecha),
            estatus_pieza: notas.estatus_pieza,
            fecha_pedido: notas.fecha_pedido,
            fecha_llegada_pieza: notas.fecha_llegada_pieza,
            fecha_incompleto: notas.fecha_incompleto,
            incompleto_por: notas.incompleto_por,
            detalle_incompleto: notas.detalle_incompleto,
            fecha_cita: notas.fecha_cita,
            carga_garantia: notas.carga_garantia,
            fecha_pendiente_carga: notas.fecha_pendiente_carga
        };

        sec.ordenes.push(registro);
        indiceOrdenesVisibles.set(orden, registro);

        sec.total += importe;
        if (semaforo === "bo") sec.countBO++;
        else if (semaforo === "rojo") sec.countAlert++;
        else if (semaforo === "amarillo") sec.countWarn++;
        else sec.countOk++;
    });

    datosGlobales = secciones;
    actualizarBannersYSelectores(asesoresSet);
    q("#ord-controls-bar")?.classList.remove("ord-oculto");

    renderizarTablero(secciones);
}

function refrescarVistaCompleta() {
    if (!vistaMontada || !rootEl) return;
    recalcularConteosGlobales();
    const elCarga = q("#ord-ultima-carga");
    if (rawExcelData) {
        if (elCarga) elCarga.textContent = excelFechaCargada || "Actualizado";
        analizarDatos(rawExcelData);
    } else {
        if (elCarga) elCarga.textContent = "Esperando Excel";
        q("#ord-controls-bar")?.classList.add("ord-oculto");
        const elDash = q("#ord-dashboard");
        if (elDash) elDash.innerHTML = "";
        const elEmptyTitle = q("#ord-empty-title");
        const elEmptySub = q("#ord-empty-sub");
        if (elEmptyTitle) elEmptyTitle.textContent = "Base de órdenes vacía";
        if (elEmptySub) elEmptySub.textContent = "Aún no se ha cargado el reporte de órdenes del día.";
        q("#ord-empty-state")?.classList.remove("ord-oculto");
    }
}

export function seleccionarTabOrdenes(nuevoTab) {
    if (!TABS_VALIDOS.has(nuevoTab)) return;
    tabActivo = nuevoTab;
    if (vistaMontada && rawExcelData) {
        analizarDatos(rawExcelData);
    } else if (vistaMontada) {
        actualizarUiSubtabs();
    }
}

// =========================================================================
// CAPA FLOTANTE: FILTRO DE SEGUIMIENTO Y MODAL DE DESGLOSE
// =========================================================================
function montarCapaFlotante() {
    document.getElementById("ord-floating-layer")?.remove();
    const layer = document.createElement("div");
    layer.id = "ord-floating-layer";
    layer.innerHTML = `
        <div id="ord-floating-filter" class="ord-floating-filter ord-oculto">
            <div class="ord-floating-filter-head">
                <span>Filtrar: <strong id="ord-filter-title"></strong></span>
                <button type="button" class="ord-btn-cerrar-x" id="ord-close-filter">✕</button>
            </div>
            <div id="ord-filter-list" class="ord-floating-filter-list"></div>
            <div class="ord-floating-filter-foot">
                <button type="button" class="btn-oscuro ord-btn-sm" id="ord-apply-filter" style="width:100%;">Aplicar Filtro</button>
            </div>
        </div>

        <div id="ord-kpi-modal" class="modal-overlay">
            <div class="modal-content" style="max-width: 960px;">
                <div class="ord-modal-head">
                    <h3 id="ord-modal-title" style="margin:0;">Desglose de Datos</h3>
                    <button type="button" class="ord-btn-cerrar-x" id="ord-close-modal">✕</button>
                </div>

                <div class="ord-modal-filtro-bar">
                    <label for="ord-modal-semaforo" style="font-size:0.82rem; font-weight:600; color:var(--texto-secundario);">Antigüedad:</label>
                    <select id="ord-modal-semaforo" class="admin-select" style="width:auto;">
                        <option value="todos">Mostrar Todas las Órdenes</option>
                        <option value="verde">Solo Verde (&lt; 15 días)</option>
                        <option value="amarillo">Solo Amarillo (15 a 29 días)</option>
                        <option value="rojo">Solo Rojo (≥ 30 días)</option>
                        <option value="bo">Solo Back Order (BO)</option>
                    </select>
                </div>

                <div id="ord-modal-main-view">
                    <div style="font-size:0.76rem; color:var(--texto-secundario); margin-bottom:10px;">
                        Haz clic en cualquier fila para ver el detalle filtrado.
                    </div>
                    <div class="ord-desglose-grid">
                        <div class="ord-desglose-box">
                            <h4>Por Seguimiento</h4>
                            <div id="ord-table-estatus"></div>
                        </div>
                        <div class="ord-desglose-box">
                            <h4>Por Comentarios</h4>
                            <div id="ord-table-obs"></div>
                        </div>
                        <div class="ord-desglose-box">
                            <h4>Por Asesor</h4>
                            <div id="ord-table-asesor"></div>
                        </div>
                    </div>
                </div>

                <div id="ord-modal-detail-view" class="ord-oculto">
                    <div class="ord-detail-bar">
                        <button type="button" class="btn-pildora ord-btn-sm" id="ord-back-modal">← Volver</button>
                        <strong id="ord-detalle-titulo" style="font-size:0.9rem;">Detalle Filtrado</strong>
                        <div style="display:flex; gap:8px; margin-left:auto;">
                            <button type="button" class="btn-pildora ord-btn-sm" id="ord-copy-detail">Copiar</button>
                            <button type="button" class="btn-oscuro ord-btn-sm" id="ord-export-detail">Exportar Excel</button>
                        </div>
                    </div>
                    <div class="ord-tabla-scroll" id="ord-detalle-tabla"></div>
                </div>
            </div>
        </div>
    `;
    document.body.appendChild(layer);

    const elFloatingFilter = document.getElementById("ord-floating-filter");
    const elFilterTitle = document.getElementById("ord-filter-title");
    const elFilterList = document.getElementById("ord-filter-list");
    const elKpiModal = document.getElementById("ord-kpi-modal");
    const elModalTitle = document.getElementById("ord-modal-title");
    const elModalSemaforo = document.getElementById("ord-modal-semaforo");
    const elModalMainView = document.getElementById("ord-modal-main-view");
    const elModalDetailView = document.getElementById("ord-modal-detail-view");
    const elTableEstatus = document.getElementById("ord-table-estatus");
    const elTableObs = document.getElementById("ord-table-obs");
    const elTableAsesor = document.getElementById("ord-table-asesor");
    const elDetalleTitulo = document.getElementById("ord-detalle-titulo");
    const elDetalleTabla = document.getElementById("ord-detalle-tabla");

    let activeFilterSection = null;
    let currentSectionKey = null;

    function sincronizarChkAll() {
        const chkAll = document.getElementById("ord-chk-all-filtro");
        const items = Array.from(elFilterList.querySelectorAll(".ord-chk-filtro"));
        if (chkAll) chkAll.checked = items.length > 0 && items.every(c => c.checked);
    }

    function cerrarMenuFiltro() {
        elFloatingFilter.classList.add("ord-oculto");
        activeFilterSection = null;
    }

    function abrirMenuFiltro(boton, sectionKey) {
        activeFilterSection = sectionKey;
        elFilterTitle.textContent = METADATOS_SECCIONES[sectionKey]?.titulo || sectionKey;

        const setEst = new Set();
        (rawExcelData || []).forEach((fila) => {
            const orden = String(fila["Orden"] || "").trim().toUpperCase();
            if (orden.length <= 1 || orden.charAt(0) !== sectionKey) return;
            const n = leerDatosNota(orden);
            if (!perteneceATab(tabActivo, sectionKey, n)) return;
            setEst.add(n.comentario ? n.comentario.trim() : "(Vacío)");
        });

        const estatusLista = [...setEst].sort();
        const ocultos = filtrosSeguimientoPorSeccion[sectionKey] || new Set();

        const itemsHtml = estatusLista.map(est => `
            <label class="ord-filter-item">
                <input type="checkbox" class="ord-chk-filtro" value="${escapeHTML(est)}" ${ocultos.has(est) ? "" : "checked"}>
                <span>${escapeHTML(est)}</span>
            </label>
        `).join("");

        elFilterList.innerHTML = `
            <label class="ord-filter-item ord-filter-all">
                <input type="checkbox" id="ord-chk-all-filtro">
                <strong>(Seleccionar Todo)</strong>
            </label>
            ${itemsHtml || '<div class="ord-vacio-mini">Sin estatus disponibles</div>'}
        `;

        const rect = boton.getBoundingClientRect();
        const left = Math.min(window.innerWidth - 265, Math.max(12, rect.left - 180));
        const top = Math.min(window.innerHeight - 280, rect.bottom + 8);
        elFloatingFilter.style.left = `${left}px`;
        elFloatingFilter.style.top = `${top}px`;
        elFloatingFilter.classList.remove("ord-oculto");

        sincronizarChkAll();
    }

    function aplicarFiltroModal() {
        if (!currentSectionKey || !datosGlobales?.[currentSectionKey]) return;
        const filtro = elModalSemaforo.value;
        const ordenes = datosGlobales[currentSectionKey].ordenes.filter(
            o => filtro === "todos" || o.semaforo === filtro
        );

        const cs = {};
        const co = {};
        const ca = {};
        ordenes.forEach((o) => {
            const s1 = o.comentario?.trim() || "Sin Estatus";
            const s2 = o.observaciones?.trim() || "Sin Comentario";
            const s3 = o.asesor || "Sin Asignar";
            cs[s1] = (cs[s1] || 0) + 1;
            co[s2] = (co[s2] || 0) + 1;
            ca[s3] = (ca[s3] || 0) + 1;
        });

        const construirTabla = (obj, tipo, badgeCls) => {
            const entries = Object.entries(obj).sort((a, b) => b[1] - a[1]);
            if (entries.length === 0) return '<div class="ord-vacio-mini">Sin datos.</div>';
            return `
                <table class="ord-desglose-table">
                    <thead><tr><th style="text-align:left;">Categoría</th><th style="text-align:right;">Cant.</th></tr></thead>
                    <tbody>
                        ${entries.map(([label, count]) => `
                            <tr data-action="ver-detalle" data-tipo="${tipo}" data-valor="${escapeHTML(label)}">
                                <td style="text-align:left;">${escapeHTML(label)}</td>
                                <td style="text-align:right;"><span class="ord-count-badge ${badgeCls}">${count}</span></td>
                            </tr>
                        `).join("")}
                    </tbody>
                </table>
            `;
        };

        elTableEstatus.innerHTML = construirTabla(cs, "comentario", "gris");
        elTableObs.innerHTML = construirTabla(co, "observaciones", "verde");
        elTableAsesor.innerHTML = construirTabla(ca, "asesor", "oscuro");
    }

    function abrirDesglose(key) {
        if (!datosGlobales?.[key]) return;
        currentSectionKey = key;
        elModalTitle.textContent = `Análisis: ${datosGlobales[key].titulo}`;
        elModalSemaforo.value = "todos";
        elModalMainView.classList.remove("ord-oculto");
        elModalDetailView.classList.add("ord-oculto");
        elKpiModal.style.display = "flex";
        aplicarFiltroModal();
    }

    function verDetalleFiltrado(tipo, valor) {
        if (!currentSectionKey || !datosGlobales?.[currentSectionKey]) return;
        elModalMainView.classList.add("ord-oculto");
        elModalDetailView.classList.remove("ord-oculto");
        elDetalleTitulo.textContent = `Filtrado por: ${valor}`;

        const filtro = elModalSemaforo.value;
        const filtradas = datosGlobales[currentSectionKey].ordenes
            .filter((o) => {
                if (filtro !== "todos" && o.semaforo !== filtro) return false;
                const val = tipo === "asesor"
                    ? (o.asesor || "Sin Asignar")
                    : (tipo === "comentario" ? (o.comentario?.trim() || "Sin Estatus") : (o.observaciones?.trim() || "Sin Comentario"));
                return val === valor;
            })
            .sort((a, b) => b.dias - a.dias);

        elDetalleTabla.innerHTML = `
            <table id="ord-tabla-detalle-copiar">
                <thead>
                    <tr>
                        <th>Orden</th><th>Cliente</th><th>Asesor</th><th>Días</th>
                        <th style="text-align:right;">Importe</th><th>Estatus</th><th>Seguimiento</th><th>Comentarios</th>
                    </tr>
                </thead>
                <tbody>
                    ${filtradas.map(o => `
                        <tr style="background-color:${getPastelColor(o.comentario)};">
                            <td><strong>${escapeHTML(o.orden)}</strong></td>
                            <td>${escapeHTML(o.nombre)}</td>
                            <td>${escapeHTML(o.asesor)}</td>
                            <td style="text-align:center;">${o.semaforo === "bo" ? "BO" : o.dias}</td>
                            <td style="text-align:right;">${moneyFormat.format(o.importe)}</td>
                            <td>${escapeHTML(o.estatus_pieza || "—")}</td>
                            <td>${escapeHTML(o.comentario || "—")}</td>
                            <td>${escapeHTML(o.observaciones || "—")}</td>
                        </tr>
                    `).join("")}
                </tbody>
            </table>
        `;
    }

    document.getElementById("ord-close-filter").addEventListener("click", cerrarMenuFiltro);
    document.getElementById("ord-apply-filter").addEventListener("click", () => {
        if (!activeFilterSection) return;
        const ocultos = new Set();
        elFilterList.querySelectorAll(".ord-chk-filtro").forEach((chk) => {
            if (!chk.checked) ocultos.add(chk.value);
        });
        const sec = activeFilterSection;
        cerrarMenuFiltro();

        if (ocultos.size > 0) filtrosSeguimientoPorSeccion[sec] = ocultos;
        else delete filtrosSeguimientoPorSeccion[sec];
        try {
            const ser = Object.fromEntries(Object.entries(filtrosSeguimientoPorSeccion).map(([k, v]) => [k, [...v]]));
            localStorage.setItem(STORAGE_FILTROS_KEY, JSON.stringify(ser));
        } catch (_) { /* noop */ }
        if (rawExcelData) analizarDatos(rawExcelData);
    });

    elFilterList.addEventListener("change", (e) => {
        if (e.target.id === "ord-chk-all-filtro") {
            elFilterList.querySelectorAll(".ord-chk-filtro").forEach((chk) => { chk.checked = e.target.checked; });
        } else if (e.target.classList.contains("ord-chk-filtro")) {
            sincronizarChkAll();
        }
    });

    document.getElementById("ord-close-modal").addEventListener("click", () => { elKpiModal.style.display = "none"; });
    elModalSemaforo.addEventListener("change", aplicarFiltroModal);
    document.getElementById("ord-back-modal").addEventListener("click", () => {
        elModalDetailView.classList.add("ord-oculto");
        elModalMainView.classList.remove("ord-oculto");
    });
    document.getElementById("ord-copy-detail").addEventListener("click", () => {
        copiarTablaHtml("ord-tabla-detalle-copiar", "Detalle copiado al portapapeles");
    });
    document.getElementById("ord-export-detail").addEventListener("click", () => {
        const tabla = document.getElementById("ord-tabla-detalle-copiar");
        if (!tabla || !window.XLSX) return;
        const fecha = new Date().toLocaleDateString("es-MX").replace(/\//g, "-");
        window.XLSX.writeFile(window.XLSX.utils.table_to_book(tabla, { sheet: "Detalle" }), `Detalle_Ordenes_${fecha}.xlsx`);
    });
    elModalMainView.addEventListener("click", (e) => {
        const row = e.target.closest("tr[data-action='ver-detalle']");
        if (row) verDetalleFiltrado(row.dataset.tipo, row.dataset.valor);
    });

    document.addEventListener("click", (e) => {
        if (!elFloatingFilter.classList.contains("ord-oculto") && !elFloatingFilter.contains(e.target) && !e.target.closest("[data-action='open-filter']")) {
            cerrarMenuFiltro();
        }
    });

    return { abrirMenuFiltro, abrirDesglose };
}

function suscribirAvisosBajoDemanda() {
    if (avisosSuscritos) return;
    avisosSuscritos = true;
    onValue(query(ref(dbOrdenes, "comentarios_generales"), limitToLast(30)), (snapshot) => {
        const entries = snapshot.val() ? Object.entries(snapshot.val()) : [];
        const elAvisosCount = q("#ord-avisos-count");
        const elAvisosLista = q("#ord-avisos-lista");
        if (elAvisosCount) {
            elAvisosCount.textContent = String(entries.length);
            elAvisosCount.classList.toggle("ord-oculto", entries.length === 0);
        }
        if (elAvisosLista) {
            elAvisosLista.innerHTML = entries.length === 0
                ? '<div class="ord-vacio-mini">No hay avisos aún.</div>'
                : entries.map(([, c]) => `
                    <div class="ord-aviso-item">
                        <div class="ord-aviso-meta">
                            <strong>${escapeHTML(c.autor || "Equipo")}</strong>
                            <span>${escapeHTML(c.fecha || "")}</span>
                        </div>
                        <div class="ord-aviso-texto">${escapeHTML(c.texto || "")}</div>
                    </div>
                `).join("");
            elAvisosLista.scrollTop = elAvisosLista.scrollHeight;
        }
    });
}

// =========================================================================
// MONTAJE DE LA VISTA EN views/ordenes.html
// =========================================================================
export function montarVistaOrdenesPedidos(tabInicial = null) {
    inicializarMonitorOrdenesPedidos();
    registrarAccesoYCD0();

    if (tabInicial && TABS_VALIDOS.has(tabInicial)) {
        tabActivo = tabInicial;
    }

    const contenedor = document.getElementById("ordenes-pedidos-root");
    if (!contenedor) return;

    if (vistaMontada && rootEl === contenedor) {
        refrescarVistaCompleta();
        return;
    }

    rootEl = contenedor;
    vistaMontada = true;
    rootEl.innerHTML = htmlEstructuraBase();
    floatingApi = montarCapaFlotante();

    // Cambio de sub-pestaña (En Pedido / Back Order / Pendiente de Cargar)
    rootEl.querySelectorAll(".ord-subtab").forEach((btn) => {
        btn.addEventListener("click", () => {
            seleccionarTabOrdenes(btn.dataset.tab);
        });
    });

    // Controles rápidos
    q("#ord-ctrl-buscar").addEventListener("input", (e) => {
        filtrosRapidos.busqueda = e.target.value.trim();
        if (rawExcelData) analizarDatos(rawExcelData);
    });
    q("#ord-ctrl-asesor").addEventListener("change", (e) => {
        filtrosRapidos.asesor = e.target.value;
        if (rawExcelData) analizarDatos(rawExcelData);
    });
    q("#ord-ctrl-semaforo").addEventListener("change", (e) => {
        filtrosRapidos.semaforo = e.target.value;
        if (rawExcelData) analizarDatos(rawExcelData);
    });
    q("#ord-ctrl-ordenar").addEventListener("change", (e) => {
        const [campo, dir] = String(e.target.value || "dias:desc").split(":");
        ordenGlobal = { campo, dir };
        for (const k in ordenPorSeccion) delete ordenPorSeccion[k];
        if (datosGlobales) renderizarTablero(datosGlobales);
    });
    q("#ord-btn-toggle-all").addEventListener("click", () => {
        if (!datosGlobales) return;
        const seccionesOrden = tabActivo === "garantias"
            ? ["G"]
            : (tabActivo === "incompletos" ? ["A"] : TODAS_LAS_SECCIONES);
        const conDatos = seccionesOrden.filter(k => datosGlobales[k]?.ordenes.length > 0);
        const seccionesAbiertas = seccionesAbiertasPorTab[tabActivo];
        const todasAbiertas = conDatos.length > 0 && conDatos.every(k => seccionesAbiertas.has(k));
        if (todasAbiertas) seccionesAbiertas.clear();
        else conDatos.forEach(k => seccionesAbiertas.add(k));
        renderizarTablero(datosGlobales);
    });
    q("#ord-btn-reset-ctrl").addEventListener("click", () => {
        Object.assign(filtrosRapidos, { busqueda: "", asesor: "", semaforo: "todos" });
        q("#ord-ctrl-buscar").value = "";
        q("#ord-ctrl-asesor").value = "";
        q("#ord-ctrl-semaforo").value = "todos";
        if (rawExcelData) analizarDatos(rawExcelData);
    });

    q("#ord-btn-export").addEventListener("click", exportarOrdenesVisiblesExcel);

    // Avisos bajo demanda
    q("#ord-btn-toggle-avisos").addEventListener("click", () => {
        avisosColapsados = !avisosColapsados;
        q("#ord-avisos-panel")?.classList.toggle("ord-oculto", avisosColapsados);
        if (!avisosColapsados) suscribirAvisosBajoDemanda();
    });
    q("#ord-close-avisos").addEventListener("click", () => {
        avisosColapsados = true;
        q("#ord-avisos-panel")?.classList.add("ord-oculto");
    });

    const enviarAviso = async () => {
        const input = q("#ord-nuevo-aviso");
        const btn = q("#ord-btn-enviar-aviso");
        const texto = (input?.value || "").trim();
        if (!texto) return;
        if (btn) btn.disabled = true;
        try {
            await publicarAvisoGeneral(texto);
            if (input) input.value = "";
            toastOrdenes("Aviso publicado", "success");
        } catch (err) {
            Swal.fire("Error", "No se pudo enviar el aviso: " + (err?.message || err), "error");
        } finally {
            if (btn) btn.disabled = false;
        }
    };
    q("#ord-btn-enviar-aviso").addEventListener("click", enviarAviso);
    q("#ord-nuevo-aviso").addEventListener("keydown", (e) => {
        if (e.key === "Enter") { e.preventDefault(); enviarAviso(); }
    });

    q("#ord-btn-clear-filters").addEventListener("click", () => {
        filtrosSeguimientoPorSeccion = {};
        try { localStorage.removeItem(STORAGE_FILTROS_KEY); } catch (_) { /* noop */ }
        if (rawExcelData) analizarDatos(rawExcelData);
    });

    // Eventos delegados del tablero
    q("#ord-dashboard").addEventListener("click", (e) => {
        const btnConfirm = e.target.closest("[data-action='confirmar-pieza']");
        if (btnConfirm) {
            e.stopPropagation();
            confirmarLlegadaPieza(btnConfirm.dataset.orden);
            return;
        }

        const btnIncompleto = e.target.closest("[data-action='marcar-incompleto']");
        if (btnIncompleto) {
            e.stopPropagation();
            const ord = btnIncompleto.dataset.orden;
            marcarLlegadaIncompletaSiniestro(ord, indiceOrdenesVisibles.get(ord));
            return;
        }

        const btnCargada = e.target.closest("[data-action='marcar-cargada']");
        if (btnCargada) {
            e.stopPropagation();
            const ord = btnCargada.dataset.orden;
            marcarGarantiaCargada(ord, indiceOrdenesVisibles.get(ord));
            return;
        }

        const btnDesglose = e.target.closest("[data-action='open-desglose']");
        if (btnDesglose) {
            e.stopPropagation();
            floatingApi?.abrirDesglose(btnDesglose.dataset.sec);
            return;
        }

        const btnFilter = e.target.closest("[data-action='open-filter']");
        if (btnFilter) {
            e.stopPropagation();
            floatingApi?.abrirMenuFiltro(btnFilter, btnFilter.dataset.sec);
            return;
        }

        const thSort = e.target.closest("[data-action='sort']");
        if (thSort) {
            const sec = thSort.dataset.sec;
            const campo = thSort.dataset.campo;
            const actual = ordenPorSeccion[sec] || ordenGlobal;
            const dir = actual.campo === campo
                ? (actual.dir === "asc" ? "desc" : "asc")
                : (campo === "asesor" ? "asc" : "desc");
            ordenPorSeccion[sec] = { campo, dir };
            renderizarTablaSeccion(sec);
            return;
        }

        const headCard = e.target.closest("[data-action='toggle-card']");
        if (headCard) {
            const card = headCard.closest(".ord-card");
            if (!card) return;
            const secKey = card.dataset.sec;
            const seccionesAbiertas = seccionesAbiertasPorTab[tabActivo];
            const ahoraColapsada = card.classList.toggle("collapsed");
            const wrap = q(`#ord-table-wrap-${secKey}`);
            if (ahoraColapsada) {
                seccionesAbiertas.delete(secKey);
                if (wrap) { wrap.innerHTML = ""; wrap.dataset.rendered = "0"; }
            } else {
                seccionesAbiertas.add(secKey);
                if (wrap && wrap.dataset.rendered !== "1") renderizarTablaSeccion(secKey);
            }
        }
    });

    refrescarVistaCompleta();
}

window.abrirOrdenesEnTab = async function (tabKey) {
    if (TABS_VALIDOS.has(tabKey)) tabActivo = tabKey;
    if (window.cambiarVista) {
        await window.cambiarVista("ordenes");
    }
    seleccionarTabOrdenes(tabActivo);
};

window.montarVistaOrdenesPedidos = montarVistaOrdenesPedidos;
window.inicializarMonitorOrdenesPedidos = inicializarMonitorOrdenesPedidos;
window.obtenerResumenOrdenesRefacciones = obtenerResumenOrdenesRefacciones;
