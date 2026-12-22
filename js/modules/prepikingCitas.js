import { dbCorporativo } from "../config/firebase.js";
import { ref, onValue, update, push, set } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";
import { escapeHTML } from "../utils/formatters.js";
import { evaluarAlertasLepa } from "./lepa.js";

// =========================================================================
// MÓDULO: PREPIKING CITAS (REFACCIONES)
// Conecta en tiempo real con `citas_diarias` y `mensajes_lepa` en dbCorporativo
// (`tablero-pruebas-default-rtdb.firebaseio.com`).
// Permite a Refacciones confirmar disponibilidad o rechazar una cita con
// alerta automática por LEPA hacia Control de Citas (`citas:control`) y
// Administrador KPI (`admin:main`).
// =========================================================================

let monitorIniciado = false;
let vistaMontada = false;
let citasCache = {};
let modoDia = "manana"; // "manana" | "hoy"
let filtroEstado = "todos"; // "todos" | "pendiente" | "confirmada" | "rechazada"
let filtroTexto = "";
let rootEl = null;
let cascaronMontado = false;
const foliosEnProceso = new Set();

function fechaAEntero(fechaStr) {
    const p = String(fechaStr || "").split("/");
    if (p.length !== 3) return 0;
    return parseInt(`${p[2].trim()}${p[1].trim().padStart(2, "0")}${p[0].trim().padStart(2, "0")}`, 10) || 0;
}

function fechaCorta(fechaStr) {
    const p = String(fechaStr || "").split("/");
    return p.length >= 2 ? `${p[0].padStart(2, "0")}/${p[1].padStart(2, "0")}` : String(fechaStr || "");
}

const MAPA_ANIO_VIN = {
    A: 2010, B: 2011, C: 2012, D: 2013, E: 2014, F: 2015, G: 2016, H: 2017,
    J: 2018, K: 2019, L: 2020, M: 2021, N: 2022, P: 2023, R: 2024, S: 2025,
    T: 2026, V: 2027, W: 2028, X: 2029, Y: 2030,
    1: 2001, 2: 2002, 3: 2003, 4: 2004, 5: 2005, 6: 2006, 7: 2007, 8: 2008, 9: 2009
};

function obtenerAnioVehiculo(cita) {
    const directo = String(cita?.Anio || cita?.anio || cita?.Modelo || cita?.modelo_anio || "").trim();
    const mDir = directo.match(/\b(20\d{2}|19\d{2})\b/);
    if (mDir) return mDir[1];

    const mVeh = String(cita?.Vehiculo || "").match(/\b(20\d{2})\b/);
    if (mVeh) return mVeh[1];

    const vin = String(cita?.VIN || "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();
    if (vin.length >= 10) {
        const anio = MAPA_ANIO_VIN[vin.charAt(9)];
        if (anio) return String(anio);
    }
    return "";
}

function formatearFechaDMY(d) {
    return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;
}

function horaAhora() {
    return new Date().toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit", hour12: false });
}

function fechaHoraAhoraStr() {
    return new Date().toLocaleString("es-MX", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function obtenerInfoDias() {
    const hoy = new Date();
    const hoyStr = formatearFechaDMY(hoy);
    const hoyInt = fechaAEntero(hoyStr);

    // Próximo día laboral (Lunes a Sábado; si mañana es domingo, salta a lunes)
    const prox = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() + 1);
    if (prox.getDay() === 0) prox.setDate(prox.getDate() + 1);
    const proxStr = formatearFechaDMY(prox);
    const proxInt = fechaAEntero(proxStr);
    const nombresDia = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
    const etiquetaProx = prox.getDay() === 1 && hoy.getDay() === 6
        ? `Lunes ${fechaCorta(proxStr)}`
        : `Mañana (${nombresDia[prox.getDay()]} ${fechaCorta(proxStr)})`;

    return { hoyStr, hoyInt, proxStr, proxInt, etiquetaProx };
}

function obtenerEstatusRef(cita) {
    const est = cita?.refacciones_prepiking?.estatus;
    if (est === "confirmada" || est === "rechazada") return est;
    return "pendiente";
}

function obtenerListasCitas() {
    const { hoyStr, hoyInt } = obtenerInfoDias();
    const todas = Object.values(citasCache || {}).filter(c => c && c.Fecha && !c.oculto && c.asistio !== "No");

    const futuras = todas
        .filter(c => fechaAEntero(c.Fecha) > hoyInt)
        .sort((a, b) => fechaAEntero(a.Fecha) - fechaAEntero(b.Fecha) || String(a.Hora || "").localeCompare(String(b.Hora || "")));

    // Para hoy: citas de hoy o última fecha <= hoy si hoy no hay
    const pasadasOHoy = todas
        .map(c => fechaAEntero(c.Fecha))
        .filter(v => v > 0 && v <= hoyInt)
        .sort((a, b) => b - a);
    const fechaOpInt = pasadasOHoy.includes(hoyInt) ? hoyInt : (pasadasOHoy[0] || hoyInt);

    const deHoy = todas
        .filter(c => fechaAEntero(c.Fecha) === fechaOpInt)
        .sort((a, b) => String(a.Hora || "").localeCompare(String(b.Hora || "")));

    return { futuras, deHoy, hoyStr };
}

function actualizarBadgeYLepa() {
    const { futuras } = obtenerListasCitas();
    const pendientes = futuras.filter(c => obtenerEstatusRef(c) === "pendiente").length;
    const confirmadas = futuras.filter(c => obtenerEstatusRef(c) === "confirmada").length;
    const rechazadas = futuras.filter(c => obtenerEstatusRef(c) === "rechazada").length;

    window.resumenPrepikingRefacciones = {
        total: futuras.length,
        pendientes,
        confirmadas,
        rechazadas
    };

    const badge = document.getElementById("badge-nav-prepiking");
    if (badge) {
        badge.textContent = String(pendientes);
        badge.classList.toggle("ord-oculto", pendientes === 0);
    }

    try {
        evaluarAlertasLepa(false);
    } catch (_) { /* lepa aún no lista */ }
}

async function enviarAlertaLepa({ para, paraNombre, cita, texto, tipoAlerta }) {
    const newRef = push(ref(dbCorporativo, "mensajes_lepa"));
    await set(newRef, {
        id: newRef.key,
        de: "refacciones:area",
        deNombre: "Refacciones (Prepiking)",
        para,
        paraNombre,
        tipoAlerta,
        folio: String(cita.Folio || ""),
        fechaCita: String(cita.Fecha || ""),
        horaCita: String(cita.Hora || ""),
        asesor: String(cita.Asesor || ""),
        vehiculo: String(cita.Vehiculo || ""),
        placas: String(cita.Placas || ""),
        vin: String(cita.VIN || ""),
        cliente: String(cita.Cliente || ""),
        servicio: String(cita.Servicio || ""),
        texto,
        esRespuestaDe: "",
        estado: "pendiente",
        ts: Date.now(),
        hora: horaAhora(),
        atendidoTs: null,
        respuestaTexto: ""
    });
}

async function confirmarCitaRefacciones(folio) {
    if (!folio || foliosEnProceso.has(folio)) return;
    const cita = citasCache[folio];
    if (!cita) return;
    const eraRechazada = obtenerEstatusRef(cita) === "rechazada";

    foliosEnProceso.add(folio);
    try {
        // Verificar nuevamente que la cita siga existiendo para no crear nodos huérfanos si Citas la eliminó
        if (!citasCache[folio]) return;

        await update(ref(dbCorporativo, `citas_diarias/${folio}`), {
            refacciones_prepiking: {
                estatus: "confirmada",
                faltante: "",
                ts: Date.now(),
                fechaStr: fechaHoraAhoraStr()
            }
        });

        // Si antes había sido rechazada y ya consiguieron la pieza, avisar a Citas y Main por LEPA
        if (eraRechazada) {
            const msgOk = `✅ REFACCIÓN CONSEGUIDA · Folio ${cita.Folio} (${cita.Cliente || "Cliente"} · ${cita.Vehiculo || ""}) para ${cita.Fecha} ${cita.Hora || ""}. Ya cuenta con todas las refacciones disponibles.`;
            await Promise.all([
                enviarAlertaLepa({
                    para: "citas:control",
                    paraNombre: "Control de Citas · CRM",
                    cita,
                    texto: msgOk,
                    tipoAlerta: "confirmacion_prepiking"
                }),
                enviarAlertaLepa({
                    para: "admin:main",
                    paraNombre: "Administrador KPI (Main)",
                    cita,
                    texto: msgOk,
                    tipoAlerta: "confirmacion_prepiking"
                })
            ]);
        }

        if (window.Swal) {
            window.Swal.fire({
                toast: true,
                position: "top-end",
                icon: "success",
                title: eraRechazada ? "Cita confirmada y aviso enviado por LEPA" : `Folio ${folio} confirmado ✓`,
                showConfirmButton: false,
                timer: 2200
            });
        }
    } catch (err) {
        console.error("Error confirmando cita Prepiking:", err);
        if (window.Swal) window.Swal.fire("Error", "No se pudo guardar la confirmación: " + err.message, "error");
    } finally {
        foliosEnProceso.delete(folio);
    }
}

async function rechazarCitaRefacciones(folio) {
    if (!folio || foliosEnProceso.has(folio)) return;
    const cita = citasCache[folio];
    if (!cita) return;

    const faltantePrevio = cita?.refacciones_prepiking?.faltante || "";
    let textoFaltante = "";

    if (window.Swal) {
        const anioCita = obtenerAnioVehiculo(cita);
        const res = await window.Swal.fire({
            title: `Rechazar cita · Folio ${escapeHTML(folio)}`,
            html: `
                <div style="text-align:left; font-size:0.84rem; color:#5c5950; margin-bottom:10px; padding:10px 12px; border-radius:10px; background:#f5f3ec; border:1px solid #dfd9c8;">
                    <strong>${escapeHTML(cita.Cliente || "Cliente")}</strong> · ${escapeHTML(cita.Vehiculo || "")}${anioCita ? ` <strong>(${escapeHTML(anioCita)})</strong>` : ""}<br>
                    Cita: <strong>${escapeHTML(cita.Fecha)} ${escapeHTML(cita.Hora || "")}</strong> · VIN: <code>${escapeHTML(cita.VIN || "S/V")}</code><br>
                    Servicio: ${escapeHTML(cita.Servicio || "—")}
                </div>
                <label for="swal-prep-faltante" style="display:block; text-align:left; font-size:0.78rem; font-weight:700; margin-bottom:6px; color:#181818;">
                    ¿Qué refacción(es) faltan? (Se enviará alerta automática por LEPA a Citas y Administrador)
                </label>
            `,
            input: "textarea",
            inputValue: faltantePrevio,
            inputPlaceholder: "Ej. Falta filtro de aceite / balatas delanteras, llega en 3 días...",
            inputAttributes: { id: "swal-prep-faltante", rows: 3 },
            showCancelButton: true,
            confirmButtonText: "✕ Rechazar y enviar alerta LEPA",
            cancelButtonText: "Cancelar",
            confirmButtonColor: "#b83227",
            preConfirm: (val) => {
                const limpio = String(val || "").trim();
                if (!limpio) {
                    window.Swal.showValidationMessage("Escribe brevemente qué refacción falta.");
                    return false;
                }
                return limpio;
            }
        });
        if (!res.isConfirmed || !res.value) return;
        textoFaltante = res.value;
    } else {
        const val = prompt(`¿Qué refacción falta para el Folio ${folio} (${cita.Cliente || ""})?`, faltantePrevio);
        if (!val || !val.trim()) return;
        textoFaltante = val.trim();
    }

    // Re-validar que la cita no haya sido cancelada/eliminada mientras el modal estuvo abierto
    if (!citasCache[folio]) {
        if (window.Swal) window.Swal.fire("Cita cancelada", "Esta cita ya fue eliminada de la lista por Control de Citas.", "info");
        return;
    }

    foliosEnProceso.add(folio);
    try {
        await update(ref(dbCorporativo, `citas_diarias/${folio}`), {
            refacciones_prepiking: {
                estatus: "rechazada",
                faltante: textoFaltante,
                ts: Date.now(),
                fechaStr: fechaHoraAhoraStr()
            }
        });

        const mensajeLepa = `REPROGRAMAR CITA (${cita.Fecha} ${cita.Hora || ""}) · Falta refacción: ${textoFaltante}`;
        await Promise.all([
            enviarAlertaLepa({
                para: "citas:control",
                paraNombre: "Control de Citas · CRM",
                cita,
                texto: mensajeLepa,
                tipoAlerta: "rechazo_prepiking"
            }),
            enviarAlertaLepa({
                para: "admin:main",
                paraNombre: "Administrador KPI (Main)",
                cita,
                texto: mensajeLepa,
                tipoAlerta: "rechazo_prepiking"
            })
        ]);

        if (window.Swal) {
            window.Swal.fire({
                toast: true,
                position: "top-end",
                icon: "warning",
                title: "Cita rechazada · Alerta enviada por LEPA a Citas y Admin",
                showConfirmButton: false,
                timer: 3000
            });
        }
    } catch (err) {
        console.error("Error rechazando cita Prepiking:", err);
        if (window.Swal) window.Swal.fire("Error", "No se pudo registrar el rechazo: " + err.message, "error");
    } finally {
        foliosEnProceso.delete(folio);
    }
}

function inyectarEstilosPrepiking() {
    if (document.getElementById("prep-ref-styles")) return;
    const st = document.createElement("style");
    st.id = "prep-ref-styles";
    st.textContent = `
        .prep-toolbar { display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:14px; }
        .prep-dia-tabs { display:flex; gap:6px; flex-wrap:wrap; }
        .prep-kpis { display:grid; grid-template-columns:repeat(auto-fit, minmax(150px, 1fr)); gap:10px; margin-bottom:14px; }
        .prep-kpi-btn { text-align:left; background:var(--fondo-pagina, #f5f3ec); border:1.5px solid var(--borde-suave, #dfd9c8); border-radius:12px; padding:10px 14px; cursor:pointer; transition:border-color 0.15s ease, transform 0.12s ease; }
        .prep-kpi-btn:hover { border-color:#181818; }
        .prep-kpi-btn.activo { background:#ffffff; border-color:#181818; box-shadow:0 4px 12px rgba(24,24,24,0.07); }
        .prep-kpi-lbl { font-size:0.7rem; font-weight:700; text-transform:uppercase; letter-spacing:0.05em; color:var(--texto-secundario, #5c5950); }
        .prep-kpi-val { font-size:1.35rem; font-weight:800; color:var(--texto-principal, #181818); margin-top:2px; }
        .prep-table-wrap { overflow-x:auto; border:1px solid var(--borde-suave, #dfd9c8); border-radius:12px; background:#ffffff; }
        .prep-table { width:100%; border-collapse:collapse; font-size:0.81rem; }
        .prep-table th { background:var(--fondo-suave, #ece8dc); color:var(--texto-principal, #181818); font-size:0.7rem; text-transform:uppercase; letter-spacing:0.04em; padding:10px 9px; text-align:left; white-space:nowrap; }
        .prep-table td { padding:9px; border-top:1px solid var(--fondo-suave, #ece8dc); vertical-align:middle; }
        .prep-table tr.prep-row-conf { background:#f3faf5; }
        .prep-table tr.prep-row-rech { background:#fff3f2; }
        .prep-badge { display:inline-flex; align-items:center; gap:4px; padding:3px 9px; border-radius:999px; font-size:0.72rem; font-weight:700; white-space:nowrap; }
        .prep-badge-pend { background:#ece8dc; color:#5c5950; }
        .prep-badge-conf { background:#e4f2e8; color:#256d47; }
        .prep-badge-rech { background:#fbeae8; color:#b83227; }
        .prep-faltante-txt { font-size:0.73rem; color:#b83227; font-weight:600; margin-top:3px; max-width:220px; line-height:1.3; }
        .prep-vin-btn { background:var(--fondo-pagina, #f5f3ec); border:1px solid var(--borde-suave, #dfd9c8); border-radius:6px; padding:2px 7px; font-family:monospace; font-size:0.75rem; font-weight:700; cursor:pointer; color:#181818; }
        .prep-vin-btn:hover { background:#181818; color:#ffffff; border-color:#181818; }
        .prep-anio-pill { display:inline-block; margin-left:5px; padding:1px 7px; border-radius:999px; background:#181818; color:#ffffff; font-size:0.7rem; font-weight:800; vertical-align:middle; letter-spacing:0.02em; }
        .prep-acciones { display:flex; gap:6px; flex-wrap:nowrap; }
        .prep-btn-ok { background:#256d47; color:#ffffff; border:none; border-radius:999px; padding:6px 11px; font-size:0.74rem; font-weight:700; cursor:pointer; white-space:nowrap; }
        .prep-btn-ok:hover { opacity:0.9; }
        .prep-btn-ok.ya-ok { background:#e4f2e8; color:#256d47; border:1px solid #b7dfc4; }
        .prep-btn-no { background:#ffffff; color:#b83227; border:1.5px solid #b83227; border-radius:999px; padding:5px 11px; font-size:0.74rem; font-weight:700; cursor:pointer; white-space:nowrap; }
        .prep-btn-no:hover { background:#b83227; color:#ffffff; }
        .prep-btn-no.ya-no { background:#b83227; color:#ffffff; }
    `;
    document.head.appendChild(st);
}

function asegurarCascaronPrepiking() {
    if (!rootEl || (cascaronMontado && document.getElementById("prep-ref-tbody"))) return;
    cascaronMontado = true;
    rootEl.innerHTML = `
        <div class="prep-toolbar">
            <div class="prep-dia-tabs">
                <button type="button" id="prep-btn-dia-manana" class="btn-oscuro" data-prep-dia="manana">Próximo día (0)</button>
                <button type="button" id="prep-btn-dia-hoy" class="btn-pildora" data-prep-dia="hoy">Hoy (0)</button>
            </div>
            <input type="text" id="prep-ref-buscar" class="admin-input" placeholder="Buscar folio, cliente, VIN, servicio..." style="width:260px; max-width:100%;">
        </div>

        <div class="prep-kpis">
            <button type="button" class="prep-kpi-btn activo" data-prep-est="todos">
                <div class="prep-kpi-lbl">Total Citas</div>
                <div class="prep-kpi-val" id="prep-kpi-total">0</div>
            </button>
            <button type="button" class="prep-kpi-btn" data-prep-est="pendiente">
                <div class="prep-kpi-lbl">Pendientes por Revisar</div>
                <div class="prep-kpi-val" id="prep-kpi-pend">0</div>
            </button>
            <button type="button" class="prep-kpi-btn" data-prep-est="confirmada">
                <div class="prep-kpi-lbl">Confirmadas (Listas)</div>
                <div class="prep-kpi-val" id="prep-kpi-conf" style="color:#256d47;">0</div>
            </button>
            <button type="button" class="prep-kpi-btn" data-prep-est="rechazada">
                <div class="prep-kpi-lbl">Rechazadas (Sin Stock)</div>
                <div class="prep-kpi-val" id="prep-kpi-rech">0</div>
            </button>
        </div>

        <div class="prep-table-wrap">
            <table class="prep-table">
                <thead>
                    <tr>
                        <th>Fecha / Hora</th>
                        <th>Folio</th>
                        <th>Asesor</th>
                        <th>Cliente</th>
                        <th>Vehículo / Año / Placas</th>
                        <th>VIN (Clic copiar)</th>
                        <th>Servicio</th>
                        <th>Estatus Refacciones</th>
                        <th>Validación</th>
                    </tr>
                </thead>
                <tbody id="prep-ref-tbody"></tbody>
            </table>
        </div>
    `;

    document.getElementById("prep-ref-buscar")?.addEventListener("input", (e) => {
        filtroTexto = e.target.value || "";
        renderVistaPrepiking();
    });
}

function renderVistaPrepiking() {
    if (!vistaMontada || !rootEl) return;
    inyectarEstilosPrepiking();
    asegurarCascaronPrepiking();

    const { hoyStr, etiquetaProx } = obtenerInfoDias();
    const { futuras, deHoy } = obtenerListasCitas();
    const base = modoDia === "manana" ? futuras : deHoy;

    const total = base.length;
    const pend = base.filter(c => obtenerEstatusRef(c) === "pendiente").length;
    const conf = base.filter(c => obtenerEstatusRef(c) === "confirmada").length;
    const rech = base.filter(c => obtenerEstatusRef(c) === "rechazada").length;

    const btnMan = document.getElementById("prep-btn-dia-manana");
    const btnHoy = document.getElementById("prep-btn-dia-hoy");
    if (btnMan) {
        btnMan.className = modoDia === "manana" ? "btn-oscuro" : "btn-pildora";
        btnMan.textContent = `${etiquetaProx} (${futuras.length})`;
    }
    if (btnHoy) {
        btnHoy.className = modoDia === "hoy" ? "btn-oscuro" : "btn-pildora";
        btnHoy.textContent = `Hoy ${fechaCorta(hoyStr)} (${deHoy.length})`;
    }

    const setEl = (id, val, color = null) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.textContent = String(val);
        if (color) el.style.color = color;
    };
    setEl("prep-kpi-total", total);
    setEl("prep-kpi-pend", pend, pend > 0 ? "#b7791f" : "#256d47");
    setEl("prep-kpi-conf", conf, "#256d47");
    setEl("prep-kpi-rech", rech, rech > 0 ? "#b83227" : "#5c5950");

    rootEl.querySelectorAll("[data-prep-est]").forEach(btn => {
        btn.classList.toggle("activo", btn.dataset.prepEst === filtroEstado);
    });

    const q = filtroTexto.trim().toLowerCase();
    const filtradas = base.filter(c => {
        if (filtroEstado !== "todos" && obtenerEstatusRef(c) !== filtroEstado) return false;
        if (!q) return true;
        const anio = obtenerAnioVehiculo(c);
        const blob = `${c.Folio || ""} ${c.Cliente || ""} ${c.Vehiculo || ""} ${anio} ${c.VIN || ""} ${c.Placas || ""} ${c.Servicio || ""} ${c.Asesor || ""}`.toLowerCase();
        return blob.includes(q);
    });

    const tbody = document.getElementById("prep-ref-tbody");
    if (!tbody) return;

    tbody.innerHTML = filtradas.length === 0
        ? `<tr><td colspan="9" style="text-align:center; padding:24px; color:var(--texto-secundario);">${base.length === 0
            ? (modoDia === "manana" ? `Aún no se carga el Prepiking de ${escapeHTML(etiquetaProx)}.` : `Sin citas activas para hoy (${escapeHTML(hoyStr)}).`)
            : "No hay citas que coincidan con el filtro."}</td></tr>`
        : filtradas.map(c => {
            const est = obtenerEstatusRef(c);
            const rp = c.refacciones_prepiking || {};
            const rowCls = est === "confirmada" ? "prep-row-conf" : (est === "rechazada" ? "prep-row-rech" : "");
            const badge = est === "confirmada"
                ? `<span class="prep-badge prep-badge-conf">✓ Confirmada</span>${rp.fechaStr ? `<div style="font-size:0.68rem; color:#5c5950; margin-top:2px;">${escapeHTML(rp.fechaStr)}</div>` : ""}`
                : (est === "rechazada"
                    ? `<span class="prep-badge prep-badge-rech">✕ Rechazada</span><div class="prep-faltante-txt">${escapeHTML(rp.faltante || "Sin especificar")}</div>`
                    : `<span class="prep-badge prep-badge-pend">⏳ Pendiente</span>`);

            const aseCorto = String(c.Asesor || "Sin Asesor").includes("-")
                ? String(c.Asesor).split("-")[1].trim()
                : String(c.Asesor || "Sin Asesor");

            const vinSeguro = escapeHTML(c.VIN || "S/V");
            const anioVeh = obtenerAnioVehiculo(c);
            const anioBadge = anioVeh ? `<span class="prep-anio-pill" title="Año / Modelo del vehículo">${escapeHTML(anioVeh)}</span>` : "";
            return `
                <tr class="${rowCls}">
                    <td style="white-space:nowrap;"><strong>${escapeHTML(fechaCorta(c.Fecha))}</strong><div style="font-size:0.76rem; color:var(--texto-secundario);">${escapeHTML(c.Hora || "—")}</div></td>
                    <td><strong>${escapeHTML(c.Folio)}</strong></td>
                    <td>${escapeHTML(aseCorto)}</td>
                    <td><strong>${escapeHTML(c.Cliente || "Sin nombre")}</strong></td>
                    <td><strong>${escapeHTML(c.Vehiculo || "—")}</strong>${anioBadge}<div style="font-size:0.72rem; color:var(--texto-secundario);">${escapeHTML(c.Placas || "S/P")}</div></td>
                    <td><button type="button" class="prep-vin-btn" data-copy-vin="${vinSeguro}" title="Clic para copiar VIN">${vinSeguro}</button></td>
                    <td style="max-width:240px;">${escapeHTML(c.Servicio || "—")}</td>
                    <td>${badge}</td>
                    <td>
                        <div class="prep-acciones">
                            <button type="button" class="prep-btn-ok ${est === "confirmada" ? "ya-ok" : ""}" data-prep-ok="${escapeHTML(c.Folio)}" title="Confirmar que todas las refacciones están disponibles">
                                ${est === "confirmada" ? "✓ Lista" : "✓ Confirmar"}
                            </button>
                            <button type="button" class="prep-btn-no ${est === "rechazada" ? "ya-no" : ""}" data-prep-no="${escapeHTML(c.Folio)}" title="Rechazar por falta de refacción y avisar por LEPA a Citas">
                                ${est === "rechazada" ? "✕ Editar rechazo" : "✕ Rechazar"}
                            </button>
                        </div>
                    </td>
                </tr>
            `;
        }).join("");
}

function enlazarEventosRoot() {
    if (!rootEl || rootEl.dataset.prepEventos === "1") return;
    rootEl.dataset.prepEventos = "1";

    rootEl.addEventListener("click", (e) => {
        const btnDia = e.target.closest("[data-prep-dia]");
        if (btnDia) {
            modoDia = btnDia.dataset.prepDia === "hoy" ? "hoy" : "manana";
            filtroEstado = "todos";
            renderVistaPrepiking();
            return;
        }
        const btnEst = e.target.closest("[data-prep-est]");
        if (btnEst) {
            filtroEstado = btnEst.dataset.prepEst || "todos";
            renderVistaPrepiking();
            return;
        }
        const btnOk = e.target.closest("[data-prep-ok]");
        if (btnOk) {
            confirmarCitaRefacciones(btnOk.dataset.prepOk);
            return;
        }
        const btnNo = e.target.closest("[data-prep-no]");
        if (btnNo) {
            rechazarCitaRefacciones(btnNo.dataset.prepNo);
            return;
        }
        const btnVin = e.target.closest("[data-copy-vin]");
        if (btnVin) {
            const vin = btnVin.dataset.copyVin || "";
            if (vin && vin !== "S/V" && navigator.clipboard) {
                navigator.clipboard.writeText(vin).then(() => {
                    if (window.Swal) {
                        window.Swal.fire({
                            toast: true,
                            position: "top-end",
                            icon: "info",
                            title: `VIN copiado: ${vin}`,
                            showConfirmButton: false,
                            timer: 1500
                        });
                    }
                }).catch(() => {});
            }
        }
    });
}

export function inicializarMonitorPrepikingCitas() {
    if (monitorIniciado) return;
    monitorIniciado = true;

    onValue(ref(dbCorporativo, "citas_diarias"), (snap) => {
        citasCache = snap.val() || {};
        actualizarBadgeYLepa();
        if (vistaMontada) renderVistaPrepiking();
    }, (err) => {
        console.error("Error leyendo citas_diarias en Refacciones:", err);
    });
}

export function montarVistaPrepikingCitas() {
    rootEl = document.getElementById("prepiking-citas-root");
    if (!rootEl) return;
    vistaMontada = true;
    enlazarEventosRoot();
    inicializarMonitorPrepikingCitas();
    renderVistaPrepiking();
}
