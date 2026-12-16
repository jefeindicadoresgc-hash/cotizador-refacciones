import { db } from "../config/firebase.js";
import { doc, getDoc, setDoc, updateDoc, deleteField } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
import { escapeHTML, cleanPartNumber, getTodayDDMMYYYY } from "../utils/formatters.js";

// =========================================================================
// CATÁLOGO EN LA NUBE DE PIEZAS COTIZADAS SIN EXISTENCIA — POR MODELO
// Estrategia de Mínimas Lecturas en Firebase (Firestore):
//   1. Una carpeta (documento) por familia de vehículo en "configuracion":
//        - configuracion/catalogo_cotizadas_meta  (índice de versiones)
//        - configuracion/catalogo_modelo_HB20
//        - configuracion/catalogo_modelo_CRETA
//        - configuracion/catalogo_modelo_I10
//        - configuracion/catalogo_modelo_ELANTRA
//        - configuracion/catalogo_modelo_TUCSON, etc.
//   2. Carga bajo demanda (Lazy Loading) + caché persistente localStorage:
//        - Al abrir la app: SOLO 1 lectura (meta). El resto se hidrata desde
//          localStorage sin tocar Firestore.
//        - Al escribir un modelo en la cotización (ej. CRETA): solo descarga
//          catalogo_modelo_CRETA SI su versión remota cambió (0 lecturas si
//          está al día; 1 lectura si otro equipo guardó algo nuevo en CRETA).
//        - Búsquedas al cotizar (F2, Tab, No. Parte): 0 lecturas (RAM O(1)).
//   3. Escritura por lotes con { merge: true } + detección de cambios (diff):
//        - Si precio y descripción no cambiaron -> 0 escrituras.
//        - N piezas del mismo vehículo en una cotización -> 1 escritura en su
//          carpeta + 1 en meta (atómica por número de parte).
// =========================================================================

const META_DOC_ID = "catalogo_cotizadas_meta";
const MODELO_DOC_PREFIX = "catalogo_modelo_";
const LS_CACHE_KEY = "hyundai_catalogo_sin_stock_modelos_v2";

export const MODELOS_HYUNDAI_SUGERIDOS = [
    "HB20",
    "CRETA",
    "I10",
    "ELANTRA",
    "TUCSON",
    "SANTA FE",
    "PALISADE",
    "ACCENT",
    "SONATA",
    "VENUE",
    "KONA",
    "IONIQ",
    "STARIA",
    "H100",
    "IX35",
    "VELOSTER",
    "ATOS",
    "VERNA",
    "ATTITUDE"
];

const REGLAS_MODELO = [
    { key: "HB20", regex: /\bHB[\s-]?20[A-Z]?\b/i },
    { key: "CRETA", regex: /\bCRETA\b/i },
    { key: "I10", regex: /\b(?:GRAND[\s-]?)?I[\s-]?10\b/i },
    { key: "ELANTRA", regex: /\bELANTRA\b/i },
    { key: "TUCSON", regex: /\bTUCSON\b/i },
    { key: "SANTAFE", regex: /\bSANTA[\s-]?FE\b/i },
    { key: "PALISADE", regex: /\bPALISADE\b/i },
    { key: "ACCENT", regex: /\bACCENT\b/i },
    { key: "SONATA", regex: /\bSONATA\b/i },
    { key: "VENUE", regex: /\bVENUE\b/i },
    { key: "KONA", regex: /\bKONA\b/i },
    { key: "IONIQ", regex: /\bIONIQ\b/i },
    { key: "STARIA", regex: /\bSTARIA\b/i },
    { key: "H100", regex: /\bH[\s-]?100\b/i },
    { key: "IX35", regex: /\bIX[\s-]?35\b/i },
    { key: "VELOSTER", regex: /\bVELOSTER\b/i },
    { key: "ATOS", regex: /\bATOS\b/i },
    { key: "VERNA", regex: /\bVERNA\b/i },
    { key: "ATTITUDE", regex: /\bATTITUDE\b/i }
];

const PALABRAS_IGNORAR_MODELO = new Set([
    "HYUNDAI", "GRAND", "NEW", "NUEVO", "NUEVA", "SEDAN", "HB", "HATCHBACK",
    "SUV", "AUTO", "CARRO", "VEHICULO", "MODELO", "GL", "GLS", "LIMITED",
    "TECH", "TURBO", "HYBRID", "HIBRIDO", "HEV", "EV", "AT", "MT", "STD", "AUT", "LINE"
]);

/**
 * Convierte cualquier texto de modelo (ej. "GRAND I10 SEDAN 2024", "CRETA GLS 2023")
 * en un solo nombre limpio de carpeta (ej. "I10", "CRETA", "HB20", "SANTAFE", "GENERAL").
 */
export function normalizarModeloCarpeta(modeloRaw) {
    const texto = String(modeloRaw || "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toUpperCase()
        .trim();

    if (!texto) return "GENERAL";

    for (let i = 0; i < REGLAS_MODELO.length; i++) {
        if (REGLAS_MODELO[i].regex.test(texto)) {
            return REGLAS_MODELO[i].key;
        }
    }

    // Fallback inteligente para modelos nuevos o de otras marcas: toma la primera palabra significativa
    const tokens = texto.split(/[^A-Z0-9]+/).filter(Boolean);
    for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i];
        if (/^(19|20)\d{2}$/.test(tok)) continue; // ignora años (2015..2099)
        if (PALABRAS_IGNORAR_MODELO.has(tok)) continue;
        if (tok.length < 2) continue;
        return tok.slice(0, 20);
    }

    return "GENERAL";
}

export function formatearEtiquetaModelo(carpetaKey) {
    if (!carpetaKey || carpetaKey === "GENERAL") return "GENERAL";
    if (carpetaKey === "SANTAFE") return "SANTA FE";
    return carpetaKey;
}

window.piezasCotizadasSinStock = [];
window.catalogoSinStockMap = new Map();       // cleanSerie -> última entrada (mayor updatedAt)
window.catalogoPorModeloMap = new Map();      // carpeta -> Map(cleanSerie -> entrada)

let metaLocal = {
    schema: 2,
    version: 0,
    modelos: {},            // { "CRETA": { v: ts, n: count }, ... } versiones en caché local
    fechaActualizacion: "Nunca"
};

let metaRemota = {
    schema: 2,
    version: 0,
    modelos: {},            // { "CRETA": { v: ts, n: count }, ... } últimas versiones conocidas en Firestore
    fechaActualizacion: "Nunca"
};

let carpetasRaw = {};       // { "CRETA": { cleanSerie: encodedStr, ... }, ... }
let carpetaFiltroActiva = "TODOS";
const descargasEnVuelo = new Map(); // evita descargas duplicadas simultáneas del mismo modelo

export function codificarEntradaCatalogo(item) {
    return JSON.stringify([
        String(item.serie || "").trim().toUpperCase(),
        String(item.descripcion || "").trim().toUpperCase(),
        Number.isFinite(Number(item.precio)) ? Math.round(Number(item.precio) * 100) / 100 : 0,
        String(item.fecha || getTodayDDMMYYYY()),
        Number(item.updatedAt) || Date.now()
    ]);
}

export function decodificarEntradaCatalogo(cleanSerie, rawValue, modeloKey = "GENERAL") {
    try {
        if (typeof rawValue === "string") {
            const arr = JSON.parse(rawValue);
            if (!Array.isArray(arr)) return null;
            const serie = String(arr[0] || cleanSerie).trim().toUpperCase();
            const descripcion = String(arr[1] || "").trim().toUpperCase();
            const precio = Number(arr[2]) || 0;
            const fecha = String(arr[3] || "");
            const updatedAt = Number(arr[4]) || 0;
            const modelo = normalizarModeloCarpeta(modeloKey);
            return {
                cleanSerie,
                serie,
                descripcion,
                precio,
                fecha,
                updatedAt,
                modelo,
                modeloLabel: formatearEtiquetaModelo(modelo),
                searchKey: `${serie} ${descripcion} ${modelo} ${formatearEtiquetaModelo(modelo)}`.toUpperCase()
            };
        }
        if (rawValue && typeof rawValue === "object") {
            const serie = String(rawValue.serie || rawValue.s || cleanSerie).trim().toUpperCase();
            const descripcion = String(rawValue.descripcion || rawValue.d || "").trim().toUpperCase();
            const precio = Number(rawValue.precio ?? rawValue.p) || 0;
            const fecha = String(rawValue.fecha || rawValue.f || "");
            const updatedAt = Number(rawValue.updatedAt ?? rawValue.ts) || 0;
            const modelo = normalizarModeloCarpeta(rawValue.modelo || modeloKey);
            return {
                cleanSerie,
                serie,
                descripcion,
                precio,
                fecha,
                updatedAt,
                modelo,
                modeloLabel: formatearEtiquetaModelo(modelo),
                searchKey: `${serie} ${descripcion} ${modelo} ${formatearEtiquetaModelo(modelo)}`.toUpperCase()
            };
        }
    } catch (_) {
        return null;
    }
    return null;
}

function leerCacheLocal() {
    try {
        const raw = localStorage.getItem(LS_CACHE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== "object" || typeof parsed.carpetas !== "object") return null;
        return parsed;
    } catch (_) {
        return null;
    }
}

function guardarCacheLocal() {
    try {
        localStorage.setItem(LS_CACHE_KEY, JSON.stringify({
            meta: metaLocal,
            carpetas: carpetasRaw
        }));
    } catch (err) {
        console.warn("No se pudo persistir caché local del catálogo por modelo:", err?.message || err);
    }
}

function reconstruirIndicesCatalogo() {
    const mapaGlobal = new Map();
    const mapaPorModelo = new Map();
    const lista = [];

    const modelosKeys = Object.keys(carpetasRaw).sort();

    modelosKeys.forEach((mKey) => {
        const datos = carpetasRaw[mKey] || {};
        const subMapa = new Map();
        const keys = Object.keys(datos);

        for (let i = 0; i < keys.length; i++) {
            const cleanKey = cleanPartNumber(keys[i]);
            if (!cleanKey) continue;
            const item = decodificarEntradaCatalogo(cleanKey, datos[keys[i]], mKey);
            if (!item) continue;

            subMapa.set(cleanKey, item);
            lista.push(item);

            const existenteGlobal = mapaGlobal.get(cleanKey);
            if (!existenteGlobal || (item.updatedAt || 0) >= (existenteGlobal.updatedAt || 0)) {
                mapaGlobal.set(cleanKey, item);
            }
        }

        mapaPorModelo.set(mKey, subMapa);
    });

    lista.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

    window.catalogoSinStockMap = mapaGlobal;
    window.catalogoPorModeloMap = mapaPorModelo;
    window.piezasCotizadasSinStock = lista;
}

function modeloNecesitaDescarga(mKey) {
    const infoRemota = metaRemota.modelos?.[mKey];
    if (!infoRemota) return false;
    const vRemota = Number(infoRemota.v) || 0;
    const vLocal = Number(metaLocal.modelos?.[mKey]?.v) || 0;
    return vRemota !== vLocal || !carpetasRaw[mKey];
}

/**
 * Carga inicial en arranque:
 *  - Hidrata todas las carpetas ya cacheadas en localStorage (0 lecturas).
 *  - Lee ÚNICAMENTE 1 documento de metadatos (catalogo_cotizadas_meta) para
 *    saber qué carpetas de modelos existen y qué versión tiene cada una.
 *  - NO descarga carpetas de vehículos innecesariamente; cada carpeta se baja
 *    bajo demanda al seleccionar/escribir ese modelo (o al abrirla en Inventario).
 */
export async function cargarCatalogoCotizadasDesdeDB(descargarPendientes = false) {
    const cache = leerCacheLocal();
    if (cache) {
        metaLocal = {
            schema: 2,
            version: Number(cache.meta?.version) || 0,
            modelos: cache.meta?.modelos || {},
            fechaActualizacion: cache.meta?.fechaActualizacion || "Nunca"
        };
        carpetasRaw = cache.carpetas || {};
        reconstruirIndicesCatalogo();
    }

    try {
        // ÚNICA lectura fija al iniciar la app
        const metaSnap = await getDoc(doc(db, "configuracion", META_DOC_ID));
        if (!metaSnap.exists()) {
            metaRemota = { schema: 2, version: 0, modelos: {}, fechaActualizacion: "Nunca" };
            if (window.renderTablaCatalogoSinStock) window.renderTablaCatalogoSinStock();
            return { lecturas: 1, descargados: 0, total: window.piezasCotizadasSinStock.length };
        }

        const data = metaSnap.data() || {};
        const remoteModelos = (data.modelos && typeof data.modelos === "object") ? data.modelos : {};

        metaRemota = {
            schema: Number(data.schema) || 2,
            version: Number(data.version) || 0,
            modelos: remoteModelos,
            fechaActualizacion: data.fechaActualizacion || "Nunca"
        };

        // Limpiar carpetas locales que ya no existen remotamente
        const setRemoto = new Set(Object.keys(remoteModelos));
        let huboLimpieza = false;
        Object.keys(carpetasRaw).forEach((mKey) => {
            if (!setRemoto.has(mKey)) {
                delete carpetasRaw[mKey];
                delete metaLocal.modelos[mKey];
                huboLimpieza = true;
            }
        });
        if (huboLimpieza) {
            reconstruirIndicesCatalogo();
            guardarCacheLocal();
        }

        let descargados = 0;
        if (descargarPendientes) {
            const pendientes = Object.keys(remoteModelos).filter(mKey => modeloNecesitaDescarga(mKey));
            if (pendientes.length > 0) {
                await Promise.all(pendientes.map(mKey => descargarCarpetaModelo(mKey)));
                descargados = pendientes.length;
            }
        }

        if (window.renderTablaCatalogoSinStock) window.renderTablaCatalogoSinStock();

        return {
            lecturas: 1 + descargados,
            descargados,
            total: window.piezasCotizadasSinStock.length
        };
    } catch (err) {
        console.error("Error cargando metadatos del catálogo por modelo:", err);
        if (window.renderTablaCatalogoSinStock) window.renderTablaCatalogoSinStock();
        return { lecturas: 0, descargados: 0, total: window.piezasCotizadasSinStock.length, error: true };
    }
}

async function descargarCarpetaModelo(mKey) {
    if (descargasEnVuelo.has(mKey)) {
        return descargasEnVuelo.get(mKey);
    }

    const promesa = (async () => {
        const snap = await getDoc(doc(db, "configuracion", `${MODELO_DOC_PREFIX}${mKey}`));
        const datos = (snap.exists() && snap.data()?.datos && typeof snap.data().datos === "object")
            ? snap.data().datos
            : {};

        carpetasRaw[mKey] = datos;
        const infoRemota = metaRemota.modelos?.[mKey] || {};
        metaLocal.modelos[mKey] = {
            v: Number(infoRemota.v) || Date.now(),
            n: Object.keys(datos).length
        };
        metaLocal.version = Math.max(metaLocal.version || 0, metaRemota.version || 0);
        metaLocal.fechaActualizacion = metaRemota.fechaActualizacion || metaLocal.fechaActualizacion;

        reconstruirIndicesCatalogo();
        guardarCacheLocal();
        if (window.renderTablaCatalogoSinStock) window.renderTablaCatalogoSinStock();
        return { descargado: true, lecturas: 1, count: Object.keys(datos).length };
    })();

    descargasEnVuelo.set(mKey, promesa);
    try {
        return await promesa;
    } finally {
        descargasEnVuelo.delete(mKey);
    }
}

/**
 * Carga bajo demanda la carpeta de un vehículo específico (ej. "CRETA", "HB20").
 * - Si ya está actualizada en caché local -> 0 lecturas en Firestore.
 * - Si no existe en la nube -> 0 lecturas en Firestore.
 * - Si existe en la nube con versión nueva -> SOLO 1 lectura (esa única carpeta).
 */
export async function asegurarModeloCargado(modeloRaw) {
    const mKey = normalizarModeloCarpeta(modeloRaw);
    if (!metaRemota.modelos?.[mKey]) {
        return { modelo: mKey, descargado: false, lecturas: 0, count: (window.catalogoPorModeloMap.get(mKey)?.size || 0) };
    }
    if (!modeloNecesitaDescarga(mKey)) {
        return { modelo: mKey, descargado: false, lecturas: 0, count: (window.catalogoPorModeloMap.get(mKey)?.size || 0) };
    }
    try {
        const res = await descargarCarpetaModelo(mKey);
        return { modelo: mKey, ...res };
    } catch (err) {
        console.error(`Error descargando carpeta del modelo ${mKey}:`, err);
        return { modelo: mKey, descargado: false, lecturas: 0, error: true, count: (window.catalogoPorModeloMap.get(mKey)?.size || 0) };
    }
}

/**
 * Devuelve resumen rápido de una carpeta (para el badge en Nueva Cotización).
 */
export function obtenerInfoCarpetaModelo(modeloRaw) {
    const mKey = normalizarModeloCarpeta(modeloRaw);
    const localMap = window.catalogoPorModeloMap?.get(mKey);
    const remoteInfo = metaRemota.modelos?.[mKey];
    const count = localMap ? localMap.size : (Number(remoteInfo?.n) || 0);
    const pendiente = modeloNecesitaDescarga(mKey);
    return {
        modelo: mKey,
        label: formatearEtiquetaModelo(mKey),
        count,
        pendiente
    };
}

/**
 * Búsqueda O(1) en memoria (0 lecturas a Firebase).
 * Si se proporciona modeloActual, prioriza primero la carpeta de ese vehículo;
 * si no está ahí, busca en el resto de carpetas cargadas (último precio global).
 */
export function buscarEnCatalogoCotizadas(cleanSerie, modeloActual = "") {
    if (!cleanSerie) return null;

    if (modeloActual && String(modeloActual).trim()) {
        const mKey = normalizarModeloCarpeta(modeloActual);
        const enModelo = window.catalogoPorModeloMap?.get(mKey)?.get(cleanSerie);
        if (enModelo) return enModelo;
    }

    return window.catalogoSinStockMap?.get(cleanSerie) || null;
}

/**
 * Guarda las piezas sin existencia de una cotización directamente en la carpeta
 * del modelo del vehículo (ej. configuracion/catalogo_modelo_CRETA).
 * - 0 lecturas a Firestore.
 * - 0 escrituras si la descripción y el precio ya coinciden en esa carpeta.
 * - 1 sola escritura de carpeta + 1 escritura de meta para N piezas de la cotización.
 */
export async function registrarPiezasSinExistencia(refacciones, fechaStr = getTodayDDMMYYYY(), modeloRaw = "") {
    if (window.modoPrueba) return { guardadas: 0, escrituras: 0, modelo: normalizarModeloCarpeta(modeloRaw) };
    if (!Array.isArray(refacciones) || refacciones.length === 0) {
        return { guardadas: 0, escrituras: 0, modelo: normalizarModeloCarpeta(modeloRaw) };
    }

    const mKey = normalizarModeloCarpeta(modeloRaw);
    const ahora = Date.now();
    const candidatas = new Map();

    refacciones.forEach((ref) => {
        const serieRaw = String(ref?.numeroParte || "").trim().toUpperCase();
        const cleanSerie = cleanPartNumber(serieRaw);
        if (!cleanSerie) return;

        // Solo guardar piezas SIN existencia (0, BO, PDC)
        const dispRaw = String(ref?.disponibilidad ?? "0").trim().toUpperCase();
        const cantDisp = parseInt(dispRaw, 10);
        const tieneExistencia = !Number.isNaN(cantDisp) && cantDisp > 0;
        if (tieneExistencia) return;

        const descripcion = String(ref?.descripcion || "").trim().toUpperCase();
        const precio = Math.max(0, Math.round((parseFloat(ref?.precioUnitario) || 0) * 100) / 100);
        if (!descripcion && precio <= 0) return;

        candidatas.set(cleanSerie, {
            cleanSerie,
            serie: serieRaw,
            descripcion,
            precio,
            fecha: fechaStr,
            updatedAt: ahora
        });
    });

    if (candidatas.size === 0) return { guardadas: 0, escrituras: 0, modelo: mKey };

    const mapaModelo = window.catalogoPorModeloMap?.get(mKey);
    const cambiosDatos = {};
    let totalCambios = 0;

    candidatas.forEach((item, cleanSerie) => {
        const existente = mapaModelo?.get(cleanSerie);
        if (
            existente &&
            existente.descripcion === item.descripcion &&
            Math.abs((existente.precio || 0) - item.precio) < 0.005 &&
            existente.serie === item.serie
        ) {
            return;
        }
        cambiosDatos[cleanSerie] = codificarEntradaCatalogo(item);
        totalCambios++;
    });

    if (totalCambios === 0) return { guardadas: 0, escrituras: 0, modelo: mKey };

    // 1. Escritura atómica por lote en la carpeta del modelo
    await setDoc(
        doc(db, "configuracion", `${MODELO_DOC_PREFIX}${mKey}`),
        { modelo: mKey, datos: cambiosDatos },
        { merge: true }
    );

    // Actualizar mapa local antes de calcular conteo aproximado
    if (!carpetasRaw[mKey]) carpetasRaw[mKey] = {};
    Object.assign(carpetasRaw[mKey], cambiosDatos);
    const conteoCarpeta = Object.keys(carpetasRaw[mKey]).length;

    // 2. Actualizar únicamente la entrada de este modelo en meta (merge seguro entre equipos)
    await setDoc(
        doc(db, "configuracion", META_DOC_ID),
        {
            schema: 2,
            version: ahora,
            modelos: {
                [mKey]: { v: ahora, n: conteoCarpeta }
            },
            fechaActualizacion: fechaStr
        },
        { merge: true }
    );

    metaLocal.modelos[mKey] = { v: ahora, n: conteoCarpeta };
    metaLocal.version = ahora;
    metaLocal.fechaActualizacion = fechaStr;

    metaRemota.modelos[mKey] = { v: ahora, n: conteoCarpeta };
    metaRemota.version = ahora;
    metaRemota.fechaActualizacion = fechaStr;

    reconstruirIndicesCatalogo();
    guardarCacheLocal();
    if (window.renderTablaCatalogoSinStock) window.renderTablaCatalogoSinStock();

    return {
        guardadas: totalCambios,
        escrituras: 2,
        modelo: mKey,
        modeloLabel: formatearEtiquetaModelo(mKey)
    };
}

/**
 * Editar descripción, precio o carpeta de vehículo de una pieza guardada.
 */
async function editarPiezaCatalogoSinStock(cleanSerie, modeloOrigen) {
    const mOrigen = normalizarModeloCarpeta(modeloOrigen);
    const pieza = window.catalogoPorModeloMap?.get(mOrigen)?.get(cleanSerie);
    if (!pieza) return;

    const datalistOpts = MODELOS_HYUNDAI_SUGERIDOS
        .map(m => `<option value="${escapeHTML(m)}"></option>`)
        .join("");

    const { value: formValues } = await Swal.fire({
        title: `✏️ Editar ${escapeHTML(pieza.serie)}`,
        html: `
            <div style="text-align:left; display:flex; flex-direction:column; gap:10px; margin-top:8px;">
                <label style="font-size:12px; font-weight:700; color:#555;">Carpeta / Vehículo (ej. HB20, CRETA, I10, TUCSON)</label>
                <input id="swal-cat-modelo" list="swal-modelos-list" class="swal2-input" style="margin:0; width:100%; text-transform:uppercase;" value="${escapeHTML(pieza.modeloLabel)}">
                <datalist id="swal-modelos-list">${datalistOpts}</datalist>
                <label style="font-size:12px; font-weight:700; color:#555;">Descripción</label>
                <input id="swal-cat-desc" class="swal2-input" style="margin:0; width:100%; text-transform:uppercase;" value="${escapeHTML(pieza.descripcion)}">
                <label style="font-size:12px; font-weight:700; color:#555;">Último Precio Unitario (MXN)</label>
                <input id="swal-cat-precio" type="number" min="0" step="0.01" class="swal2-input" style="margin:0; width:100%;" value="${Number(pieza.precio || 0).toFixed(2)}">
            </div>
        `,
        focusConfirm: false,
        showCancelButton: true,
        confirmButtonText: "💾 Guardar",
        cancelButtonText: "Cancelar",
        preConfirm: () => {
            const modelo = normalizarModeloCarpeta(document.getElementById("swal-cat-modelo")?.value || "");
            const desc = (document.getElementById("swal-cat-desc")?.value || "").trim().toUpperCase();
            const precio = parseFloat(document.getElementById("swal-cat-precio")?.value);
            if (!desc && (Number.isNaN(precio) || precio <= 0)) {
                Swal.showValidationMessage("Ingresa al menos una descripción o un precio mayor a 0.");
                return false;
            }
            return { modelo, desc, precio: Number.isNaN(precio) ? 0 : Math.max(0, precio) };
        }
    });

    if (!formValues) return;

    if (window.modoPrueba) {
        Swal.fire("Modo Prueba", "Desactiva el modo prueba para guardar cambios en la nube.", "info");
        return;
    }

    Swal.fire({ title: "Actualizando carpeta...", allowOutsideClick: false, didOpen: () => Swal.showLoading() });
    try {
        await registrarPiezasSinExistencia([{
            numeroParte: pieza.serie,
            descripcion: formValues.desc,
            disponibilidad: "PDC",
            precioUnitario: formValues.precio
        }], getTodayDDMMYYYY(), formValues.modelo);

        // Si cambió de carpeta de vehículo, borrarla de la carpeta anterior
        if (formValues.modelo !== mOrigen) {
            await eliminarPiezaEnNubeInterno(cleanSerie, mOrigen);
        }

        Swal.fire({ toast: true, position: "top-end", icon: "success", title: `Guardada en carpeta ${formatearEtiquetaModelo(formValues.modelo)}`, showConfirmButton: false, timer: 2200 });
    } catch (err) {
        console.error("Error editando pieza del catálogo:", err);
        Swal.fire("Error", "No se pudo actualizar la pieza en la nube.", "error");
    }
}

async function eliminarPiezaEnNubeInterno(cleanSerie, mKey) {
    const ahora = Date.now();
    const fechaHoy = getTodayDDMMYYYY();

    await updateDoc(doc(db, "configuracion", `${MODELO_DOC_PREFIX}${mKey}`), {
        [`datos.${cleanSerie}`]: deleteField()
    });

    if (carpetasRaw[mKey]) {
        delete carpetasRaw[mKey][cleanSerie];
    }
    const conteoRestante = Object.keys(carpetasRaw[mKey] || {}).length;

    await setDoc(doc(db, "configuracion", META_DOC_ID), {
        schema: 2,
        version: ahora,
        modelos: {
            [mKey]: { v: ahora, n: conteoRestante }
        },
        fechaActualizacion: fechaHoy
    }, { merge: true });

    metaLocal.modelos[mKey] = { v: ahora, n: conteoRestante };
    metaLocal.version = ahora;
    metaLocal.fechaActualizacion = fechaHoy;

    metaRemota.modelos[mKey] = { v: ahora, n: conteoRestante };
    metaRemota.version = ahora;
    metaRemota.fechaActualizacion = fechaHoy;

    reconstruirIndicesCatalogo();
    guardarCacheLocal();
    if (window.renderTablaCatalogoSinStock) window.renderTablaCatalogoSinStock();
}

async function eliminarPiezaCatalogoSinStock(cleanSerie, modeloOrigen) {
    const mKey = normalizarModeloCarpeta(modeloOrigen);
    const pieza = window.catalogoPorModeloMap?.get(mKey)?.get(cleanSerie);
    if (!pieza) return;

    const conf = await Swal.fire({
        title: "¿Eliminar de la carpeta?",
        html: `Se eliminará <b>${escapeHTML(pieza.serie)}</b> de la carpeta <b>${escapeHTML(pieza.modeloLabel)}</b>.<br><small>Las cotizaciones históricas no se modifican.</small>`,
        icon: "warning",
        showCancelButton: true,
        confirmButtonText: "Sí, eliminar",
        cancelButtonText: "Cancelar",
        confirmButtonColor: "#b83227"
    });
    if (!conf.isConfirmed) return;

    if (window.modoPrueba) {
        Swal.fire("Modo Prueba", "Desactiva el modo prueba para eliminar en la nube.", "info");
        return;
    }

    Swal.fire({ title: "Eliminando...", allowOutsideClick: false, didOpen: () => Swal.showLoading() });
    try {
        await eliminarPiezaEnNubeInterno(cleanSerie, mKey);
        Swal.fire({ toast: true, position: "top-end", icon: "success", title: "Pieza eliminada", showConfirmButton: false, timer: 2000 });
    } catch (err) {
        console.error("Error eliminando pieza del catálogo:", err);
        Swal.fire("Error", "No se pudo eliminar la pieza en la nube.", "error");
    }
}

// =========================================================================
// GESTIÓN DE CARPETAS Y TABLA EN LA VISTA DE INVENTARIO
// =========================================================================
let filtroCatTimer = null;
window.filtrarTablaCatalogoSinStock = function () {
    if (filtroCatTimer) clearTimeout(filtroCatTimer);
    filtroCatTimer = setTimeout(() => window.renderTablaCatalogoSinStock(), 120);
};

window.seleccionarCarpetaModelo = async function (mKey) {
    carpetaFiltroActiva = mKey || "TODOS";

    if (carpetaFiltroActiva !== "TODOS" && modeloNecesitaDescarga(carpetaFiltroActiva)) {
        const res = await asegurarModeloCargado(carpetaFiltroActiva);
        if (!res.error && res.descargado) {
            Swal.fire({
                toast: true,
                position: "top-end",
                icon: "info",
                title: `Carpeta ${formatearEtiquetaModelo(carpetaFiltroActiva)} descargada (1 lectura)`,
                showConfirmButton: false,
                timer: 1800
            });
        }
    }

    window.renderTablaCatalogoSinStock();
};

window.sincronizarCatalogoSinStockManual = async function () {
    const btn = document.getElementById("btn-sync-catalogo-sin-stock");
    if (btn) btn.disabled = true;
    try {
        // Si hay una carpeta específica seleccionada, primero checa meta (1 lectura) y baja solo esa carpeta si cambió
        if (carpetaFiltroActiva !== "TODOS") {
            const metaRes = await cargarCatalogoCotizadasDesdeDB(false);
            const modRes = await asegurarModeloCargado(carpetaFiltroActiva);
            const totalLecturas = (metaRes.lecturas || 0) + (modRes.lecturas || 0);
            Swal.fire({
                toast: true,
                position: "top-end",
                icon: metaRes.error || modRes.error ? "error" : "success",
                title: modRes.descargado
                    ? `${formatearEtiquetaModelo(carpetaFiltroActiva)} actualizada (${totalLecturas} lecturas)`
                    : `${formatearEtiquetaModelo(carpetaFiltroActiva)} al día (${totalLecturas} lectura)`,
                showConfirmButton: false,
                timer: 2400
            });
        } else {
            const res = await cargarCatalogoCotizadasDesdeDB(true);
            Swal.fire({
                toast: true,
                position: "top-end",
                icon: res.error ? "error" : "success",
                title: res.error
                    ? "Error al sincronizar catálogo"
                    : res.descargados > 0
                        ? `Carpetas actualizadas (${res.descargados} descargadas · ${res.lecturas} lecturas)`
                        : `Todas las carpetas al día (solo 1 lectura)`,
                showConfirmButton: false,
                timer: 2600
            });
        }
    } finally {
        if (btn) btn.disabled = false;
    }
};

window.cambiarTabInventario = function (tab) {
    const panelFisico = document.getElementById("panel-inv-fisico");
    const panelCat = document.getElementById("panel-inv-catalogo-sin-stock");
    const btnFisico = document.getElementById("tab-inv-fisico");
    const btnCat = document.getElementById("tab-inv-catalogo");
    if (!panelFisico || !panelCat) return;

    const esCat = tab === "catalogo";
    panelFisico.style.display = esCat ? "none" : "block";
    panelCat.style.display = esCat ? "block" : "none";
    if (btnFisico) btnFisico.classList.toggle("active", !esCat);
    if (btnCat) btnCat.classList.toggle("active", esCat);

    if (esCat) window.renderTablaCatalogoSinStock();
    else if (window.renderTablaInventario) window.renderTablaInventario();
};

function obtenerCarpetasDisponibles() {
    const set = new Set([
        ...Object.keys(metaRemota.modelos || {}),
        ...Object.keys(carpetasRaw || {})
    ]);
    return Array.from(set)
        .filter((mKey) => {
            const nLocal = window.catalogoPorModeloMap?.get(mKey)?.size || 0;
            const nRemoto = Number(metaRemota.modelos?.[mKey]?.n) || 0;
            return nLocal > 0 || nRemoto > 0;
        })
        .sort((a, b) => {
            if (a === "GENERAL") return 1;
            if (b === "GENERAL") return -1;
            return a.localeCompare(b);
        });
}

function renderChipsCarpetas(carpetas) {
    const container = document.getElementById("catalogo-carpetas-chips");
    if (!container) return;

    if (carpetaFiltroActiva !== "TODOS" && !carpetas.includes(carpetaFiltroActiva)) {
        carpetaFiltroActiva = "TODOS";
    }

    const totalEstimado = carpetas.reduce((acc, mKey) => {
        const localSize = window.catalogoPorModeloMap?.get(mKey)?.size;
        const n = (localSize !== undefined && !modeloNecesitaDescarga(mKey))
            ? localSize
            : Math.max(localSize || 0, Number(metaRemota.modelos?.[mKey]?.n) || 0);
        return acc + n;
    }, 0);

    container.innerHTML = "";

    const btnTodos = document.createElement("button");
    btnTodos.type = "button";
    btnTodos.className = `modelo-folder-chip ${carpetaFiltroActiva === "TODOS" ? "active" : ""}`;
    btnTodos.innerHTML = `📂 Todas <span class="cat-badge-pill">${totalEstimado}</span>`;
    btnTodos.addEventListener("click", () => window.seleccionarCarpetaModelo("TODOS"));
    container.appendChild(btnTodos);

    carpetas.forEach((mKey) => {
        const pendiente = modeloNecesitaDescarga(mKey);
        const localSize = window.catalogoPorModeloMap?.get(mKey)?.size || 0;
        const count = pendiente
            ? (Number(metaRemota.modelos?.[mKey]?.n) || localSize)
            : localSize;

        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `modelo-folder-chip ${carpetaFiltroActiva === mKey ? "active" : ""}${pendiente ? " has-cloud-update" : ""}`;
        btn.title = pendiente
            ? `Hay actualizaciones en la nube para ${formatearEtiquetaModelo(mKey)} (clic para descargar en 1 lectura)`
            : `Ver piezas de ${formatearEtiquetaModelo(mKey)} (en caché local, 0 lecturas)`;
        btn.innerHTML = `${pendiente ? "☁️" : "🚗"} ${escapeHTML(formatearEtiquetaModelo(mKey))} <span class="cat-badge-pill">${count}</span>`;
        btn.addEventListener("click", () => window.seleccionarCarpetaModelo(mKey));
        container.appendChild(btn);
    });
}

window.renderTablaCatalogoSinStock = function () {
    const carpetas = obtenerCarpetasDisponibles();

    const totalGlobalEstimado = carpetas.reduce((acc, mKey) => {
        const localSize = window.catalogoPorModeloMap?.get(mKey)?.size || 0;
        const remoteN = Number(metaRemota.modelos?.[mKey]?.n) || 0;
        return acc + (modeloNecesitaDescarga(mKey) ? Math.max(localSize, remoteN) : localSize);
    }, 0);

    const badgeCount = document.getElementById("badge-count-catalogo-sin-stock");
    if (badgeCount) {
        badgeCount.textContent = String(totalGlobalEstimado);
    }

    const pendientesCount = carpetas.filter(m => modeloNecesitaDescarga(m)).length;
    const metaLbl = document.getElementById("catalogo-sin-stock-meta-lbl");
    if (metaLbl) {
        const notaPend = pendientesCount > 0
            ? ` · ${pendientesCount} ${pendientesCount === 1 ? "carpeta con novedad" : "carpetas con novedades"} en nube`
            : " · Caché al día";
        metaLbl.textContent = `${carpetas.length} ${carpetas.length === 1 ? "carpeta" : "carpetas"} de vehículo · ${window.piezasCotizadasSinStock.length.toLocaleString("es-MX")} piezas en caché · Últ. cambio: ${metaRemota.fechaActualizacion || metaLocal.fechaActualizacion || "Nunca"}${notaPend}`;
    }

    renderChipsCarpetas(carpetas);

    const tbody = document.querySelector("#tabla-catalogo-sin-stock tbody");
    if (!tbody) return;
    tbody.innerHTML = "";

    const filtroEl = document.getElementById("filtro-catalogo-sin-stock");
    const termino = (filtroEl ? filtroEl.value : "").trim().toUpperCase();
    const cleanTerm = cleanPartNumber(termino);

    const baseLista = carpetaFiltroActiva === "TODOS"
        ? window.piezasCotizadasSinStock
        : Array.from(window.catalogoPorModeloMap?.get(carpetaFiltroActiva)?.values() || [])
            .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

    const filtradas = termino
        ? baseLista.filter(p =>
            p.searchKey.includes(termino) ||
            (cleanTerm && p.cleanSerie.includes(cleanTerm))
        )
        : baseLista;

    const mostrar = filtradas.slice(0, 300);
    const fragment = document.createDocumentFragment();

    mostrar.forEach((p) => {
        const enInv = window.inventarioMap?.get(p.cleanSerie);
        const estadoStock = enInv && enInv.disponible > 0
            ? `<span class="vp-badge vp-badge-ok">Ya en stock (${escapeHTML(enInv.disponible)})</span>`
            : `<span class="vp-badge vp-badge-err">Sin existencia</span>`;

        const tr = document.createElement("tr");
        tr.innerHTML = `
            <td style="padding:8px;"><span class="modelo-tag-pill">🚗 ${escapeHTML(p.modeloLabel)}</span></td>
            <td style="font-weight:bold; padding:8px;">${escapeHTML(p.serie)}</td>
            <td style="padding:8px;">${escapeHTML(p.descripcion || "SIN DESCRIPCIÓN")}</td>
            <td style="padding:8px; text-align:right; font-weight:700;">$${Number(p.precio || 0).toFixed(2)}</td>
            <td style="padding:8px; text-align:center;">${estadoStock}</td>
            <td style="padding:8px; text-align:center; font-size:12px; color:var(--texto-secundario);">${escapeHTML(p.fecha || "-")}</td>
            <td style="padding:8px; text-align:center; white-space:nowrap;"></td>
        `;

        const tdAccion = tr.lastElementChild;

        const btnEdit = document.createElement("button");
        btnEdit.type = "button";
        btnEdit.className = "btn-pildora";
        btnEdit.style.cssText = "padding:4px 10px; font-size:11px; margin-right:6px;";
        btnEdit.textContent = "✏️ Editar";
        btnEdit.addEventListener("click", () => editarPiezaCatalogoSinStock(p.cleanSerie, p.modelo));

        const btnDel = document.createElement("button");
        btnDel.type = "button";
        btnDel.className = "btn-danger";
        btnDel.style.cssText = "padding:4px 9px; font-size:11px;";
        btnDel.textContent = "✕";
        btnDel.title = "Eliminar de esta carpeta";
        btnDel.addEventListener("click", () => eliminarPiezaCatalogoSinStock(p.cleanSerie, p.modelo));

        tdAccion.appendChild(btnEdit);
        tdAccion.appendChild(btnDel);
        fragment.appendChild(tr);
    });

    if (filtradas.length === 0) {
        const tr = document.createElement("tr");
        const msg = pendientesCount > 0 && carpetaFiltroActiva === "TODOS" && window.piezasCotizadasSinStock.length === 0
            ? `Hay ${pendientesCount} carpetas en la nube esperando descarga bajo demanda. Haz clic en una carpeta de vehículo arriba o pulsa "🔄 Sincronizar" para cargarlas.`
            : "No hay piezas guardadas en esta carpeta todavía. Al cotizar piezas sin existencia se clasificarán automáticamente por vehículo.";
        tr.innerHTML = `<td colspan="7" style="text-align:center; padding:18px; color:var(--texto-secundario);">${msg}</td>`;
        fragment.appendChild(tr);
    } else if (filtradas.length > 300) {
        const tr = document.createElement("tr");
        tr.innerHTML = `<td colspan="7" style="text-align:center; padding:10px; color:var(--texto-secundario);">Mostrando 300 de ${filtradas.length.toLocaleString("es-MX")} registros. Usa el filtro o selecciona una carpeta específica.</td>`;
        fragment.appendChild(tr);
    }

    tbody.appendChild(fragment);
};

window.normalizarModeloCarpeta = normalizarModeloCarpeta;
window.formatearEtiquetaModelo = formatearEtiquetaModelo;
window.asegurarModeloCargado = asegurarModeloCargado;
window.obtenerInfoCarpetaModelo = obtenerInfoCarpetaModelo;
window.buscarEnCatalogoCotizadas = buscarEnCatalogoCotizadas;
window.cargarCatalogoCotizadasDesdeDB = cargarCatalogoCotizadasDesdeDB;
window.registrarPiezasSinExistencia = registrarPiezasSinExistencia;
