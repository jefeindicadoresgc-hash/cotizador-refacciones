export async function recrearCotizacion(data) {
    if (!data) return;

    // 1. Cambiar de forma asíncrona a la vista de Nueva Cotización y esperar a que el DOM exista
    if (window.cambiarVista) {
        await window.cambiarVista("nueva");
    }

    const vinInput = document.getElementById("vin");
    if (!vinInput) return;

    // 2. Llenar el VIN y disparar el evento para desbloquear el sistema
    vinInput.value = data.vin || "";
    vinInput.dispatchEvent(new Event("input", { bubbles: true }));

    // 3. Rellenar encabezado y tabla de refacciones sin race condition ni inyección HTML
    const modeloEl = document.getElementById("modelo");
    const tipoEl = document.getElementById("tipo-cotizacion");
    if (modeloEl) {
        modeloEl.value = data.modelo || "";
        if (window.sincronizarModeloActivoCotizador) {
            window.sincronizarModeloActivoCotizador(modeloEl.value);
        }
    }
    if (tipoEl && data.tipoCotizacion) tipoEl.value = data.tipoCotizacion;

    const tbody = document.querySelector("#tabla-refacciones tbody");
    if (!tbody) return;
    tbody.innerHTML = "";

    if (data.refacciones && Array.isArray(data.refacciones)) {
        data.refacciones.forEach(ref => {
            window.agregarFila();
            const tr = tbody.lastElementChild;
            if (!tr) return;

            const cantiInput = tr.querySelector(".canti");
            const parteInput = tr.querySelector(".num-parte");
            const descInput = tr.querySelector(".descripcion");
            const dispInput = tr.querySelector(".disp-pieza");
            const precioInput = tr.querySelector(".precio");
            const importeLbl = tr.querySelector(".importe-lbl");

            if (cantiInput) cantiInput.value = ref.cantidad || 1;
            if (parteInput) parteInput.value = ref.numeroParte || "";
            if (descInput) descInput.value = ref.descripcion || "";
            if (dispInput) dispInput.value = ref.disponibilidad || ref.disp || "0";
            if (precioInput) precioInput.value = (parseFloat(ref.precioUnitario) || 0).toFixed(2);
            if (importeLbl) importeLbl.innerText = `$${(parseFloat(ref.importe) || 0).toFixed(2)}`;

            // Verifica alertas y ubicación sin sobrescribir el precio histórico cotizado
            if (parteInput && window.verificarPieza) {
                window.verificarPieza(parteInput, true);
            }
        });
    }

    if (window.calcularTotales) window.calcularTotales();

    Swal.fire({
        toast: true,
        position: "top-end",
        showConfirmButton: false,
        timer: 3000,
        icon: "success",
        title: "Cotización recreada.\nSe mantuvieron los precios antiguos."
    });
}
