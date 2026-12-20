import { escapeHTML, cleanPartNumber } from "../utils/formatters.js";
import { PLANTILLAS_WA_REFACCIONES } from "./lepaContenido.js";

// =========================================================================
// ASISTENTE LEPA — ADAPTADA A REFACCIONES HYUNDAI COATZACOALCOS
// 0 lecturas adicionales a Firebase: consume el estado local en tiempo real
// de Órdenes (En Pedido, BO, Garantías Pendiente de Cargar), Inventario,
// Catálogo Nube sin Stock, Sobrantes y Obsoletos.
// =========================================================================

const FMT_MXN_DEC = new Intl.NumberFormat("es-MX", {
    style: "currency",
    currency: "MXN",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
});

const CACHE_CLIMA_KEY = "lepa_ref_cache_clima_v1";
const LEIDOS_HOY_KEY = "lepa_ref_leidos_hoy_v1";
const AVATAR_ESTILO_KEY = "lepa_ref_paleta_v1";
const PASEOS_ACTIVOS_KEY = "lepa_ref_paseos_v1";
const SILENCIO_KEY = "lepa_ref_silencio_hasta";
const RACHA_TRIVIA_KEY = "lepa_ref_racha_trivia";

const PALETAS_LEPA = {
    rosita: {
        id: "rosita", nombre: "Rosita",
        piel: "#ffd2e0", sombra: "#f5acc4", panza: "#fff4f8",
        branquia: "#ff5c8d", branquiaTip: "#db396c", mejilla: "#ff7aa8", aleta: "#ffb8cf"
    },
    dorado: {
        id: "dorado", nombre: "Dorado",
        piel: "#ffe79e", sombra: "#f2c863", panza: "#fff9e6",
        branquia: "#ff9b19", branquiaTip: "#d97200", mejilla: "#ff8fa3", aleta: "#ffd56b"
    },
    lavanda: {
        id: "lavanda", nombre: "Lavanda",
        piel: "#e5d4ff", sombra: "#c6a8f5", panza: "#f8f3ff",
        branquia: "#9966ff", branquiaTip: "#713de0", mejilla: "#ff8fab", aleta: "#d4b8ff"
    },
    menta: {
        id: "menta", nombre: "Menta",
        piel: "#c5f3e6", sombra: "#94dec9", panza: "#effcf8",
        branquia: "#24b596", branquiaTip: "#168a71", mejilla: "#ff8fa3", aleta: "#aae9d6"
    }
};
const ESTILOS_AVATAR = Object.values(PALETAS_LEPA);

let lepaIniciada = false;
let modoExpresionActual = "";
let estiloAvatarActual = localStorage.getItem(AVATAR_ESTILO_KEY) || "rosita";
if (!PALETAS_LEPA[estiloAvatarActual]) estiloAvatarActual = "rosita";

let resumenOrdenes = {
    enPedido: 0,
    backOrder: 0,
    pendienteCargar: 0,
    topEnPedido: [],
    topBackOrder: [],
    topPendienteCargar: [],
    fechaExcel: ""
};

let climaCoatza = {
    temp: null,
    viento: 0,
    code: 0,
    texto: "Coatzacoalcos, Ver.",
    esCalor: false,
    esNorte: false,
    esLluvia: false
};

let alertaActualId = null;
let accionAlertaActual = null;
let hayAlertasActivas = false;
let contenidoPromesa = null;
let triviaCola = [];
let triviaActual = null;
let triviaInicializada = false;
let chatInicializado = false;
let timerCasual = null;

const vidaLepa = {
    x: 22,
    y: 126,
    dir: 1,
    estado: "escondido",
    rafId: null,
    timerVida: null,
    timerOcultar: null,
    hoverPausa: false,
    paseosActivos: localStorage.getItem(PASEOS_ACTIVOS_KEY) === "1"
};

const ui = {};

// =========================================================================
// UTILIDADES
// =========================================================================
function normalizar(str) {
    return String(str || "")
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[¿?¡!.,;:()"]/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}

function obtenerFechaLocalISO(fecha = new Date()) {
    const y = fecha.getFullYear();
    const m = String(fecha.getMonth() + 1).padStart(2, "0");
    const d = String(fecha.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
}

function obtenerLeidosHoy() {
    const hoy = obtenerFechaLocalISO();
    try {
        const raw = JSON.parse(localStorage.getItem(LEIDOS_HOY_KEY) || "null");
        if (raw && raw.fecha === hoy && Array.isArray(raw.ids)) return raw.ids;
    } catch (_) { /* noop */ }
    return [];
}

function marcarLeidoHoy(id) {
    if (!id) return;
    const hoy = obtenerFechaLocalISO();
    const ids = obtenerLeidosHoy();
    if (!ids.includes(id)) {
        ids.push(id);
        try { localStorage.setItem(LEIDOS_HOY_KEY, JSON.stringify({ fecha: hoy, ids })); } catch (_) { /* cuota */ }
    }
}

function estaEnSilencio() {
    const hasta = parseInt(localStorage.getItem(SILENCIO_KEY) || "0", 10);
    return Date.now() < hasta;
}

function obtenerRangoTrivia(racha) {
    if (racha >= 10) return "Maestro Hyundai";
    if (racha >= 6) return "Especialista Refacciones";
    if (racha >= 3) return "Técnico";
    return "Aprendiz";
}

async function copiarAlPortapapeles(texto) {
    if (navigator.clipboard && window.isSecureContext) {
        try {
            await navigator.clipboard.writeText(texto);
            return true;
        } catch (_) { /* fallback */ }
    }
    try {
        const ta = document.createElement("textarea");
        ta.value = texto;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand("copy");
        document.body.removeChild(ta);
        return ok;
    } catch (_) {
        return false;
    }
}

function obtenerContenido() {
    if (!contenidoPromesa) {
        contenidoPromesa = import("./lepaContenido.js").catch((err) => {
            console.error("Error cargando lepaContenido.js:", err);
            contenidoPromesa = null;
            return null;
        });
    }
    return contenidoPromesa;
}

// =========================================================================
// CARICATURA SVG ARTICULADA DE LEPA
// =========================================================================
function generarSvgLepa(modo = "normal", tam = 94, paletaId = estiloAvatarActual, cuerpoCompleto = true) {
    const p = PALETAS_LEPA[paletaId] || PALETAS_LEPA.rosita;
    const ink = "#3a2630";

    let ojos = `
        <g class="lepa-ojos-parpadeo">
            <circle cx="45" cy="49" r="6.6" fill="#261921"/>
            <circle cx="42.8" cy="46.4" r="2.5" fill="#ffffff"/>
            <circle cx="47.3" cy="51.4" r="1.2" fill="#ffffff"/>
            <circle cx="75" cy="49" r="6.6" fill="#261921"/>
            <circle cx="72.8" cy="46.4" r="2.5" fill="#ffffff"/>
            <circle cx="77.3" cy="51.4" r="1.2" fill="#ffffff"/>
        </g>
    `;
    let boca = `<path d="M53.5 56.5 Q56.8 60.5 60 57.5 Q63.2 60.5 66.5 56.5" stroke="${ink}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`;
    let extra = "";
    let bufanda = "";

    if (modo === "saludar" || modo === "exito") {
        ojos = `
            <path d="M39 50 Q45 43.5 51 50" stroke="#261921" stroke-width="3" stroke-linecap="round" fill="none"/>
            <path d="M69 50 Q75 43.5 81 50" stroke="#261921" stroke-width="3" stroke-linecap="round" fill="none"/>
        `;
        boca = `
            <path d="M52 55.5 Q60 65.5 68 55.5 Z" fill="#e85d75" stroke="${ink}" stroke-width="2" stroke-linejoin="round"/>
            <ellipse cx="60" cy="60.5" rx="4.2" ry="2.2" fill="#ff9eb0"/>
        `;
        if (modo === "exito") {
            extra = `
                <path d="M98 11 L100 16 L105 18 L100 20 L98 25 L96 20 L91 18 L96 16 Z" fill="#ffb703" stroke="${ink}" stroke-width="1.2"/>
                <circle cx="21" cy="18" r="3" fill="#256d47"/>
            `;
        }
    } else if (modo === "alerta") {
        ojos = `
            <circle cx="45" cy="50" r="6.8" fill="#261921"/>
            <circle cx="43.2" cy="47.5" r="2.4" fill="#ffffff"/>
            <circle cx="75" cy="50" r="6.8" fill="#261921"/>
            <circle cx="73.2" cy="47.5" r="2.4" fill="#ffffff"/>
            <path d="M37 40.5 L51 43.5" stroke="${ink}" stroke-width="2.6" stroke-linecap="round"/>
            <path d="M83 40.5 L69 43.5" stroke="${ink}" stroke-width="2.6" stroke-linecap="round"/>
        `;
        boca = `<ellipse cx="60" cy="59.5" rx="4.5" ry="5.2" fill="#e85d75" stroke="${ink}" stroke-width="2.2"/>`;
        extra = `
            <g class="lepa-exclamacion">
                <circle cx="98" cy="18" r="10.5" fill="#b83227" stroke="#ffffff" stroke-width="2"/>
                <text x="98" y="22.8" text-anchor="middle" font-size="14" font-weight="900" fill="#ffffff">!</text>
            </g>
        `;
    } else if (modo === "calor") {
        ojos = `
            <rect x="35" y="42.5" width="21" height="13.5" rx="4.5" fill="#1e1b22" stroke="${ink}" stroke-width="2"/>
            <rect x="64" y="42.5" width="21" height="13.5" rx="4.5" fill="#1e1b22" stroke="${ink}" stroke-width="2"/>
            <path d="M56 48 Q60 46 64 48" stroke="${ink}" stroke-width="2.4" fill="none"/>
            <line x1="39" y1="46.5" x2="46" y2="46.5" stroke="#ffffff" stroke-width="2" stroke-linecap="round" opacity="0.65"/>
            <line x1="68" y1="46.5" x2="75" y2="46.5" stroke="#ffffff" stroke-width="2" stroke-linecap="round" opacity="0.65"/>
        `;
        boca = `<path d="M53 59 Q60 64 67 58" stroke="${ink}" stroke-width="2.4" stroke-linecap="round" fill="none"/>`;
    } else if (modo === "hablando") {
        boca = `<ellipse cx="60" cy="59" rx="5.2" ry="4" fill="#e85d75" stroke="${ink}" stroke-width="2.1"/>`;
    } else if (modo === "norte") {
        bufanda = `
            <path d="M36 73 Q60 82 84 73 L82 82 Q60 90 38 82 Z" fill="#1d4ed8" stroke="${ink}" stroke-width="2"/>
            <path d="M74 79 L87 92 L78 96 L69 83 Z" fill="#3b82f6" stroke="${ink}" stroke-width="2" stroke-linejoin="round"/>
        `;
        extra = `
            <path d="M10 18 Q20 12 30 18" stroke="#1d4ed8" stroke-width="2.4" fill="none" stroke-linecap="round"/>
            <path d="M8 25 Q17 21 25 25" stroke="#3b82f6" stroke-width="2" fill="none" stroke-linecap="round"/>
        `;
    }

    const vista = cuerpoCompleto ? "0 0 120 128" : "6 12 108 76";
    const alto = cuerpoCompleto ? Math.round((tam * 128) / 120) : Math.round((tam * 76) / 108);

    const bloqueCuerpo = cuerpoCompleto ? `
        <ellipse class="lepa-sombra-piso" cx="60" cy="121" rx="25" ry="5" fill="#261921" opacity="0.14"/>
        <g class="lepa-cola">
            <path d="M76 96 C97 96, 113 84, 113 69 C113 61, 104 62, 99 71 C95 79, 87 86, 76 87 Z" fill="${p.aleta}" stroke="${ink}" stroke-width="2.4" stroke-linejoin="round"/>
            <path d="M77 92 C92 91, 102 83, 106 72" stroke="${p.branquia}" stroke-width="2.6" stroke-linecap="round" fill="none" opacity="0.65"/>
        </g>
        <g class="lepa-pata-izq">
            <ellipse cx="47" cy="112" rx="10.5" ry="8" fill="${p.sombra}" stroke="${ink}" stroke-width="2.5"/>
            <ellipse cx="45" cy="110" rx="4" ry="2.2" fill="${p.piel}"/>
        </g>
        <g class="lepa-pata-der">
            <ellipse cx="73" cy="112" rx="10.5" ry="8" fill="${p.piel}" stroke="${ink}" stroke-width="2.5"/>
            <ellipse cx="75" cy="110" rx="4" ry="2.2" fill="${p.panza}"/>
        </g>
        <g class="lepa-torso">
            <path d="M35 72 C32 97, 41 112, 60 112 C79 112, 88 97, 85 72 Z" fill="${p.piel}" stroke="${ink}" stroke-width="2.6" stroke-linejoin="round"/>
            <ellipse cx="60" cy="95" rx="16" ry="13" fill="${p.panza}"/>
            ${bufanda}
        </g>
        <g class="lepa-brazo-izq">
            <path d="M38 78 C24 81, 21 92, 30 95 C36 97, 41 91, 41 84" fill="${p.piel}" stroke="${ink}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
        </g>
        <g class="lepa-brazo-der">
            <path d="M82 78 C96 81, 99 92, 90 95 C84 97, 79 91, 79 84" fill="${p.piel}" stroke="${ink}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
        </g>
    ` : "";

    return `
        <svg class="lepa-svg-caricatura" viewBox="${vista}" width="${tam}" height="${alto}" aria-hidden="true">
            <g class="lepa-cuerpo-wrap">
                ${bloqueCuerpo}
                <g class="lepa-cabeza">
                    <g class="lepa-branquias-izq">
                        <path d="M29 36 C15 24, 10 31, 22 41" fill="${p.branquia}" stroke="${ink}" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/>
                        <path d="M25 46 C8 42, 7 52, 23 53" fill="${p.branquia}" stroke="${ink}" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/>
                        <path d="M28 57 C14 59, 15 68, 29 63" fill="${p.branquiaTip}" stroke="${ink}" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/>
                    </g>
                    <g class="lepa-branquias-der">
                        <path d="M91 36 C105 24, 110 31, 98 41" fill="${p.branquia}" stroke="${ink}" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/>
                        <path d="M95 46 C112 42, 113 52, 97 53" fill="${p.branquia}" stroke="${ink}" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/>
                        <path d="M92 57 C106 59, 105 68, 91 63" fill="${p.branquiaTip}" stroke="${ink}" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/>
                    </g>
                    <ellipse cx="60" cy="49" rx="35.5" ry="29.5" fill="${p.piel}" stroke="${ink}" stroke-width="2.7"/>
                    <path d="M31 60 C39 73, 81 73, 89 60 C80 76, 40 76, 31 60 Z" fill="${p.sombra}" opacity="0.55"/>
                    <ellipse cx="48" cy="29" rx="11" ry="4.6" fill="#ffffff" opacity="0.5" transform="rotate(-10 48 29)"/>
                    <ellipse cx="34" cy="56.5" rx="5.5" ry="3.2" fill="${p.mejilla}" opacity="0.72"/>
                    <ellipse cx="86" cy="56.5" rx="5.5" ry="3.2" fill="${p.mejilla}" opacity="0.72"/>
                    ${ojos}
                    ${boca}
                    ${extra}
                </g>
            </g>
        </svg>
    `;
}

function generarSvgOrejasLlamador(paletaId = estiloAvatarActual) {
    const p = PALETAS_LEPA[paletaId] || PALETAS_LEPA.rosita;
    const ink = "#3a2630";
    return `
        <svg viewBox="0 0 80 44" width="54" height="30" aria-hidden="true">
            <path d="M18 24 C6 14, 4 22, 15 30" fill="${p.branquia}" stroke="${ink}" stroke-width="2.2" stroke-linejoin="round"/>
            <path d="M62 24 C74 14, 76 22, 65 30" fill="${p.branquia}" stroke="${ink}" stroke-width="2.2" stroke-linejoin="round"/>
            <path d="M14 44 C15 16, 65 16, 66 44 Z" fill="${p.piel}" stroke="${ink}" stroke-width="2.5"/>
            <circle cx="30" cy="33" r="3.6" fill="#261921"/><circle cx="28.8" cy="31.7" r="1.3" fill="#ffffff"/>
            <circle cx="50" cy="33" r="3.6" fill="#261921"/><circle cx="48.8" cy="31.7" r="1.3" fill="#ffffff"/>
            <ellipse cx="22" cy="38" rx="3.4" ry="2" fill="${p.mejilla}" opacity="0.75"/>
            <ellipse cx="58" cy="38" rx="3.4" ry="2" fill="${p.mejilla}" opacity="0.75"/>
        </svg>
    `;
}

function resolverModoExpresion(forzarModo = null) {
    if (forzarModo) return forzarModo;
    if (hayAlertasActivas) return "alerta";
    if (climaCoatza.esNorte) return "norte";
    if (climaCoatza.esCalor) return "calor";
    return "normal";
}

function actualizarAvataresLepa(forzarModo = null, forzarRepintado = false) {
    const modo = resolverModoExpresion(forzarModo);
    if (!forzarRepintado && modo === modoExpresionActual) return;
    modoExpresionActual = modo;

    if (ui.personajeSvg) ui.personajeSvg.innerHTML = generarSvgLepa(modo, 94, estiloAvatarActual, true);
    if (ui.headerAvatar) ui.headerAvatar.innerHTML = generarSvgLepa(modo, 48, estiloAvatarActual, false);
    if (ui.llamadorSvg) ui.llamadorSvg.innerHTML = generarSvgOrejasLlamador(estiloAvatarActual);
    if (ui.llamador) ui.llamador.classList.toggle("tiene-alerta", modo === "alerta");
}

function cambiarEstiloAvatar(nuevaPaleta) {
    if (!PALETAS_LEPA[nuevaPaleta]) return;
    estiloAvatarActual = nuevaPaleta;
    try { localStorage.setItem(AVATAR_ESTILO_KEY, nuevaPaleta); } catch (_) { /* cuota */ }
    actualizarAvataresLepa(null, true);
    if (ui.avatarGrid) {
        ui.avatarGrid.querySelectorAll(".lepa-avatar-opcion").forEach(btn => {
            btn.classList.toggle("activo", btn.dataset.estilo === nuevaPaleta);
        });
    }
    if (ui.chatMensajes) {
        ui.chatMensajes.querySelectorAll(".lepa-msg-avatar-ia").forEach(el => {
            el.innerHTML = generarSvgLepa(el.dataset.modo || "hablando", 30, estiloAvatarActual, false);
        });
    }
}

// =========================================================================
// MOTOR DE VIDA EN PANTALLA (ASOMARSE, CAMINAR, ESCONDERSE)
// =========================================================================
function aplicarTransformActor() {
    if (!ui.actor) return;
    ui.actor.style.transform = `translate3d(${Math.round(vidaLepa.x)}px, ${Math.round(vidaLepa.y)}px, 0)`;
    if (ui.personaje) ui.personaje.classList.toggle("mirando-izq", vidaLepa.dir < 0);
    if (ui.globo && !ui.globo.classList.contains("lepa-oculto")) ajustarPosicionGlobo();
}

function ajustarPosicionGlobo() {
    if (!ui.globo) return;
    const vw = window.innerWidth || 1200;
    const centroLepa = vidaLepa.x + 47;
    const anchoGlobo = ui.globo.offsetWidth || 300;
    let offset = -(anchoGlobo / 2) + 47;
    const bordeIzq = vidaLepa.x + offset;
    const bordeDer = bordeIzq + anchoGlobo;
    if (bordeIzq < 14) offset += (14 - bordeIzq);
    if (bordeDer > vw - 14) offset -= (bordeDer - (vw - 14));
    ui.globo.style.left = `${Math.round(offset)}px`;
    const flechaX = Math.max(20, Math.min(anchoGlobo - 24, centroLepa - (vidaLepa.x + offset)));
    ui.globo.style.setProperty("--lepa-cola-x", `${Math.round(flechaX)}px`);
}

function fijarEstadoMascota(estado) {
    vidaLepa.estado = estado;
    if (!ui.personaje) return;
    ui.personaje.classList.remove("caminando", "saludando", "asomado", "saltando", "escondido");
    if (estado !== "idle" && estado !== "panel") ui.personaje.classList.add(estado);
    if (ui.llamador) ui.llamador.classList.toggle("visible", estado === "escondido");
}

function detenerAnimacionVida() {
    if (vidaLepa.rafId) {
        cancelAnimationFrame(vidaLepa.rafId);
        vidaLepa.rafId = null;
    }
    if (vidaLepa.timerOcultar) {
        clearTimeout(vidaLepa.timerOcultar);
        vidaLepa.timerOcultar = null;
    }
}

function esconderLepaSuave() {
    if (ui.panel && !ui.panel.classList.contains("lepa-oculto")) return;
    if (ui.globo && !ui.globo.classList.contains("lepa-oculto")) return;
    detenerAnimacionVida();
    if (ui.actor) ui.actor.classList.add("transicion-suave");
    vidaLepa.y = 126;
    aplicarTransformActor();
    fijarEstadoMascota("escondido");
}

function traerLepaParaHablar(esUrgente = false) {
    detenerAnimacionVida();
    const vw = window.innerWidth || 1200;
    const estabaFuera = vidaLepa.estado === "escondido" || vidaLepa.x < 10 || vidaLepa.x > vw - 120;

    if (estabaFuera) {
        if (ui.actor) ui.actor.classList.remove("transicion-suave");
        vidaLepa.x = 22;
        vidaLepa.y = 122;
        vidaLepa.dir = 1;
        aplicarTransformActor();
        void ui.actor?.offsetWidth;
    }

    if (ui.actor) ui.actor.classList.add("transicion-suave");
    vidaLepa.y = 0;
    vidaLepa.dir = 1;
    aplicarTransformActor();
    fijarEstadoMascota(esUrgente ? "saltando" : "saludando");
    actualizarAvataresLepa(esUrgente ? "alerta" : "saludar", true);
}

function ejecutarPaseoCaminando() {
    if (document.hidden || (ui.panel && !ui.panel.classList.contains("lepa-oculto"))) return;
    if (ui.globo && !ui.globo.classList.contains("lepa-oculto")) return;

    detenerAnimacionVida();
    const vw = window.innerWidth || 1200;
    const desdeIzq = Math.random() < 0.6;
    const inicioX = desdeIzq ? -105 : vw + 12;
    const finX = desdeIzq ? vw + 24 : -115;
    const pausaX = Math.round(vw * (0.25 + Math.random() * 0.45));
    let yaPauso = false;

    if (ui.actor) ui.actor.classList.remove("transicion-suave");
    vidaLepa.x = inicioX;
    vidaLepa.y = 0;
    vidaLepa.dir = desdeIzq ? 1 : -1;
    aplicarTransformActor();
    fijarEstadoMascota("caminando");
    actualizarAvataresLepa("normal", true);

    const velocidadPxSeg = 58;
    let ultimoTs = performance.now();

    const paso = (ahoraTs) => {
        if (document.hidden || (ui.panel && !ui.panel.classList.contains("lepa-oculto"))) {
            detenerAnimacionVida();
            return;
        }
        const dt = Math.min(0.05, (ahoraTs - ultimoTs) / 1000);
        ultimoTs = ahoraTs;

        if (vidaLepa.hoverPausa) {
            vidaLepa.rafId = requestAnimationFrame(paso);
            return;
        }

        vidaLepa.x += vidaLepa.dir * velocidadPxSeg * dt;
        aplicarTransformActor();

        if (!yaPauso && ((desdeIzq && vidaLepa.x >= pausaX) || (!desdeIzq && vidaLepa.x <= pausaX))) {
            yaPauso = true;
            vidaLepa.rafId = null;
            fijarEstadoMascota("saludando");
            actualizarAvataresLepa("saludar", true);
            vidaLepa.timerOcultar = setTimeout(() => {
                if (ui.panel && !ui.panel.classList.contains("lepa-oculto")) return;
                if (ui.globo && !ui.globo.classList.contains("lepa-oculto")) return;
                fijarEstadoMascota("caminando");
                actualizarAvataresLepa("normal", true);
                ultimoTs = performance.now();
                vidaLepa.rafId = requestAnimationFrame(paso);
            }, 2400);
            return;
        }

        const termino = desdeIzq ? vidaLepa.x >= finX : vidaLepa.x <= finX;
        if (termino) {
            detenerAnimacionVida();
            vidaLepa.y = 126;
            aplicarTransformActor();
            fijarEstadoMascota("escondido");
            return;
        }

        vidaLepa.rafId = requestAnimationFrame(paso);
    };

    vidaLepa.rafId = requestAnimationFrame(paso);
}

function programarSiguienteAparicionVida() {
    if (vidaLepa.timerVida) clearTimeout(vidaLepa.timerVida);
    const segs = 40 + Math.random() * 40;
    vidaLepa.timerVida = setTimeout(() => {
        if (vidaLepa.paseosActivos && !document.hidden && ui.panel?.classList.contains("lepa-oculto") && ui.globo?.classList.contains("lepa-oculto")) {
            ejecutarPaseoCaminando();
        }
        programarSiguienteAparicionVida();
    }, segs * 1000);
}

// =========================================================================
// CLIMA COATZACOALCOS (CACHÉ TTL 40 MIN)
// =========================================================================
async function consultarClimaCoatza() {
    try {
        const raw = JSON.parse(localStorage.getItem(CACHE_CLIMA_KEY) || "null");
        if (raw && raw.ts && (Date.now() - raw.ts) < 40 * 60 * 1000 && raw.data) {
            climaCoatza = raw.data;
            actualizarAvataresLepa();
            if (ui.subClima) ui.subClima.textContent = climaCoatza.texto;
            return;
        }
    } catch (_) { /* noop */ }

    try {
        const res = await fetch("https://api.open-meteo.com/v1/forecast?latitude=18.1345&longitude=-94.4590&current_weather=true");
        if (!res.ok) return;
        const data = await res.json();
        if (data?.current_weather) {
            const temp = Math.round(data.current_weather.temperature);
            const viento = Math.round(data.current_weather.windspeed || 0);
            const code = Number(data.current_weather.weathercode || 0);
            const esNorte = viento >= 35;
            const esLluvia = code >= 51;
            const esCalor = temp >= 31;

            let texto = `Coatzacoalcos ${temp}°C · Viento ${viento} km/h.`;
            if (esNorte) texto = `Norte en Coatzacoalcos: ${temp}°C · Viento ${viento} km/h.`;
            else if (esLluvia) texto = `Lluvia en Coatzacoalcos (${temp}°C): alta demanda de plumas limpiaparabrisas y frenos.`;
            else if (esCalor) texto = `Calor en Coatzacoalcos (${temp}°C): buena rotación en filtros de A/C y baterías.`;

            climaCoatza = { temp, viento, code, texto, esCalor, esNorte, esLluvia };
            try { localStorage.setItem(CACHE_CLIMA_KEY, JSON.stringify({ ts: Date.now(), data: climaCoatza })); } catch (_) { /* cuota */ }
            actualizarAvataresLepa();
            if (ui.subClima) ui.subClima.textContent = climaCoatza.texto;
        }
    } catch (_) { /* offline */ }
}

// =========================================================================
// ALERTAS OPERATIVAS DE REFACCIONES Y PULSO
// =========================================================================
function obtenerAlertasOperativasRefacciones() {
    const alertas = [];
    const fechaHoy = obtenerFechaLocalISO();

    const prepPend = window.resumenPrepikingRefacciones?.pendientes || 0;
    if (prepPend > 0) {
        alertas.push({
            id: `prep_citas_pend_${fechaHoy}_${prepPend}`,
            urgente: true,
            titulo: "Prepiking Citas por Confirmar",
            texto: `Hay <strong>${prepPend}</strong> cita(s) del próximo día laboral esperando que confirmes si hay refacciones disponibles.`,
            btnTexto: "Ir a Prepiking",
            accion: () => window.cambiarVista?.("prepiking")
        });
    }

    if (resumenOrdenes.pendienteCargar > 0) {
        const ej = resumenOrdenes.topPendienteCargar[0];
        alertas.push({
            id: `gar_pend_cargar_${fechaHoy}_${resumenOrdenes.pendienteCargar}`,
            urgente: true,
            titulo: "Garantías Pendiente de Cargar",
            texto: `Tienes <strong>${resumenOrdenes.pendienteCargar}</strong> orden(es) de Garantías con pieza recibida pendiente de cargar${ej ? ` (ej. <strong>${escapeHTML(ej.orden)}</strong>)` : ""}.`,
            btnTexto: "Ver Garantías",
            accion: () => window.abrirOrdenesEnTab?.("garantias")
        });
    }

    if (resumenOrdenes.enPedido > 0) {
        const ej = resumenOrdenes.topEnPedido[0];
        alertas.push({
            id: `ord_en_pedido_${fechaHoy}_${resumenOrdenes.enPedido}`,
            urgente: true,
            titulo: "Órdenes En Pedido",
            texto: `Hay <strong>${resumenOrdenes.enPedido}</strong> orden(es) marcadas En Pedido esperando confirmación de llegada${ej ? ` (más antigua: <strong>${escapeHTML(ej.orden)}</strong> · ${ej.dias} días)` : ""}.`,
            btnTexto: "Ver En Pedido",
            accion: () => window.abrirOrdenesEnTab?.("pedido")
        });
    }

    if (!window.inventarioAlDia && !window.modoPrueba) {
        alertas.push({
            id: `inv_sin_subir_${fechaHoy}`,
            urgente: true,
            titulo: "Inventario diario pendiente",
            texto: `Aún no se ha cargado el reporte de inventario de hoy (última carga: <strong>${escapeHTML(window.fechaUltimoInventario || "Nunca")}</strong>).`,
            btnTexto: "Ir a Inventario",
            accion: () => window.cambiarVista?.("inventario")
        });
    }

    if (window.alertaObsoletos7Dias) {
        alertas.push({
            id: `obs_7dias_${fechaHoy}`,
            urgente: false,
            titulo: "Reporte de Obsoletos",
            texto: "Han pasado más de 7 días sin actualizar la lista de refacciones obsoletas (G3/G4).",
            btnTexto: "Ver Obsoletos",
            accion: () => window.cambiarVista?.("sobrantes")
        });
    }

    return alertas;
}

function mostrarBurbuja(htmlTexto, idUnico = null, esUrgente = false, accionOpt = null) {
    if (estaEnSilencio()) return;
    alertaActualId = idUnico;
    accionAlertaActual = accionOpt?.accion || null;
    if (!ui.globo || !ui.burbujaTexto) return;

    traerLepaParaHablar(esUrgente);
    ui.burbujaTexto.innerHTML = htmlTexto;
    ui.globo.classList.toggle("urgente", esUrgente);

    if (ui.btnIrGlobo) {
        if (accionOpt?.btnTexto && typeof accionOpt.accion === "function") {
            ui.btnIrGlobo.textContent = accionOpt.btnTexto;
            ui.btnIrGlobo.classList.remove("lepa-oculto");
        } else {
            ui.btnIrGlobo.classList.add("lepa-oculto");
        }
    }

    ui.globo.classList.remove("lepa-oculto");
    requestAnimationFrame(() => ajustarPosicionGlobo());

    if (!esUrgente && !idUnico) {
        if (vidaLepa.timerOcultar) clearTimeout(vidaLepa.timerOcultar);
        vidaLepa.timerOcultar = setTimeout(() => {
            if (vidaLepa.hoverPausa || (ui.panel && !ui.panel.classList.contains("lepa-oculto"))) return;
            ui.globo.classList.add("lepa-oculto");
            actualizarAvataresLepa();
            esconderLepaSuave();
        }, 11000);
    }
}

export function evaluarAlertasLepa(mostrarBurbujaSiHay = true) {
    if (!lepaIniciada) return;
    const alertas = obtenerAlertasOperativasRefacciones();
    const total = alertas.length;

    hayAlertasActivas = total > 0;
    if (ui.badge) {
        ui.badge.textContent = String(total);
        ui.badge.classList.toggle("lepa-oculto", total === 0);
    }
    if (ui.badgeLlamador) {
        ui.badgeLlamador.textContent = String(total);
        ui.badgeLlamador.classList.toggle("lepa-oculto", total === 0);
    }
    if (ui.estadoIa) {
        ui.estadoIa.textContent = total > 0
            ? `${total} pendiente(s) por revisar · Refacciones`
            : "Todo al corriente · Refacciones";
    }
    actualizarAvataresLepa();

    if (ui.panel && !ui.panel.classList.contains("lepa-oculto")) {
        renderizarPanelPulso();
    }

    if (!mostrarBurbujaSiHay || document.hidden) return;
    if (ui.panel && !ui.panel.classList.contains("lepa-oculto")) return;

    const leidos = obtenerLeidosHoy();
    const pendiente = alertas.find(a => !leidos.includes(a.id));
    if (pendiente) {
        mostrarBurbuja(
            `<strong>${escapeHTML(pendiente.titulo)}:</strong> ${pendiente.texto}`,
            pendiente.id,
            pendiente.urgente,
            { btnTexto: pendiente.btnTexto, accion: pendiente.accion }
        );
        return;
    }

    if (ui.globo && !ui.globo.classList.contains("lepa-oculto") && alertaActualId) {
        ui.globo.classList.add("lepa-oculto");
        esconderLepaSuave();
    }
}

function renderizarPanelPulso() {
    if (ui.subClima) ui.subClima.textContent = climaCoatza.texto;
    if (!ui.alertasBox || !ui.pulsoBox) return;

    const alertas = obtenerAlertasOperativasRefacciones();
    const filasAlertas = [];

    if (resumenOrdenes.pendienteCargar > 0) {
        filasAlertas.push(`
            <div class="lepa-alerta-fila">
                <span>Garantías Pendiente de Cargar: <strong>${resumenOrdenes.pendienteCargar}</strong></span>
                <button type="button" class="lepa-alerta-link" data-lepa-nav="ord-garantias">Abrir</button>
            </div>
        `);
    }
    if (resumenOrdenes.enPedido > 0) {
        filasAlertas.push(`
            <div class="lepa-alerta-fila">
                <span>Órdenes En Pedido: <strong>${resumenOrdenes.enPedido}</strong></span>
                <button type="button" class="lepa-alerta-link" data-lepa-nav="ord-pedido">Abrir</button>
            </div>
        `);
    }
    if (resumenOrdenes.backOrder > 0) {
        filasAlertas.push(`
            <div class="lepa-alerta-fila">
                <span>Back Order (BO): <strong>${resumenOrdenes.backOrder}</strong></span>
                <button type="button" class="lepa-alerta-link" data-lepa-nav="ord-bo">Ver BO</button>
            </div>
        `);
    }
    if (!window.inventarioAlDia && !window.modoPrueba) {
        filasAlertas.push(`
            <div class="lepa-alerta-fila">
                <span>Inventario diario pendiente</span>
                <button type="button" class="lepa-alerta-link" data-lepa-nav="vista-inventario">Cargar</button>
            </div>
        `);
    }
    if (window.alertaObsoletos7Dias) {
        filasAlertas.push(`
            <div class="lepa-alerta-fila">
                <span>Obsoletos sin actualizar (&gt;7 días)</span>
                <button type="button" class="lepa-alerta-link" data-lepa-nav="vista-sobrantes">Revisar</button>
            </div>
        `);
    }

    ui.alertasBox.innerHTML = filasAlertas.length > 0
        ? `<strong class="lepa-label-mini ${alertas.length > 0 ? "lepa-txt-err" : ""}">Atención Operativa</strong><div class="lepa-lista-txt">${filasAlertas.join("")}</div>`
        : `<div class="lepa-txt-ok">✓ Todo al corriente en Refacciones y Órdenes.</div>`;

    const totalInv = Array.isArray(window.piezasInventario) ? window.piezasInventario.length : 0;
    const totalCat = Array.isArray(window.piezasCotizadasSinStock) ? window.piezasCotizadasSinStock.length : 0;
    const totalSob = Array.isArray(window.piezasSobrantes) ? window.piezasSobrantes.length : 0;
    const totalObs = Array.isArray(window.piezasObsoletas) ? window.piezasObsoletas.length : 0;

    ui.pulsoBox.innerHTML = `
        <strong class="lepa-label-mini">Pulso Refacciones</strong>
        <div class="lepa-lista-txt">
            • En Pedido: <strong>${resumenOrdenes.enPedido}</strong> · BO: <strong>${resumenOrdenes.backOrder}</strong> · Garantías por cargar: <strong>${resumenOrdenes.pendienteCargar}</strong><br>
            • Inventario cargado: <strong>${totalInv.toLocaleString("es-MX")}</strong> piezas (${window.inventarioAlDia ? "al día" : "pendiente"})<br>
            • Catálogo nube sin stock: <strong>${totalCat.toLocaleString("es-MX")}</strong> piezas<br>
            • Sobrantes: <strong>${totalSob}</strong> · Obsoletos G3/G4: <strong>${totalObs}</strong>
        </div>
    `;
}

// =========================================================================
// CHAT ASISTENTE INTELIGENTE PARA REFACCIONES
// =========================================================================
function agregarMensajeChat(htmlContenido, esUsuario = false, modoSvg = "hablando", textoCopiar = null) {
    if (!ui.chatMensajes) return;
    const btnCopiar = textoCopiar
        ? `<div><button type="button" class="lepa-msg-copiar" data-copy="${escapeHTML(textoCopiar)}">Copiar texto</button></div>`
        : "";

    const msgHtml = esUsuario
        ? `<div class="lepa-msg lepa-msg-user"><div class="lepa-msg-globo">${htmlContenido}</div><span class="lepa-msg-avatar lepa-msg-avatar-user">RF</span></div>`
        : `<div class="lepa-msg lepa-msg-ia"><span class="lepa-msg-avatar lepa-msg-avatar-ia" data-modo="${modoSvg}">${generarSvgLepa(modoSvg, 30, estiloAvatarActual, false)}</span><div class="lepa-msg-globo">${htmlContenido}${btnCopiar}</div></div>`;

    ui.chatMensajes.insertAdjacentHTML("beforeend", msgHtml);
    ui.chatMensajes.scrollTop = ui.chatMensajes.scrollHeight;
}

function iniciarSaludoChat() {
    if (chatInicializado) return;
    chatInicializado = true;
    agregarMensajeChat(
        `Hola, soy <strong>Lepa</strong>. Puedo revisar tus órdenes pendientes, Back Order, garantías por cargar, buscar una pieza en inventario o catálogo nube, calcular IVA o darte fichas de servicio Hyundai.`,
        false,
        "saludar"
    );
}

function buscarPiezasParaChat(terminoRaw) {
    const termino = String(terminoRaw || "").trim().toUpperCase();
    const clean = cleanPartNumber(termino);
    if (!termino || termino.length < 2) return [];

    const matches = [];
    const seen = new Set();

    const revisar = (lista, origen) => {
        if (!Array.isArray(lista)) return;
        for (let i = 0; i < lista.length; i++) {
            const p = lista[i];
            const cs = p.cleanSerie || cleanPartNumber(p.serie);
            if (cs && seen.has(cs)) continue;
            const key = p.searchKey || `${p.serie || ""} ${p.descripcion || ""}`.toUpperCase();
            if (key.includes(termino) || (clean && cs && cs.includes(clean))) {
                if (cs) seen.add(cs);
                matches.push({ ...p, _origen: origen });
                if (matches.length >= 5) break;
            }
        }
    };

    revisar(window.piezasInventario, "inv");
    if (matches.length < 5) revisar(window.piezasCotizadasSinStock, "nube");
    return matches;
}

async function responderPreguntaChat(textoRaw) {
    const norm = normalizar(textoRaw);
    const contenido = await obtenerContenido();

    // 1. Cálculo rápido de IVA
    const matchNum = textoRaw.match(/(\d[\d,.]*)/);
    if ((norm.includes("iva") || norm.includes("subtotal") || norm.includes("neto")) && matchNum) {
        const num = parseFloat(matchNum[1].replace(/,/g, ""));
        if (Number.isFinite(num) && num > 0) {
            const conIva = num * 1.16;
            const sinIva = num / 1.16;
            return {
                html: `<strong>Cálculo rápido (16% IVA) para ${FMT_MXN_DEC.format(num)}:</strong><br>• +16% IVA: <strong>${FMT_MXN_DEC.format(conIva)}</strong> (IVA ${FMT_MXN_DEC.format(conIva - num)})<br>• Desglosado (si ya incluye IVA): <strong>${FMT_MXN_DEC.format(sinIva)}</strong>`,
                modo: "exito"
            };
        }
    }

    // 2. Búsqueda de piezas en inventario + catálogo nube
    const matchBuscar = textoRaw.match(/^(?:buscar|busca|pieza|parte|precio|stock|ubicacion|ubicación)\s+(.+)$/i);
    if (matchBuscar && matchBuscar[1].trim().length >= 2) {
        const res = buscarPiezasParaChat(matchBuscar[1].trim());
        if (res.length === 0) {
            return { html: `No encontré coincidencias para <strong>${escapeHTML(matchBuscar[1].trim())}</strong> ni en inventario ni en el catálogo nube sin stock.`, modo: "normal" };
        }
        const lineas = res.map(p => {
            const ubi = window.ubicacionesAlmacen?.[p.cleanSerie]?.ubicacionStr;
            const estado = p._origen === "nube"
                ? `Nube (${escapeHTML(p.modeloLabel || "GENERAL")})`
                : (p.disponible > 0 ? `${p.disponible} pz` : "Agotado");
            return `• <strong>${escapeHTML(p.serie)}</strong> — ${escapeHTML(p.descripcion || "Sin desc.")} · <strong>${FMT_MXN_DEC.format(p.precio || 0)}</strong> (${estado}${ubi ? ` · ${escapeHTML(ubi)}` : ""})`;
        }).join("<br>");
        return { html: `<strong>Resultados en memoria (0 lecturas Firebase):</strong><br>${lineas}`, modo: "exito" };
    }

    // 3. Garantías Pendiente de Cargar
    if (norm.includes("garantia") || norm.includes("cargar") || norm.includes("carga")) {
        if (resumenOrdenes.pendienteCargar === 0) {
            return { html: "No tienes órdenes de Garantías en <strong>Pendiente de Cargar</strong> en este momento.", modo: "exito" };
        }
        const top = resumenOrdenes.topPendienteCargar.map(o => `• <strong>${escapeHTML(o.orden)}</strong> — ${escapeHTML(o.cliente)} (${o.dias} d)`).join("<br>");
        return { html: `Tienes <strong>${resumenOrdenes.pendienteCargar}</strong> garantía(s) <strong>Pendiente de Cargar</strong>:<br>${top}`, modo: "alerta" };
    }

    // 4. Back Order (BO)
    if (norm.includes("back order") || norm.includes("backorder") || /\bbo\b/.test(norm)) {
        if (resumenOrdenes.backOrder === 0) {
            return { html: "Actualmente no hay órdenes registradas en <strong>Back Order (BO)</strong>.", modo: "exito" };
        }
        const top = resumenOrdenes.topBackOrder.map(o => `• <strong>${escapeHTML(o.orden)}</strong> — ${escapeHTML(o.cliente)} (${o.dias} d)`).join("<br>");
        return { html: `Hay <strong>${resumenOrdenes.backOrder}</strong> orden(es) en <strong>Back Order (BO)</strong>:<br>${top}`, modo: "hablando" };
    }

    // 5. Resumen general de órdenes / pendientes
    if (norm.includes("pendiente") || norm.includes("resumen") || norm.includes("orden") || norm.includes("pedido")) {
        const lineas = [
            `• En Pedido: <strong>${resumenOrdenes.enPedido}</strong>`,
            `• Garantías Pendiente de Cargar: <strong>${resumenOrdenes.pendienteCargar}</strong>`,
            `• Back Order (BO): <strong>${resumenOrdenes.backOrder}</strong>`
        ];
        if (resumenOrdenes.topEnPedido.length > 0) {
            const top = resumenOrdenes.topEnPedido.slice(0, 3).map(o => `<strong>${escapeHTML(o.orden)}</strong> (${o.dias}d)`).join(", ");
            lineas.push(`Más antiguas En Pedido: ${top}.`);
        }
        return { html: `<strong>Resumen de Control de Órdenes:</strong><br>${lineas.join("<br>")}`, modo: resumenOrdenes.enPedido + resumenOrdenes.pendienteCargar > 0 ? "alerta" : "exito" };
    }

    // 6. Inventario / Catálogo / Obsoletos / Sobrantes
    if (norm.includes("inventario") || norm.includes("catalogo") || norm.includes("obsoleto") || norm.includes("sobrante")) {
        const inv = window.piezasInventario?.length || 0;
        const cat = window.piezasCotizadasSinStock?.length || 0;
        const sob = window.piezasSobrantes?.length || 0;
        const obs = window.piezasObsoletas?.length || 0;
        return {
            html: `<strong>Estado de Almacén:</strong><br>• Inventario diario: <strong>${inv.toLocaleString("es-MX")}</strong> piezas (${window.inventarioAlDia ? "cargado hoy" : "pendiente"})<br>• Catálogo nube sin stock: <strong>${cat.toLocaleString("es-MX")}</strong> piezas<br>• Sobrantes: <strong>${sob}</strong> · Obsoletos G3/G4: <strong>${obs}</strong>${window.alertaObsoletos7Dias ? " (requiere actualización)" : ""}`,
            modo: "hablando"
        };
    }

    // 7. Mantenimientos Hyundai (10k..100k)
    const matchKm = norm.match(/\b(10|20|30|40|50|60|80|100)\s*(?:k|000|mil)?\b/);
    if (matchKm && (norm.includes("servicio") || norm.includes("mantenimiento") || norm.includes("km") || norm.includes("k"))) {
        const guia = contenido?.GUIAS_MANTENIMIENTO_HYUNDAI?.[parseInt(matchKm[1], 10)];
        if (guia) {
            return {
                html: `<strong>${escapeHTML(guia.titulo)}</strong><br>${escapeHTML(guia.incluye)}<br><small>Refacciones clave: ${escapeHTML(guia.refacciones)}</small>`,
                modo: "hablando"
            };
        }
    }

    // 8. Fichas de modelos Hyundai
    if (contenido?.FICHAS_MODELOS_HYUNDAI) {
        const ficha = contenido.FICHAS_MODELOS_HYUNDAI.find(f => f.claves.some(c => norm.includes(c)));
        if (ficha) {
            return { html: `<strong>${escapeHTML(ficha.nombre)}</strong><br>${escapeHTML(ficha.info)}`, modo: "hablando" };
        }
    }

    // 9. Clima Coatzacoalcos
    if (norm.includes("clima") || norm.includes("tiempo") || norm.includes("lluvia") || norm.includes("coatza")) {
        return { html: escapeHTML(climaCoatza.texto), modo: climaCoatza.esNorte ? "norte" : (climaCoatza.esCalor ? "calor" : "normal") };
    }

    // 10. Plantillas WhatsApp
    if (norm.includes("whatsapp") || norm.includes("mensaje") || norm.includes("plantilla")) {
        const p = PLANTILLAS_WA_REFACCIONES[0];
        return {
            html: `Puedes copiar plantillas listas en la pestaña <strong>Útiles</strong>. Ejemplo (${escapeHTML(p.titulo)}):<br><em>"${escapeHTML(p.texto)}"</em>`,
            modo: "saludar",
            textoCopiar: p.texto
        };
    }

    // Fallback: intentar buscar como número de parte si parece código
    if (/[a-z0-9]{5,}/i.test(textoRaw)) {
        const posibles = buscarPiezasParaChat(textoRaw.trim());
        if (posibles.length > 0) {
            const lineas = posibles.map(p => `• <strong>${escapeHTML(p.serie)}</strong> — ${escapeHTML(p.descripcion || "")} (${FMT_MXN_DEC.format(p.precio || 0)})`).join("<br>");
            return { html: `Encontré estas piezas relacionadas:<br>${lineas}`, modo: "exito" };
        }
    }

    return {
        html: `Puedo ayudarte con: <strong>resumen de órdenes</strong>, <strong>garantías por cargar</strong>, <strong>Back Order</strong>, <strong>buscar [No. Parte o descripción]</strong>, <strong>iva [monto]</strong> o <strong>servicio 40k</strong>.`,
        modo: "normal"
    };
}

async function enviarPreguntaChat(textoRaw) {
    const texto = String(textoRaw || "").trim();
    if (!texto) return;
    if (ui.chatInput) ui.chatInput.value = "";
    agregarMensajeChat(escapeHTML(texto), true);
    const resp = await responderPreguntaChat(texto);
    agregarMensajeChat(resp.html, false, resp.modo || "hablando", resp.textoCopiar || null);
}

// =========================================================================
// TRIVIA SIN REPETICIÓN Y MENSAJE CASUAL
// =========================================================================
async function cargarTriviaAleatoria() {
    const contenido = await obtenerContenido();
    const lista = contenido?.TRIVIAS_LEPA;
    if (!Array.isArray(lista) || lista.length === 0) return;

    if (triviaCola.length === 0) {
        triviaCola = lista.map((_, i) => i);
        for (let i = triviaCola.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [triviaCola[i], triviaCola[j]] = [triviaCola[j], triviaCola[i]];
        }
    }

    triviaActual = lista[triviaCola.pop()];
    const racha = parseInt(localStorage.getItem(RACHA_TRIVIA_KEY) || "0", 10);

    ui.triviaCat.textContent = triviaActual.cat;
    ui.racha.textContent = `${obtenerRangoTrivia(racha)} · Racha ${racha}`;
    ui.triviaPregunta.textContent = triviaActual.pregunta;
    ui.triviaFeedback.textContent = "";
    ui.triviaOpciones.innerHTML = triviaActual.opciones
        .map((op, idx) => `<button type="button" class="lepa-op-btn" data-idx="${idx}">${escapeHTML(op)}</button>`)
        .join("");
}

async function mostrarTipCasual(forzar = false) {
    if (!forzar && (document.hidden || estaEnSilencio() || (ui.globo && !ui.globo.classList.contains("lepa-oculto")))) return;
    const contenido = await obtenerContenido();
    const pool = contenido
        ? [...contenido.TIPS_REFACCIONES, ...contenido.DATOS_CURIOSOS_HYUNDAI]
        : ["Verifica siempre los 17 dígitos del VIN antes de solicitar una pieza especial."];
    const elegido = pool[Math.floor(Math.random() * pool.length)];
    mostrarBurbuja(escapeHTML(elegido), null, false);
}

function abrirOCerrarPanel(forzarEstado = null) {
    if (!ui.panel) return;
    const abrir = forzarEstado !== null ? forzarEstado : ui.panel.classList.contains("lepa-oculto");
    ui.panel.classList.toggle("lepa-oculto", !abrir);

    if (abrir) {
        ui.globo?.classList.add("lepa-oculto");
        traerLepaParaHablar(false);
        fijarEstadoMascota("panel");
        renderizarPanelPulso();
        iniciarSaludoChat();
    } else {
        evaluarAlertasLepa(false);
        setTimeout(() => esconderLepaSuave(), 250);
    }
}

// =========================================================================
// CONSTRUCCIÓN DE INTERFAZ Y ARRANQUE
// =========================================================================
function construirInterfazLepa() {
    if (document.getElementById("lepaEscenario")) return;

    const opcionesAvatarHTML = ESTILOS_AVATAR.map(p => `
        <button type="button" class="lepa-avatar-opcion ${p.id === estiloAvatarActual ? "activo" : ""}" data-estilo="${p.id}">
            ${generarSvgLepa("normal", 36, p.id, false)}
            <span>${escapeHTML(p.nombre)}</span>
        </button>
    `).join("");

    document.body.insertAdjacentHTML("beforeend", `
        <div id="lepaEscenario" class="lepa-escenario">
            <div id="lepaActor" class="lepa-actor">
                <div id="lepaBurbuja" class="lepa-globo-comic lepa-oculto">
                    <div id="lepaBurbujaTexto" class="lepa-globo-texto"></div>
                    <div class="lepa-globo-acciones">
                        <button type="button" id="lepaBtnIrGlobo" class="lepa-btn-ir-mini lepa-oculto">Abrir</button>
                        <button type="button" id="lepaBtnAbrirChatGlobo" class="lepa-btn-chat-mini">Chat</button>
                        <button type="button" id="lepaBtnLeido" class="lepa-btn-leido">✓ Enterado</button>
                    </div>
                </div>
                <button type="button" id="lepaPersonaje" class="lepa-personaje escondido" title="Abrir asistente Lepa">
                    <span id="lepaPersonajeSvg">${generarSvgLepa("normal", 94, estiloAvatarActual, true)}</span>
                    <span id="lepaBadge" class="lepa-badge lepa-oculto">0</span>
                </button>
            </div>
        </div>

        <button type="button" id="lepaLlamador" class="lepa-llamador visible" title="Abrir asistente Lepa">
            <span id="lepaLlamadorSvg">${generarSvgOrejasLlamador(estiloAvatarActual)}</span>
            <span id="lepaBadgeLlamador" class="lepa-badge lepa-oculto">0</span>
        </button>

        <div id="lepaPanelInteractivo" class="lepa-panel-interactivo lepa-oculto" role="dialog" aria-label="Asistente Lepa">
            <div class="lepa-panel-head">
                <div class="lepa-head-identidad">
                    <span id="lepaHeaderAvatar" class="lepa-head-avatar">${generarSvgLepa("normal", 48, estiloAvatarActual, false)}</span>
                    <div>
                        <div class="lepa-head-titulo">
                            <strong>Lepa</strong>
                            <span class="lepa-ia-pill">REFACCIONES</span>
                        </div>
                        <div id="lepaEstadoIa" class="lepa-head-estado">Asistente operativa</div>
                    </div>
                </div>
                <button type="button" id="lepaCerrarPanel" class="lepa-btn-cerrar" title="Cerrar">✕</button>
            </div>

            <div class="lepa-tabs" id="lepaTabsBar">
                <button type="button" class="lepa-tab activa" data-ltab="pulso">Pulso</button>
                <button type="button" class="lepa-tab" data-ltab="ia">Chat</button>
                <button type="button" class="lepa-tab" data-ltab="trivia">Trivia</button>
                <button type="button" class="lepa-tab" data-ltab="utiles">Útiles</button>
            </div>

            <!-- Pestaña 1: Pulso y Alertas -->
            <div class="lepa-tab-body" id="ltab-pulso">
                <div id="lepaSubClima" class="lepa-subclima-chip">Coatzacoalcos, Ver.</div>
                <div id="lepaAlertasBox" class="lepa-bloque"></div>
                <div id="lepaPulsoBox" class="lepa-bloque"></div>
                <button type="button" class="btn-pildora lepa-btn-full" id="lepaOtroTip">Ver consejo o dato Hyundai</button>
            </div>

            <!-- Pestaña 2: Chat Asistente -->
            <div class="lepa-tab-body lepa-oculto" id="ltab-ia">
                <div id="lepaChatMensajes" class="lepa-chat-mensajes"></div>
                <div id="lepaChatChips" class="lepa-chat-chips">
                    <button type="button" class="lepa-chip" data-q="Resumen de órdenes">Resumen órdenes</button>
                    <button type="button" class="lepa-chip" data-q="Garantías por cargar">Garantías por cargar</button>
                    <button type="button" class="lepa-chip" data-q="Cuántos Back Order hay">Back Order (BO)</button>
                    <button type="button" class="lepa-chip" data-q="Estado del inventario">Inventario</button>
                    <button type="button" class="lepa-chip" data-q="Servicio 40,000 km">Servicio 40k</button>
                </div>
                <form id="lepaChatForm" class="lepa-chat-form">
                    <input type="text" id="lepaChatInput" class="lepa-chat-input" placeholder="Pregunta o escribe: buscar [pieza]..." autocomplete="off">
                    <button type="submit" class="lepa-chat-send" title="Enviar">➤</button>
                </form>
            </div>

            <!-- Pestaña 3: Trivia -->
            <div class="lepa-tab-body lepa-oculto" id="ltab-trivia">
                <div class="lepa-trivia-top">
                    <span id="lepaTriviaCat" class="lepa-label-mini">Refacciones</span>
                    <span id="lepaRacha" class="lepa-racha-txt">Aprendiz · Racha 0</span>
                </div>
                <div id="lepaTriviaPregunta" class="lepa-trivia-preg"></div>
                <div id="lepaTriviaOpciones" class="lepa-stack-5"></div>
                <div id="lepaTriviaFeedback" class="lepa-trivia-fb"></div>
                <button type="button" class="btn-pildora lepa-btn-full" id="lepaOtraTrivia">Siguiente pregunta</button>
            </div>

            <!-- Pestaña 4: Útiles -->
            <div class="lepa-tab-body lepa-oculto" id="ltab-utiles">
                <div class="lepa-bloque">
                    <strong class="lepa-label-mini">Color de Lepa</strong>
                    <div class="lepa-avatar-grid" id="lepaAvatarGrid">${opcionesAvatarHTML}</div>
                    <div style="display:flex; gap:6px; margin-top:8px;">
                        <button type="button" class="lepa-op-btn" id="lepaBtnPasearAhora" style="flex:1; text-align:center;">Caminar ahora</button>
                        <button type="button" class="lepa-op-btn" id="lepaBtnTogglePaseos" style="flex:1; text-align:center;"></button>
                    </div>
                </div>

                <div class="lepa-bloque">
                    <strong class="lepa-label-mini">Calculadora rápida (+16% IVA)</strong>
                    <div class="lepa-iva-fila">
                        <input type="number" id="lepaIvaInput" class="lepa-iva-input" placeholder="Subtotal $">
                        <strong id="lepaIvaTotal" class="lepa-iva-total">$0.00</strong>
                    </div>
                </div>

                <div class="lepa-bloque">
                    <strong class="lepa-label-mini">Plantillas WhatsApp Refacciones</strong>
                    <div id="lepaWaLista" class="lepa-stack-5">
                        ${PLANTILLAS_WA_REFACCIONES.map((p, i) => `<button type="button" class="lepa-op-btn lepa-wa-btn" data-wa="${i}">${escapeHTML(p.titulo)}</button>`).join("")}
                    </div>
                </div>

                <button type="button" class="btn-pildora lepa-btn-full" id="lepaBtnSilencio">Silenciar burbujas (1 hr)</button>
            </div>
        </div>
    `);

    ui.actor = document.getElementById("lepaActor");
    ui.personaje = document.getElementById("lepaPersonaje");
    ui.personajeSvg = document.getElementById("lepaPersonajeSvg");
    ui.llamador = document.getElementById("lepaLlamador");
    ui.llamadorSvg = document.getElementById("lepaLlamadorSvg");
    ui.badge = document.getElementById("lepaBadge");
    ui.badgeLlamador = document.getElementById("lepaBadgeLlamador");
    ui.globo = document.getElementById("lepaBurbuja");
    ui.burbujaTexto = document.getElementById("lepaBurbujaTexto");
    ui.btnIrGlobo = document.getElementById("lepaBtnIrGlobo");
    ui.btnLeido = document.getElementById("lepaBtnLeido");
    ui.headerAvatar = document.getElementById("lepaHeaderAvatar");
    ui.panel = document.getElementById("lepaPanelInteractivo");
    ui.estadoIa = document.getElementById("lepaEstadoIa");
    ui.subClima = document.getElementById("lepaSubClima");
    ui.alertasBox = document.getElementById("lepaAlertasBox");
    ui.pulsoBox = document.getElementById("lepaPulsoBox");
    ui.chatMensajes = document.getElementById("lepaChatMensajes");
    ui.chatChips = document.getElementById("lepaChatChips");
    ui.chatForm = document.getElementById("lepaChatForm");
    ui.chatInput = document.getElementById("lepaChatInput");
    ui.triviaCat = document.getElementById("lepaTriviaCat");
    ui.racha = document.getElementById("lepaRacha");
    ui.triviaPregunta = document.getElementById("lepaTriviaPregunta");
    ui.triviaOpciones = document.getElementById("lepaTriviaOpciones");
    ui.triviaFeedback = document.getElementById("lepaTriviaFeedback");
    ui.ivaInput = document.getElementById("lepaIvaInput");
    ui.ivaTotal = document.getElementById("lepaIvaTotal");
    ui.waLista = document.getElementById("lepaWaLista");
    ui.avatarGrid = document.getElementById("lepaAvatarGrid");
    ui.btnSilencio = document.getElementById("lepaBtnSilencio");
    ui.btnTogglePaseos = document.getElementById("lepaBtnTogglePaseos");
    ui.tabsBar = document.getElementById("lepaTabsBar");

    vidaLepa.x = 22;
    vidaLepa.y = 126;
    aplicarTransformActor();

    ui.personaje.addEventListener("click", () => abrirOCerrarPanel());
    ui.llamador.addEventListener("click", () => abrirOCerrarPanel(true));
    document.getElementById("lepaCerrarPanel").addEventListener("click", () => abrirOCerrarPanel(false));

    document.getElementById("lepaBtnAbrirChatGlobo").addEventListener("click", () => {
        abrirOCerrarPanel(true);
        ui.tabsBar.querySelector('[data-ltab="ia"]')?.click();
    });

    ui.btnIrGlobo.addEventListener("click", () => {
        const fn = accionAlertaActual;
        marcarLeidoHoy(alertaActualId);
        alertaActualId = null;
        accionAlertaActual = null;
        ui.globo.classList.add("lepa-oculto");
        esconderLepaSuave();
        if (typeof fn === "function") fn();
    });

    ui.btnLeido.addEventListener("click", () => {
        marcarLeidoHoy(alertaActualId);
        alertaActualId = null;
        accionAlertaActual = null;
        ui.globo.classList.add("lepa-oculto");
        evaluarAlertasLepa(false);
        setTimeout(() => esconderLepaSuave(), 600);
    });

    ui.personaje.addEventListener("mouseenter", () => {
        vidaLepa.hoverPausa = true;
        if (vidaLepa.estado === "caminando") {
            ui.personaje.classList.remove("caminando");
            ui.personaje.classList.add("saludando");
            actualizarAvataresLepa("saludar", true);
        }
    });
    ui.personaje.addEventListener("mouseleave", () => {
        vidaLepa.hoverPausa = false;
        if (vidaLepa.estado === "caminando") {
            ui.personaje.classList.remove("saludando");
            ui.personaje.classList.add("caminando");
            actualizarAvataresLepa("normal", true);
        }
    });

    // Navegación desde enlaces del bloque de alertas en Pulso
    ui.alertasBox.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-lepa-nav]");
        if (!btn) return;
        const target = btn.dataset.lepaNav;
        abrirOCerrarPanel(false);
        if (target === "ord-pedido") window.abrirOrdenesEnTab?.("pedido");
        else if (target === "ord-bo") window.abrirOrdenesEnTab?.("bo");
        else if (target === "ord-garantias") window.abrirOrdenesEnTab?.("garantias");
        else if (target === "vista-inventario") window.cambiarVista?.("inventario");
        else if (target === "vista-sobrantes") window.cambiarVista?.("sobrantes");
    });

    // Pestañas del panel
    ui.tabsBar.addEventListener("click", (e) => {
        const tab = e.target.closest(".lepa-tab");
        if (!tab) return;
        const destino = tab.dataset.ltab;
        ui.tabsBar.querySelectorAll(".lepa-tab").forEach(t => t.classList.toggle("activa", t === tab));
        ui.panel.querySelectorAll(".lepa-tab-body").forEach(b => b.classList.toggle("lepa-oculto", b.id !== `ltab-${destino}`));
        if (destino === "trivia" && !triviaInicializada) {
            triviaInicializada = true;
            cargarTriviaAleatoria();
        } else if (destino === "pulso") {
            renderizarPanelPulso();
        } else if (destino === "ia") {
            iniciarSaludoChat();
            setTimeout(() => ui.chatInput?.focus(), 40);
        }
    });

    // Chat
    ui.chatForm.addEventListener("submit", (e) => {
        e.preventDefault();
        enviarPreguntaChat(ui.chatInput.value);
    });
    ui.chatChips.addEventListener("click", (e) => {
        const chip = e.target.closest(".lepa-chip");
        if (chip) enviarPreguntaChat(chip.dataset.q);
    });
    ui.chatMensajes.addEventListener("click", async (e) => {
        const btn = e.target.closest(".lepa-msg-copiar");
        if (!btn) return;
        const ok = await copiarAlPortapapeles(btn.dataset.copy || "");
        const orig = btn.textContent;
        btn.textContent = ok ? "✓ Copiado" : "No se pudo copiar";
        setTimeout(() => { btn.textContent = orig; }, 1600);
    });

    document.getElementById("lepaOtroTip").addEventListener("click", () => {
        abrirOCerrarPanel(false);
        setTimeout(() => mostrarTipCasual(true), 120);
    });
    document.getElementById("lepaOtraTrivia").addEventListener("click", () => cargarTriviaAleatoria());

    ui.triviaOpciones.addEventListener("click", (e) => {
        const btn = e.target.closest(".lepa-op-btn");
        if (!btn || btn.disabled || !triviaActual) return;
        const elegido = parseInt(btn.dataset.idx, 10);
        let rachaActual = parseInt(localStorage.getItem(RACHA_TRIVIA_KEY) || "0", 10);
        if (elegido === triviaActual.correcta) {
            rachaActual++;
            btn.classList.add("ok");
            ui.triviaFeedback.innerHTML = `<strong style="color:var(--color-ok);">Correcto.</strong> ${escapeHTML(triviaActual.dato)}`;
            actualizarAvataresLepa("exito", true);
        } else {
            rachaActual = 0;
            btn.classList.add("err");
            ui.triviaOpciones.querySelector(`[data-idx="${triviaActual.correcta}"]`)?.classList.add("ok");
            ui.triviaFeedback.innerHTML = `<strong style="color:var(--color-error);">Incorrecto.</strong> ${escapeHTML(triviaActual.dato)}`;
        }
        try { localStorage.setItem(RACHA_TRIVIA_KEY, String(rachaActual)); } catch (_) { /* cuota */ }
        ui.racha.textContent = `${obtenerRangoTrivia(rachaActual)} · Racha ${rachaActual}`;
        ui.triviaOpciones.querySelectorAll(".lepa-op-btn").forEach(b => { b.disabled = true; });
    });

    ui.avatarGrid.addEventListener("click", (e) => {
        const btn = e.target.closest(".lepa-avatar-opcion");
        if (btn) cambiarEstiloAvatar(btn.dataset.estilo);
    });

    const actualizarBtnPaseos = () => {
        ui.btnTogglePaseos.textContent = vidaLepa.paseosActivos ? "Paseos: Sí" : "Paseos: No";
    };
    actualizarBtnPaseos();
    ui.btnTogglePaseos.addEventListener("click", () => {
        vidaLepa.paseosActivos = !vidaLepa.paseosActivos;
        try { localStorage.setItem(PASEOS_ACTIVOS_KEY, vidaLepa.paseosActivos ? "1" : "0"); } catch (_) { /* cuota */ }
        actualizarBtnPaseos();
    });

    document.getElementById("lepaBtnPasearAhora").addEventListener("click", () => {
        ui.panel.classList.add("lepa-oculto");
        ui.globo.classList.add("lepa-oculto");
        ejecutarPaseoCaminando();
    });

    ui.ivaInput.addEventListener("input", (e) => {
        const val = parseFloat(e.target.value) || 0;
        ui.ivaTotal.textContent = FMT_MXN_DEC.format(val * 1.16);
    });

    ui.waLista.addEventListener("click", async (e) => {
        const btn = e.target.closest(".lepa-wa-btn");
        if (!btn) return;
        const p = PLANTILLAS_WA_REFACCIONES[parseInt(btn.dataset.wa, 10)];
        if (!p) return;
        const ok = await copiarAlPortapapeles(p.texto);
        const orig = btn.textContent;
        btn.textContent = ok ? "✓ Copiado al portapapeles" : "No se pudo copiar";
        setTimeout(() => { btn.textContent = orig; }, 1600);
    });

    const actualizarBtnSilencio = () => {
        ui.btnSilencio.textContent = estaEnSilencio() ? "Reactivar burbujas de Lepa" : "Silenciar burbujas (1 hr)";
    };
    actualizarBtnSilencio();
    ui.btnSilencio.addEventListener("click", () => {
        if (estaEnSilencio()) {
            localStorage.removeItem(SILENCIO_KEY);
        } else {
            try { localStorage.setItem(SILENCIO_KEY, String(Date.now() + 60 * 60 * 1000)); } catch (_) { /* cuota */ }
            ui.globo.classList.add("lepa-oculto");
            esconderLepaSuave();
        }
        actualizarBtnSilencio();
    });
}

export function iniciarLepaRefacciones() {
    if (lepaIniciada) return;
    lepaIniciada = true;

    construirInterfazLepa();
    consultarClimaCoatza();

    if (typeof window.obtenerResumenOrdenesRefacciones === "function") {
        resumenOrdenes = window.obtenerResumenOrdenesRefacciones();
    }

    setTimeout(() => evaluarAlertasLepa(true), 2200);

    setInterval(() => {
        if (!document.hidden) evaluarAlertasLepa(true);
    }, 120 * 1000);

    if (vidaLepa.paseosActivos) {
        programarSiguienteAparicionVida();
        if (timerCasual) clearTimeout(timerCasual);
        timerCasual = setInterval(() => mostrarTipCasual(false), 18 * 60 * 1000);
    }

    document.addEventListener("visibilitychange", () => {
        if (!document.hidden) evaluarAlertasLepa(true);
    });
}

export function actualizarDatosOrdenesLepa(resumen) {
    if (!resumen || typeof resumen !== "object") return;
    resumenOrdenes = { ...resumenOrdenes, ...resumen };
    evaluarAlertasLepa(true);
}

window.iniciarLepaRefacciones = iniciarLepaRefacciones;
window.actualizarDatosOrdenesLepa = actualizarDatosOrdenesLepa;
window.evaluarAlertasLepa = evaluarAlertasLepa;
