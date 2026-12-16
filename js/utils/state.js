/**
 * Estado global centralizado de la aplicación.
 * Mantiene compatibilidad con referencias en window.* para evitar regresiones.
 */
export const AppState = {
    modoPrueba: false,
    inventarioAlDiaReal: false,
    inventarioAlDia: false,
    fechaUltimoInventario: "Nunca",
    piezasInventario: [],
    piezasCotizadasSinStock: [],
    ubicacionesAlmacen: {},
    piezasSobrantes: [],
    piezasObsoletas: [],
    alertaObsoletos7Dias: false,
    pedidosGenerados: [],
    sistemaDesbloqueado: false,
    cotizacionGuardadaEnNube: false,
    piezaEnEdicion: "",
    cambiosPendientesAnaquel: false
};

// Sincronización con window para compatibilidad con handlers existentes
Object.keys(AppState).forEach((key) => {
    if (!(key in window)) {
        Object.defineProperty(window, key, {
            get: () => AppState[key],
            set: (val) => { AppState[key] = val; },
            configurable: true
        });
    }
});
