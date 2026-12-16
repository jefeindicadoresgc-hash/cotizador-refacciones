window.enviarWhatsApp = function () {
    const telInput = document.getElementById("telefono-cliente");
    const telefono = (telInput ? telInput.value : "").replace(/\D/g, "");

    if (telefono.length !== 10) {
        Swal.fire("Atención", "Ingresa un número de WhatsApp válido de 10 dígitos.", "warning");
        return;
    }

    const folio = document.getElementById("folio-txt")?.innerText || "";
    const subtotal = document.getElementById("lbl-subtotal")?.innerText || "$0.00";
    const total = document.getElementById("lbl-total")?.innerText || "$0.00";
    let modelo = (document.getElementById("modelo")?.value || "").trim();

    if (!modelo) modelo = "tu vehículo";

    let listaPiezas = "";
    document.querySelectorAll("#tabla-refacciones tbody tr").forEach(fila => {
        const canti = fila.querySelector(".canti")?.value || "1";
        const num = (fila.querySelector(".num-parte")?.value || "").trim();
        const desc = (fila.querySelector(".descripcion")?.value || "").trim();

        if (num || desc) {
            listaPiezas += `\n🔸 ${canti}x ${num} - ${desc}`;
        }
    });

    if (!listaPiezas) {
        Swal.fire("Atención", "Agrega al menos una refacción para enviar por WhatsApp.", "warning");
        return;
    }

    const mensaje = `Hola, somos *Hyundai Coatzacoalcos*.\n\nTe compartimos el resumen de tu cotización *(Folio: ${folio})* para ${modelo}.\n\n*PIEZAS COTIZADAS:*${listaPiezas}\n\n🔹 *Subtotal:* ${subtotal}\n🔹 *Total:* ${total}\n\nQuedamos a tu disposición para cualquier duda. _(Te enviaremos el archivo PDF por este medio)_`;

    const url = `https://wa.me/52${telefono}?text=${encodeURIComponent(mensaje)}`;
    window.open(url, "_blank", "noopener,noreferrer");
};
