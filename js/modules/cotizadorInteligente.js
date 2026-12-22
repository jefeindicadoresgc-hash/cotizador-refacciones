import { db } from "../config/firebase.js";
import { doc, getDoc, setDoc } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
import { escapeHTML, cleanPartNumber } from "../utils/formatters.js";
import { normalizarModeloCarpeta, formatearEtiquetaModelo } from "./catalogoCotizadas.js";

// =========================================================================
// MÓDULO: COTIZADOR INTELIGENTE (RELACIÓN VIN → MODELO/AÑO + PIEZAS COMUNES)
// - Decodifica año modelo (10.º dígito ISO) y modelo/versión por prefijo VIN
//   combinando reglas Hyundai México + aprendizaje automático en Firestore.
// - Sugiere piezas frecuentes/favoritas por Modelo + Año (separando otros
//   años con alerta de versión para evitar cruces incorrectos).
// - Mínimas lecturas Firestore: 2 docs cacheados en localStorage al iniciar.
// =========================================================================

const DOC_VIN_APRENDIZAJE = "vin_modelo_aprendizaje";
const DOC_PIEZAS_COMUNES = "piezas_comunes_modelos";
const LS_VIN_KEY = "hyundai_vin_aprendizaje_v1";
const LS_COMUNES_KEY = "hyundai_piezas_comunes_v1";

const MAPA_ANIO_VIN = {
    A: 2010, B: 2011, C: 2012, D: 2013, E: 2014, F: 2015, G: 2016, H: 2017,
    J: 2018, K: 2019, L: 2020, M: 2021, N: 2022, P: 2023, R: 2024, S: 2025,
    T: 2026, V: 2027, W: 2028, X: 2029, Y: 2030,
    1: 2001, 2: 2002, 3: 2003, 4: 2004, 5: 2005, 6: 2006, 7: 2007, 8: 2008, 9: 2009
};

// Reglas base de prefijos VIN Hyundai (México / LATAM) como respaldo cuando aún no existe aprendizaje exacto
const REGLAS_PREFIJO_VIN_HYUNDAI = [
    { prefix: "9BH", modelo: "HB20" },
    { prefix: "MALC", modelo: "CRETA" },
    { prefix: "MALA", modelo: "GRAND I10" },
    { prefix: "MALB", modelo: "GRAND I10" },
    { prefix: "KMHD", modelo: "ELANTRA" },
    { prefix: "5NPD", modelo: "ELANTRA" },
    { prefix: "KMHJ", modelo: "TUCSON" },
    { prefix: "5NMJ", modelo: "TUCSON" },
    { prefix: "TMAJ", modelo: "TUCSON" },
    { prefix: "3KMJ", modelo: "TUCSON" },
    { prefix: "KMHS", modelo: "SANTA FE" },
    { prefix: "5NMS", modelo: "SANTA FE" },
    { prefix: "KM8R", modelo: "PALISADE" },
    { prefix: "KMHC", modelo: "ACCENT" },
    { prefix: "3KPC", modelo: "ACCENT" },
    { prefix: "3KMC", modelo: "ACCENT" },
    { prefix: "KMHL", modelo: "SONATA" },
    { prefix: "5NPE", modelo: "SONATA" },
    { prefix: "KMHK", modelo: "KONA" },
    { prefix: "KMHR", modelo: "VENUE" },
    { prefix: "KMHY", modelo: "IONIQ" },
    { prefix: "KM8K", modelo: "IONIQ" },
    { prefix: "KMJF", modelo: "STARIA" },
    { prefix: "KMFZ", modelo: "H100" }
];

let vinAprendizaje = { exactos: {}, plataformas: {} };
let piezasComunesPorModelo = {}; // { CRETA: { [cleanSerie]: { serie, descripcion, count, favorito, anios: [], notaVersion, updatedAt } } }
let mostrarOtrosAnios = false;
let datosCargados = false;

function leerLS(key, fallback) {
    try {
        const raw = localStorage.getItem(key);
        if (!raw) return fallback;
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === "object" ? parsed : fallback;
    } catch {
        return fallback;
    }
}

function guardarLS(key, val) {
    try {
        localStorage.setItem(key, JSON.stringify(val));
    } catch { /* cuota llena */ }
}

export function decodificarAnioVin(vinRaw) {
    const vin = String(vinRaw || "").replace(/[^A-Z0-9]/gi, "").toUpperCase();
    if (vin.length < 10) return "";
    const anio = MAPA_ANIO_VIN[vin.charAt(9)];
    return anio ? String(anio) : "";
}

function extraerClavesVin(vinRaw) {
    const vin = String(vinRaw || "").replace(/[^A-Z0-9]/gi, "").toUpperCase();
    if (vin.length < 10) return null;
    return {
        vin,
        wmiVdsAnio: `${vin.slice(0, 8)}_${vin.charAt(9)}`, // 8 chars (fabricante+plataforma+versión) + año
        plataforma: vin.slice(0, 7),                        // 7 chars (plataforma / carrocería)
        wmi4: vin.slice(0, 4),
        wmi3: vin.slice(0, 3),
        anio: decodificarAnioVin(vin)
    };
}

export async function cargarCotizadorInteligenteDesdeDB() {
    // 1. Hidratar inmediato desde localStorage
    const lsVin = leerLS(LS_VIN_KEY, null);
    if (lsVin && typeof lsVin === "object") {
        vinAprendizaje = {
            exactos: lsVin.exactos || {},
            plataformas: lsVin.plataformas || {}
        };
    }
    const lsCom = leerLS(LS_COMUNES_KEY, null);
    if (lsCom && typeof lsCom === "object") {
        piezasComunesPorModelo = lsCom;
    }

    // 2. Sincronizar con Firestore (2 lecturas únicas al abrir la app)
    try {
        const [snapVin, snapCom] = await Promise.all([
            getDoc(doc(db, "configuracion", DOC_VIN_APRENDIZAJE)),
            getDoc(doc(db, "configuracion", DOC_PIEZAS_COMUNES))
        ]);

        if (snapVin.exists()) {
            const d = snapVin.data() || {};
            vinAprendizaje = {
                exactos: { ...(vinAprendizaje.exactos || {}), ...(d.exactos || {}) },
                plataformas: { ...(vinAprendizaje.plataformas || {}), ...(d.plataformas || {}) }
            };
            guardarLS(LS_VIN_KEY, vinAprendizaje);
        }

        if (snapCom.exists()) {
            const d = snapCom.data() || {};
            if (d.modelos && typeof d.modelos === "object") {
                piezasComunesPorModelo = d.modelos;
                guardarLS(LS_COMUNES_KEY, piezasComunesPorModelo);
            }
        }
        datosCargados = true;
    } catch (err) {
        console.warn("Cotizador inteligente usando caché local:", err?.message || err);
    }
}

/**
 * Infere Año Modelo y Vehículo desde las relaciones del VIN.
 * Prioridad:
 *   1. Patrón exacto aprendido (VIN[0..7] + 10.º dígito) → modelo/versión exacta
 *   2. Patrón de plataforma aprendido (VIN[0..6]) → mismo chasis/modelo
 *   3. Reglas WMI/VDS Hyundai México → familia del vehículo
 *   4. Al menos el Año Modelo (10.º dígito ISO)
 */
export function inferirVehiculoDesdeVin(vinRaw) {
    const k = extraerClavesVin(vinRaw);
    if (!k) return { anio: "", modelo: "", origen: "" };

    const exacto = vinAprendizaje.exactos?.[k.wmiVdsAnio];
    if (exacto && exacto.modelo) {
        return {
            anio: exacto.anio || k.anio,
            modelo: String(exacto.modelo).trim().toUpperCase(),
            origen: "aprendido_exacto"
        };
    }

    const plat = vinAprendizaje.plataformas?.[k.plataforma];
    if (plat && plat.modelo) {
        return {
            anio: k.anio || plat.anio || "",
            modelo: String(plat.modelo).trim().toUpperCase(),
            origen: "aprendido_plataforma"
        };
    }

    for (const regla of REGLAS_PREFIJO_VIN_HYUNDAI) {
        if (k.vin.startsWith(regla.prefix)) {
            return {
                anio: k.anio,
                modelo: regla.modelo,
                origen: "wmi_hyundai"
            };
        }
    }

    return {
        anio: k.anio,
        modelo: "",
        origen: k.anio ? "solo_anio" : ""
    };
}

/**
 * Aprende automáticamente la relación prefijo VIN → Modelo/Año cuando se guarda una cotización.
 * Solo escribe en Firestore si hay información nueva o actualizada.
 */
export async function aprenderRelacionVinModelo(vinRaw, modeloRaw, anioRaw) {
    const k = extraerClavesVin(vinRaw);
    const modeloLimpio = String(modeloRaw || "").trim().toUpperCase();
    if (!k || k.vin.length !== 17 || !modeloLimpio) return false;

    const anioLimpio = String(anioRaw || k.anio || "").replace(/[^0-9]/g, "").slice(0, 4);
    const modeloBase = formatearEtiquetaModelo(normalizarModeloCarpeta(modeloLimpio));

    const prevExacto = vinAprendizaje.exactos?.[k.wmiVdsAnio];
    const prevPlat = vinAprendizaje.plataformas?.[k.plataforma];

    const cambioExacto = !prevExacto || prevExacto.modelo !== modeloLimpio || prevExacto.anio !== anioLimpio;
    const cambioPlat = !prevPlat || prevPlat.modelo !== modeloBase;

    if (!cambioExacto && !cambioPlat) return false;

    const ahora = Date.now();
    const patch = {};
    if (cambioExacto) {
        const entry = { modelo: modeloLimpio, anio: anioLimpio, ts: ahora };
        vinAprendizaje.exactos[k.wmiVdsAnio] = entry;
        patch.exactos = { [k.wmiVdsAnio]: entry };
    }
    if (cambioPlat && modeloBase !== "GENERAL") {
        const entryP = { modelo: modeloBase, ts: ahora };
        vinAprendizaje.plataformas[k.plataforma] = entryP;
        patch.plataformas = { [k.plataforma]: entryP };
    }

    guardarLS(LS_VIN_KEY, vinAprendizaje);

    if (!window.modoPrueba) {
        try {
            await setDoc(doc(db, "configuracion", DOC_VIN_APRENDIZAJE), patch, { merge: true });
        } catch (err) {
            console.warn("No se pudo guardar aprendizaje VIN:", err?.message || err);
        }
    }
    return true;
}

/**
 * Registra el uso de piezas cotizadas para construir automáticamente el ranking
 * de piezas comunes por Modelo + Año.
 */
export async function registrarUsoPiezasCotizadas(modeloRaw, anioRaw, refaccionesLista) {
    const mKey = normalizarModeloCarpeta(modeloRaw);
    if (!mKey || mKey === "GENERAL" || !Array.isArray(refaccionesLista) || refaccionesLista.length === 0) return;

    const anio = String(anioRaw || "").replace(/[^0-9]/g, "").slice(0, 4);
    if (!piezasComunesPorModelo[mKey]) piezasComunesPorModelo[mKey] = {};
    const bucket = piezasComunesPorModelo[mKey];

    const patchModelo = {};
    const ahora = Date.now();

    refaccionesLista.forEach(item => {
        const serie = String(item?.numeroParte || "").trim().toUpperCase();
        const cleanS = cleanPartNumber(serie);
        const desc = String(item?.descripcion || "").trim().toUpperCase();
        if (!cleanS || !desc) return;

        const prev = bucket[cleanS] || {
            serie,
            descripcion: desc,
            count: 0,
            favorito: false,
            anios: [],
            notaVersion: "",
            updatedAt: 0
        };

        const aniosSet = new Set(Array.isArray(prev.anios) ? prev.anios.map(String) : []);
        if (anio) aniosSet.add(anio);

        const actualizado = {
            serie: serie || prev.serie,
            descripcion: desc || prev.descripcion,
            count: (Number(prev.count) || 0) + 1,
            favorito: Boolean(prev.favorito),
            anios: Array.from(aniosSet).sort().slice(-12),
            notaVersion: prev.notaVersion || "",
            updatedAt: ahora
        };

        bucket[cleanS] = actualizado;
        patchModelo[cleanS] = actualizado;
    });

    if (Object.keys(patchModelo).length === 0) return;
    guardarLS(LS_COMUNES_KEY, piezasComunesPorModelo);

    if (!window.modoPrueba) {
        try {
            await setDoc(
                doc(db, "configuracion", DOC_PIEZAS_COMUNES),
                { modelos: { [mKey]: patchModelo }, updatedAt: ahora },
                { merge: true }
            );
        } catch (err) {
            console.warn("No se pudo actualizar ranking de piezas comunes:", err?.message || err);
        }
    }
}

export function esPiezaFavoritaModelo(modeloRaw, serieRaw) {
    const mKey = normalizarModeloCarpeta(modeloRaw);
    const cleanS = cleanPartNumber(serieRaw);
    if (!mKey || !cleanS) return false;
    return Boolean(piezasComunesPorModelo[mKey]?.[cleanS]?.favorito);
}

export async function alternarFavoritoPiezaComun({ modeloRaw, anioRaw, serie, descripcion, notaVersion = null }) {
    const mKey = normalizarModeloCarpeta(modeloRaw);
    const cleanS = cleanPartNumber(serie);
    if (!mKey || mKey === "GENERAL") {
        Swal.fire({ toast: true, position: "top-end", icon: "warning", title: "Indica primero el modelo del vehículo.", showConfirmButton: false, timer: 2000 });
        return false;
    }
    if (!cleanS) return false;

    const anio = String(anioRaw || "").replace(/[^0-9]/g, "").slice(0, 4);
    if (!piezasComunesPorModelo[mKey]) piezasComunesPorModelo[mKey] = {};
    const prev = piezasComunesPorModelo[mKey][cleanS] || {
        serie: String(serie || "").trim().toUpperCase(),
        descripcion: String(descripcion || "").trim().toUpperCase(),
        count: 1,
        favorito: false,
        anios: [],
        notaVersion: "",
        updatedAt: Date.now()
    };

    const nuevoEstado = !prev.favorito;
    const aniosSet = new Set(Array.isArray(prev.anios) ? prev.anios.map(String) : []);
    if (anio) aniosSet.add(anio);

    let notaFinal = prev.notaVersion || "";
    if (nuevoEstado && notaVersion === null) {
        const { value: notaInput, isDismissed } = await Swal.fire({
            title: "⭐ Fijar Pieza Común",
            html: `<div style="text-align:left; font-size:13px; color:#475569; margin-bottom:8px;">
                <b>${escapeHTML(prev.serie)}</b> · ${escapeHTML(descripcion || prev.descripcion || "")}<br>
                Carpeta: <b>${escapeHTML(formatearEtiquetaModelo(mKey))}</b>${anio ? ` · Año <b>${escapeHTML(anio)}</b>` : ""}
            </div>`,
            input: "text",
            inputLabel: "Nota opcional de versión / aplicación (ej. GLS, Delanteras, 2021-2024)",
            inputValue: notaFinal,
            inputPlaceholder: "Opcional...",
            showCancelButton: true,
            confirmButtonText: "⭐ Fijar",
            cancelButtonText: "Cancelar"
        });
        if (isDismissed) return prev.favorito;
        notaFinal = String(notaInput || "").trim().toUpperCase();
    } else if (typeof notaVersion === "string") {
        notaFinal = notaVersion.trim().toUpperCase();
    }

    const actualizado = {
        ...prev,
        serie: String(serie || prev.serie).trim().toUpperCase(),
        descripcion: String(descripcion || prev.descripcion).trim().toUpperCase(),
        favorito: nuevoEstado,
        anios: Array.from(aniosSet).sort().slice(-12),
        notaVersion: notaFinal,
        updatedAt: Date.now()
    };

    piezasComunesPorModelo[mKey][cleanS] = actualizado;
    guardarLS(LS_COMUNES_KEY, piezasComunesPorModelo);

    if (!window.modoPrueba) {
        try {
            await setDoc(
                doc(db, "configuracion", DOC_PIEZAS_COMUNES),
                { modelos: { [mKey]: { [cleanS]: actualizado } }, updatedAt: Date.now() },
                { merge: true }
            );
        } catch (err) {
            console.warn("Error guardando favorita:", err?.message || err);
        }
    }

    renderPanelPiezasComunes(modeloRaw, anioRaw);
    Swal.fire({
        toast: true,
        position: "top-end",
        icon: nuevoEstado ? "success" : "info",
        title: nuevoEstado
            ? `⭐ Fijada en piezas comunes de ${formatearEtiquetaModelo(mKey)}`
            : `Quitada de favoritas de ${formatearEtiquetaModelo(mKey)}`,
        showConfirmButton: false,
        timer: 1800
    });
    return nuevoEstado;
}

function obtenerPiezasSugeridas(modeloRaw, anioRaw) {
    const mKey = normalizarModeloCarpeta(modeloRaw);
    if (!mKey || mKey === "GENERAL") return { exactas: [], otrosAnios: [], modeloLabel: "" };

    const bucket = piezasComunesPorModelo[mKey] || {};
    const anio = String(anioRaw || "").replace(/[^0-9]/g, "").slice(0, 4);
    const todas = Object.values(bucket).filter(p => p && p.serie && (p.favorito || (Number(p.count) || 0) >= 1));

    const ordenar = (a, b) => {
        if (Boolean(b.favorito) !== Boolean(a.favorito)) return b.favorito ? 1 : -1;
        if ((Number(b.count) || 0) !== (Number(a.count) || 0)) return (Number(b.count) || 0) - (Number(a.count) || 0);
        return (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0);
    };

    if (!anio) {
        return {
            exactas: todas.sort(ordenar).slice(0, 14),
            otrosAnios: [],
            modeloLabel: formatearEtiquetaModelo(mKey)
        };
    }

    const exactas = [];
    const otrosAnios = [];

    todas.forEach(p => {
        const anios = Array.isArray(p.anios) ? p.anios.map(String) : [];
        if (anios.length === 0 || anios.includes(anio)) {
            exactas.push(p);
        } else {
            otrosAnios.push(p);
        }
    });

    exactas.sort(ordenar);
    otrosAnios.sort(ordenar);

    return {
        exactas: exactas.slice(0, 12),
        otrosAnios: otrosAnios.slice(0, 10),
        modeloLabel: formatearEtiquetaModelo(mKey)
    };
}

function renderChipPiezaComun(item, esOtroAnio, modeloRaw, anioRaw) {
    const cleanS = cleanPartNumber(item.serie);
    const inv = window.inventarioMap?.get(cleanS) || null;
    const dispInfo = typeof window.obtenerDisponibleReal === "function"
        ? window.obtenerDisponibleReal(cleanS)
        : { disponibleReal: inv ? Number(inv.disponible || 0) : 0, consumidoHoy: 0 };
    const precio = inv ? Number(inv.precio || 0) : 0;
    const descCorta = String(item.descripcion || inv?.descripcion || "REFACCIÓN").slice(0, 34);
    const aniosTxt = Array.isArray(item.anios) && item.anios.length > 0 ? item.anios.slice(-3).join(", ") : "";

    const stockTag = inv
        ? (dispInfo.disponibleReal > 0
            ? `<span class="pc-stock ok">${dispInfo.disponibleReal} pz</span>`
            : `<span class="pc-stock zero">0 pz</span>`)
        : `<span class="pc-stock cloud">Cat.</span>`;

    const badgeOrigen = item.favorito
        ? `<span class="pc-badge fav" title="Fijada manualmente">⭐</span>`
        : `<span class="pc-badge freq" title="Cotizada ${item.count} veces">🔥${item.count}</span>`;

    const alertaAnio = esOtroAnio
        ? `<span class="pc-warn-year" title="Registrada en año(s): ${escapeHTML(aniosTxt)}. Verifica versión antes de cotizar.">⚠️ ${escapeHTML(aniosTxt || "Otro año")}</span>`
        : (item.notaVersion ? `<span class="pc-nota-ver">${escapeHTML(item.notaVersion)}</span>` : "");

    return `
        <div class="pc-chip ${item.favorito ? "pc-chip-fav" : ""} ${esOtroAnio ? "pc-chip-other" : ""}" data-pc-serie="${escapeHTML(item.serie)}">
            <button type="button" class="pc-chip-main" data-pc-add="${escapeHTML(item.serie)}" title="Clic para agregar ${escapeHTML(item.serie)} a la cotización">
                <div class="pc-chip-top">
                    ${badgeOrigen}
                    <strong>${escapeHTML(item.serie)}</strong>
                    ${stockTag}
                </div>
                <div class="pc-chip-desc">${escapeHTML(descCorta)}</div>
                <div class="pc-chip-meta">
                    ${precio > 0 ? `<span class="pc-price">$${precio.toFixed(2)}</span>` : `<span class="pc-price muted">Ver precio</span>`}
                    ${alertaAnio}
                </div>
            </button>
            <button type="button" class="pc-chip-star ${item.favorito ? "activa" : ""}"
                data-pc-fav="${escapeHTML(item.serie)}"
                data-pc-desc="${escapeHTML(item.descripcion || "")}"
                title="${item.favorito ? "Quitar de favoritas" : "Fijar como pieza común"}">
                ${item.favorito ? "★" : "☆"}
            </button>
        </div>
    `;
}

export function renderPanelPiezasComunes(modeloRaw, anioRaw) {
    const panel = document.getElementById("panel-piezas-comunes");
    if (!panel) return;

    const modelo = String(modeloRaw || "").trim();
    const anio = String(anioRaw || "").replace(/[^0-9]/g, "").slice(0, 4);
    const mKey = normalizarModeloCarpeta(modelo);

    if (!window.sistemaDesbloqueado || !modelo || mKey === "GENERAL") {
        panel.style.display = "none";
        panel.innerHTML = "";
        return;
    }

    const { exactas, otrosAnios, modeloLabel } = obtenerPiezasSugeridas(modelo, anio);

    panel.style.display = "block";
    const chipsExactas = exactas.map(it => renderChipPiezaComun(it, false, modelo, anio)).join("");
    const chipsOtros = mostrarOtrosAnios
        ? otrosAnios.map(it => renderChipPiezaComun(it, true, modelo, anio)).join("")
        : "";

    panel.innerHTML = `
        <div class="pc-header">
            <div class="pc-title-wrap">
                <span class="pc-title">⚡ Piezas Frecuentes · <b>${escapeHTML(modeloLabel)}${anio ? ` ${escapeHTML(anio)}` : ""}</b></span>
                <span class="pc-sub">1 clic para agregar · ⭐ fija favoritas para este modelo/año</span>
            </div>
            <div class="pc-actions">
                ${otrosAnios.length > 0 ? `
                    <button type="button" class="pc-toggle-otros ${mostrarOtrosAnios ? "activo" : ""}" id="btn-pc-toggle-otros">
                        ${mostrarOtrosAnios ? "Ocultar otros años" : `Ver otros años (${otrosAnios.length})`}
                    </button>
                ` : ""}
                <button type="button" class="pc-btn-fijar-manual" id="btn-pc-fijar-manual" title="Guardar una pieza frecuente manualmente para ${escapeHTML(modeloLabel)}">
                    + Fijar frecuente
                </button>
            </div>
        </div>
        ${exactas.length > 0 || chipsOtros
            ? `<div class="pc-grid">${chipsExactas}${chipsOtros}</div>`
            : `<div class="pc-empty">Aún no hay piezas frecuentes guardadas para <b>${escapeHTML(modeloLabel)}${anio ? ` ${escapeHTML(anio)}` : ""}</b>. Al guardar cotizaciones aprenderá en automático, o presiona <b>⭐</b> en cualquier fila / <b>+ Fijar frecuente</b>.</div>`
        }
    `;
}

// Delegación de eventos del panel de Piezas Comunes
document.addEventListener("click", async (e) => {
    const btnAdd = e.target.closest("[data-pc-add]");
    if (btnAdd) {
        const serie = btnAdd.dataset.pcAdd;
        if (serie && typeof window.insertarPiezaRapida === "function") {
            window.insertarPiezaRapida(serie, 1);
        }
        return;
    }

    const btnFav = e.target.closest("[data-pc-fav]");
    if (btnFav) {
        const serie = btnFav.dataset.pcFav;
        const desc = btnFav.dataset.pcDesc || "";
        const modelo = document.getElementById("modelo")?.value || "";
        const anio = document.getElementById("anio-vehiculo")?.value || "";
        await alternarFavoritoPiezaComun({ modeloRaw: modelo, anioRaw: anio, serie, descripcion: desc });
        return;
    }

    if (e.target.closest("#btn-pc-toggle-otros")) {
        mostrarOtrosAnios = !mostrarOtrosAnios;
        renderPanelPiezasComunes(
            document.getElementById("modelo")?.value || "",
            document.getElementById("anio-vehiculo")?.value || ""
        );
        return;
    }

    if (e.target.closest("#btn-pc-fijar-manual")) {
        const modelo = (document.getElementById("modelo")?.value || "").trim();
        const anio = (document.getElementById("anio-vehiculo")?.value || "").trim();
        if (!modelo) return;

        const { value: form } = await Swal.fire({
            title: `⭐ Fijar Pieza Frecuente (${escapeHTML(formatearEtiquetaModelo(normalizarModeloCarpeta(modelo)))})`,
            html: `
                <div style="text-align:left; display:flex; flex-direction:column; gap:8px;">
                    <label style="font-size:12px; font-weight:700;">Número de Parte</label>
                    <input id="sw-pc-serie" class="swal2-input" style="margin:0; text-transform:uppercase;" placeholder="Ej. 58101-BV000">
                    <label style="font-size:12px; font-weight:700;">Descripción corta</label>
                    <input id="sw-pc-desc" class="swal2-input" style="margin:0; text-transform:uppercase;" placeholder="Ej. BALATAS DELANTERAS CRETA">
                    <label style="font-size:12px; font-weight:700;">Versión / Año aplicable (opcional)</label>
                    <input id="sw-pc-nota" class="swal2-input" style="margin:0; text-transform:uppercase;" placeholder="Ej. GLS / LIMITED ${escapeHTML(anio || "")}">
                </div>
            `,
            showCancelButton: true,
            confirmButtonText: "⭐ Guardar",
            cancelButtonText: "Cancelar",
            didOpen: () => {
                const inpSerie = document.getElementById("sw-pc-serie");
                const inpDesc = document.getElementById("sw-pc-desc");
                inpSerie?.addEventListener("input", () => {
                    const inv = window.inventarioMap?.get(cleanPartNumber(inpSerie.value));
                    if (inv && inv.descripcion && !inpDesc.value.trim()) {
                        inpDesc.value = inv.descripcion;
                    }
                });
                inpSerie?.focus();
            },
            preConfirm: () => {
                const serie = (document.getElementById("sw-pc-serie")?.value || "").trim().toUpperCase();
                const desc = (document.getElementById("sw-pc-desc")?.value || "").trim().toUpperCase();
                const nota = (document.getElementById("sw-pc-nota")?.value || "").trim().toUpperCase();
                if (!serie) {
                    Swal.showValidationMessage("Ingresa el número de parte.");
                    return false;
                }
                return { serie, desc: desc || "REFACCIÓN FRECUENTE", nota };
            }
        });

        if (form) {
            // Si ya existía como favorita, la dejamos en favorita actualizando su nota
            const mKey = normalizarModeloCarpeta(modelo);
            const cleanS = cleanPartNumber(form.serie);
            if (piezasComunesPorModelo[mKey]?.[cleanS]) {
                piezasComunesPorModelo[mKey][cleanS].favorito = false;
            }
            await alternarFavoritoPiezaComun({
                modeloRaw: modelo,
                anioRaw: anio,
                serie: form.serie,
                descripcion: form.desc,
                notaVersion: form.nota
            });
        }
    }
});

window.renderPanelPiezasComunes = renderPanelPiezasComunes;
window.alternarFavoritoPiezaComun = alternarFavoritoPiezaComun;
window.decodificarAnioVin = decodificarAnioVin;
window.inferirVehiculoDesdeVin = inferirVehiculoDesdeVin;
