// Base de conocimiento de Lepa adaptada a Refacciones Hyundai Coatzacoalcos

export const PLANTILLAS_WA_REFACCIONES = [
    {
        id: "cotizacion",
        titulo: "Envío de cotización",
        texto: "Hola, buen día. Le saludamos del departamento de Refacciones de Hyundai Coatzacoalcos. Le compartimos la cotización solicitada con precios vigentes por 5 días hábiles. Quedamos atentos a sus comentarios."
    },
    {
        id: "stock_listo",
        titulo: "Pieza disponible en almacén",
        texto: "Hola, buen día. Le confirmamos de Refacciones Hyundai Coatzacoalcos que la pieza solicitada se encuentra disponible en almacén para entrega inmediata en mostrador."
    },
    {
        id: "anticipo",
        titulo: "Solicitud de anticipo (100%)",
        texto: "Hola, buen día. Para levantar su pedido especial de refacciones a planta se requiere un anticipo del 100% del valor de la pieza. Una vez confirmado el pago procesamos el pedido de inmediato."
    },
    {
        id: "pieza_llego",
        titulo: "Pieza llegó a almacén",
        texto: "Hola, buen día. Le informamos de Refacciones Hyundai Coatzacoalcos que su refacción ya llegó a nuestro almacén. Puede pasar a recogerla en mostrador o coordinar su instalación con Servicio."
    },
    {
        id: "backorder",
        titulo: "Seguimiento Back Order (BO)",
        texto: "Hola, buen día. Le actualizamos sobre su refacción en Back Order: seguimos dando seguimiento directo con planta Hyundai y en cuanto tengamos fecha confirmada de arribo le avisamos de inmediato."
    },
    {
        id: "seguimiento",
        titulo: "Seguimiento a cotización",
        texto: "Hola, buen día. Le escribimos de Refacciones Hyundai Coatzacoalcos para dar seguimiento a la cotización enviada recientemente. ¿Desea que apartemos las piezas o tiene alguna duda?"
    }
];

export const TIPS_REFACCIONES = [
    "Verifica siempre el VIN completo (17 dígitos) antes de cotizar piezas de colisión o eléctricas para evitar devoluciones.",
    "Recuerda que las piezas sin existencia cotizadas se guardan automáticamente por modelo en la nube para agilizar futuras cotizaciones.",
    "Al confirmar llegada en órdenes de Garantías (G), revisa la pestaña Pendiente de Cargar para cerrar el proceso interno sin retrasar a Citas.",
    "Actualiza el reporte de Obsoletos (G3/G4) cada semana para detectar oportunidades de salida antes de que pierdan rotación.",
    "En el cotizador puedes usar F2 para buscar por número de parte o descripción y Tab en la descripción para abrir el buscador completo.",
    "Antes de levantar un pedido especial a planta, confirma si existe pieza en Sobrantes o en el layout del almacén.",
    "El calor y la humedad de Coatzacoalcos aceleran el desgaste de baterías, filtros de cabina y plumas limpiaparabrisas: buena oportunidad de stock preventivo.",
    "Las piezas eléctricas no tienen garantía una vez instaladas; recuérdalo al cliente en mostrador cuando cotices sensores o módulos."
];

export const DATOS_CURIOSOS_HYUNDAI = [
    "Hyundai significa 'modernidad' en coreano.",
    "La 'H' inclinada de Hyundai simboliza a dos personas dándose la mano: la marca y el cliente.",
    "Hyundai Motor Company nació en 1967 en Corea del Sur y su planta de Ulsan es la fábrica automotriz más grande del mundo.",
    "Tucson y Santa Fe toman su nombre de ciudades de Estados Unidos; Creta proviene de la isla griega.",
    "'HB20' significa 'Hyundai Brasil 20', desarrollado inicialmente para Latinoamérica.",
    "La división deportiva 'N' de Hyundai toma su nombre de Namyang y el circuito de Nürburgring.",
    "La transmisión IVT de Hyundai utiliza cadena metálica en lugar de banda tradicional para mayor durabilidad.",
    "En México Hyundai ofrece 5 años o 100,000 km de garantía defensa a defensa.",
    "IONIQ 5 e IONIQ 6 ganaron consecutivamente el premio al Auto Mundial del Año."
];

export const GUIAS_MANTENIMIENTO_HYUNDAI = {
    10: {
        titulo: "Servicio 10,000 km",
        incluye: "Aceite de motor y filtro de aceite, arandela de tapón, inspección de niveles y rotación de llantas.",
        refacciones: "Filtro de aceite, aceite 5W30, arandela cárter, kit preventivo."
    },
    20: {
        titulo: "Servicio 20,000 km",
        incluye: "Aceite y filtro, filtro de aire de motor, filtro de cabina (A/C) y revisión de frenos.",
        refacciones: "Filtro aceite, filtro aire motor, filtro cabina A/C, aceite 5W30."
    },
    30: {
        titulo: "Servicio 30,000 km",
        incluye: "Aceite y filtro, inspección de suspensión/frenos, batería, bandas y plumas limpiaparabrisas.",
        refacciones: "Filtro aceite, aceite 5W30, plumas limpiaparabrisas, revisión de balatas."
    },
    40: {
        titulo: "Servicio 40,000 km (Mayor)",
        incluye: "Aceite y filtro, filtros de aire y cabina, líquido de frenos (cada 2 años / 40k), revisión de bujías y frenos.",
        refacciones: "Filtro aceite, filtro aire, filtro cabina, líquido de frenos DOT 4, balatas si <3 mm."
    },
    50: {
        titulo: "Servicio 50,000 km",
        incluye: "Aceite y filtro, inspección integral de frenos, suspensión, amortiguadores y banda de accesorios.",
        refacciones: "Filtro aceite, aceite 5W30, banda de accesorios (según desgaste)."
    },
    60: {
        titulo: "Servicio 60,000 km (Mayor completo)",
        incluye: "Aceite y filtro, filtros completos, bujías (según motorización), anticongelante y fluido de transmisión.",
        refacciones: "Filtros completos, juego de bujías, anticongelante, fluido transmisión IVT/AT."
    },
    80: {
        titulo: "Servicio 80,000 km (Mayor)",
        incluye: "Filtros completos, líquido de frenos, revisión de amortiguadores, soportes, baleros y bandas.",
        refacciones: "Filtros completos, líquido de frenos, anticongelante, bandas y balatas."
    },
    100: {
        titulo: "Servicio 100,000+ km",
        incluye: "Mantenimiento integral de motor, enfriamiento, frenos y suspensión.",
        refacciones: "Filtros completos, bujías, anticongelante, bandas, frenos y suspensión."
    }
};

export const FICHAS_MODELOS_HYUNDAI = [
    { claves: ["grand i10", "i10"], nombre: "Hyundai Grand i10", info: "Subcompacto de alta rotación en mostrador. Piezas clave: filtro aceite, filtro cabina, balatas delanteras, bobinas y amortiguadores." },
    { claves: ["hb20"], nombre: "Hyundai HB20", info: "Sedán y hatchback de alta demanda. Cuidar stock de filtros, balatas, espejos, faros y piezas de colisión frontal." },
    { claves: ["creta grand"], nombre: "Hyundai Creta Grand", info: "SUV de 3 filas para 7 pasajeros. Revisar balatas, amortiguadores y filtros específicos por VIN." },
    { claves: ["creta"], nombre: "Hyundai Creta", info: "SUV compacta líder en servicio. Alta rotación en filtros 10k-60k, balatas, sensores y piezas de carrocería." },
    { claves: ["tucson"], nombre: "Hyundai Tucson", info: "SUV mediana (gasolina e híbrida). Validar siempre versión y año por VIN para ópticas, parrillas y sensores." },
    { claves: ["elantra"], nombre: "Hyundai Elantra", info: "Sedán compacto (IVT / Hybrid). Verificar año exacto por VIN para filtros y componentes de suspensión." },
    { claves: ["santa fe"], nombre: "Hyundai Santa Fe", info: "SUV familiar de gama alta. Muchas piezas de colisión y molduras son sobre pedido (PDC/BO); cotizar con VIN." },
    { claves: ["palisade"], nombre: "Hyundai Palisade", info: "SUV insignia de 3 filas. Verificar disponibilidad en planta y tiempos BO antes de comprometer entrega." },
    { claves: ["kona"], nombre: "Hyundai Kona", info: "SUV compacta (gasolina/híbrida). Validar compatibilidad de frenos y filtros con VIN." },
    { claves: ["ioniq"], nombre: "Hyundai IONIQ (5 / 6)", info: "Vehículo 100% eléctrico. Enfoque en filtro de cabina, líquido de frenos, neumáticos y componentes de carrocería." }
];

export const TRIVIAS_LEPA = [
    { cat: "Refacciones", pregunta: "¿Cada cuántos kilómetros es el intervalo estándar de servicio preventivo Hyundai en México?", opciones: ["Cada 5,000 km", "Cada 10,000 km o 6 meses", "Cada 30,000 km"], correcta: 1, dato: "El plan Hyundai marca cada 10,000 km o 6 meses, lo que ocurra primero." },
    { cat: "Mecánica", pregunta: "¿Cada cuánto tiempo se recomienda cambiar el líquido de frenos?", opciones: ["Cada 2 años o 40,000 km", "Cada 10 años", "Solo cuando se acaba"], correcta: 0, dato: "El líquido de frenos absorbe humedad con el tiempo y baja su punto de ebullición." },
    { cat: "Mecánica", pregunta: "¿Cuál es el espesor mínimo recomendado para cambiar balatas antes de dañar el disco?", opciones: ["Menos de 3 mm", "15 mm", "Cuando desaparece el disco"], correcta: 0, dato: "Por debajo de 3 mm ya es necesario reemplazarlas para proteger los discos." },
    { cat: "Hyundai", pregunta: "¿Qué significa la transmisión IVT en modelos como Creta o Elantra?", opciones: ["Transmisión Variable Inteligente", "Inyección Vertical Turbo", "Inducción Variable Total"], correcta: 0, dato: "IVT es la transmisión variable continua de Hyundai con cadena metálica." },
    { cat: "Hyundai", pregunta: "¿Cuál es la garantía estándar de defensa a defensa de Hyundai en México?", opciones: ["2 años", "5 años o 100,000 km", "1 año"], correcta: 1, dato: "Hyundai ofrece 5 años o 100,000 km en México." },
    { cat: "Hyundai", pregunta: "¿Qué significan las siglas 'HB20'?", opciones: ["Hyundai Brasil 20", "Hybrid Basic 20", "High Brake 20"], correcta: 0, dato: "Nació en Hyundai Brasil y luego llegó con fuerza a México." },
    { cat: "Mecánica", pregunta: "¿Qué componente recarga la batería mientras el motor está encendido?", opciones: ["Marcha", "Alternador", "Radiador"], correcta: 1, dato: "El alternador genera energía eléctrica y recarga la batería." },
    { cat: "Mecánica", pregunta: "¿Qué indica un chillido agudo al pisar el pedal de freno?", opciones: ["Falta de gasolina", "Testigo de balata gastada", "Llanta baja"], correcta: 1, dato: "Es la laminilla avisadora indicando desgaste de balatas." },
    { cat: "Mecánica", pregunta: "Si el volante vibra únicamente al frenar en carretera, ¿qué suele estar dañado?", opciones: ["Discos de freno alabeados", "Filtro de gasolina", "Plumas limpiaparabrisas"], correcta: 0, dato: "El calor excesivo deforma los discos y requiere rectificado o cambio." },
    { cat: "Mecánica", pregunta: "¿Qué ocurre si se circula mucho tiempo con un filtro de cabina saturado?", opciones: ["Sube la velocidad", "Baja el flujo de A/C y hay mal olor", "Se apaga el motor"], correcta: 1, dato: "Restringe el flujo de aire y fuerza el motor soplador." },
    { cat: "Mecánica", pregunta: "¿Para qué sirve el filtro de aceite en el motor?", opciones: ["Enfriar el aire", "Retener impurezas y partículas metálicas", "Dar presión a las llantas"], correcta: 1, dato: "Mantiene limpio el aceite para evitar desgaste interno prematuro." },
    { cat: "Mecánica", pregunta: "¿Qué indica el testigo amarillo con forma de llanta y signo de admiración (TPMS)?", opciones: ["Falta de aceite", "Presión baja en alguna llanta", "Puerta abierta"], correcta: 1, dato: "TPMS alerta cuando alguna llanta perdió presión." },
    { cat: "Mecánica", pregunta: "¿Qué provoca un zumbido constante que sube de volumen al acelerar en carretera?", opciones: ["Balero de rueda desgastado", "Falta de líquido limpiaparabrisas", "Batería nueva"], correcta: 0, dato: "Los baleros dañados generan zumbido progresivo con la velocidad." },
    { cat: "Hyundai", pregunta: "¿Qué modelo Hyundai ofrece 3 filas de asientos en el segmento SUV compacto?", opciones: ["Grand i10", "Creta Grand", "HB20"], correcta: 1, dato: "Creta Grand cuenta con configuración para 7 pasajeros." },
    { cat: "Hyundai", pregunta: "¿Cómo se llama la familia de vehículos 100% eléctricos de Hyundai?", opciones: ["IONIQ", "ACCENT", "ELANTRA"], correcta: 0, dato: "IONIQ 5 e IONIQ 6 lideran la gama eléctrica de Hyundai." },
    { cat: "Refacciones", pregunta: "¿Por qué es obligatorio validar los 17 dígitos del VIN antes de pedir una pieza especial?", opciones: ["Solo por formato", "Garantiza compatibilidad exacta de año, motor y versión", "No es necesario"], correcta: 1, dato: "Un mismo modelo puede cambiar número de parte entre versiones o meses de producción." },
    { cat: "Refacciones", pregunta: "¿Qué fluido evita la corrosión y el sobrecalentamiento del motor?", opciones: ["Agua de la llave", "Anticongelante", "Líquido de frenos"], correcta: 1, dato: "El anticongelante eleva el punto de ebullición y protege la bomba y radiador." },
    { cat: "Refacciones", pregunta: "¿Cuál es la vida útil promedio de una batería automotriz en clima cálido como Coatzacoalcos?", opciones: ["10 años", "2.5 a 3.5 años", "6 meses"], correcta: 1, dato: "Las altas temperaturas aceleran el desgaste químico de la batería." }
];
