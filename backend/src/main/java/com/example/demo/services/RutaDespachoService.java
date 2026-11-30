package com.example.demo.services;

import java.math.BigDecimal;
import java.time.Duration;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Consumer;
import java.util.stream.Collectors;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import com.example.demo.dto.PedidoEmailDTO;
import com.example.demo.models.Pedido;
import com.example.demo.models.RutaDespacho;
import com.example.demo.models.User;
import com.example.demo.repositories.PedidoRepository;
import com.example.demo.repositories.RutaDespachoRepository;
import com.example.demo.services.OptimizadorRuta.Punto;

/**
 * Rutas multi-parada del motorizado: agrupa varios pedidos de delivery en un
 * solo viaje que sale de la botica, calcula el orden óptimo de entrega y
 * lleva el estado de cada parada por separado.
 */
@Service
public class RutaDespachoService {

    /** Velocidad media del motorizado (igual que el seguimiento existente). */
    static final double VELOCIDAD_KMH = 25.0;
    /** Tiempo estimado que toma entregar en cada parada. */
    static final long SEGUNDOS_POR_ENTREGA = 180;
    /** Máximo de paradas por ruta (Google Maps admite 9 intermedias + destino). */
    public static final int MAX_PARADAS = 10;

    /** Estados de pedido que pueden entrar a una ruta. */
    static final Set<String> ESTADOS_DESPACHABLES = Set.of("PAGADO", "CONFIRMADO");

    private static final Punto BOTICA = new Punto(PedidoTrackingService.TIENDA_LAT, PedidoTrackingService.TIENDA_LNG);

    private final RutaDespachoRepository rutaRepository;
    private final PedidoRepository pedidoRepository;
    private final PedidoTrackingService trackingService;
    private final EmailService emailService;

    public RutaDespachoService(RutaDespachoRepository rutaRepository, PedidoRepository pedidoRepository,
            PedidoTrackingService trackingService, EmailService emailService) {
        this.rutaRepository = rutaRepository;
        this.pedidoRepository = pedidoRepository;
        this.trackingService = trackingService;
        this.emailService = emailService;
    }

    /** Error de negocio con un mensaje apto para mostrar en el panel. */
    public static class RutaException extends RuntimeException {
        private final int status;

        public RutaException(int status, String mensaje) {
            super(mensaje);
            this.status = status;
        }

        public int getStatus() {
            return status;
        }
    }

    // ─────────────────────────────────────────────────────────────────────
    // Consultas
    // ─────────────────────────────────────────────────────────────────────

    /** Pedidos de delivery pagados que aún no tienen ruta (primero los urgentes). */
    @Transactional(readOnly = true)
    public List<Map<String, Object>> listarDespachables() {
        return pedidoRepository.findByIdRutaIsNullAndEsUrgenteTrueAndEstadoInOrderByFechaAsc(ESTADOS_DESPACHABLES)
                .stream()
                .filter(p -> !"Venta en tienda".equalsIgnoreCase(p.getDireccionEnvio()))
                .sorted(Comparator.comparing((Pedido p) -> !p.esEnvioPrioritario()))
                .map(this::paradaMap)
                .collect(Collectors.toList());
    }

    /** Rutas planificadas o en curso, con sus paradas. */
    @Transactional(readOnly = true)
    public List<Map<String, Object>> listarActivas() {
        List<RutaDespacho> rutas = rutaRepository.findByEstadoInOrderByIdRutaDesc(
                List.of(RutaDespacho.PLANIFICADA, RutaDespacho.EN_CURSO));
        if (rutas.isEmpty()) return List.of();
        Map<Integer, List<Pedido>> paradas = pedidoRepository
                .findByIdRutaInOrderByIdRutaAscOrdenParadaAsc(rutas.stream().map(RutaDespacho::getIdRuta).toList())
                .stream()
                .collect(Collectors.groupingBy(Pedido::getIdRuta, LinkedHashMap::new, Collectors.toList()));
        return rutas.stream()
                .map(r -> rutaMap(r, paradas.getOrDefault(r.getIdRuta(), List.of())))
                .collect(Collectors.toList());
    }

    @Transactional(readOnly = true)
    public Map<String, Object> detalle(Integer idRuta) {
        RutaDespacho ruta = buscarRuta(idRuta);
        return rutaMap(ruta, pedidoRepository.findByIdRutaOrderByOrdenParadaAsc(idRuta));
    }

    // ─────────────────────────────────────────────────────────────────────
    // Armado de la ruta
    // ─────────────────────────────────────────────────────────────────────

    /** Crea una ruta PLANIFICADA con los pedidos indicados, ya en orden óptimo. */
    @Transactional
    public Map<String, Object> crear(List<Integer> pedidoIds) {
        List<Integer> ids = sinRepetidos(pedidoIds);
        if (ids.isEmpty()) {
            throw new RutaException(400, "Selecciona al menos un pedido.");
        }
        if (ids.size() > MAX_PARADAS) {
            throw new RutaException(400, "Una ruta admite como máximo " + MAX_PARADAS + " paradas.");
        }

        List<Pedido> pedidos = new ArrayList<>();
        List<String> sinUbicacion = new ArrayList<>();
        for (Integer id : ids) {
            Pedido p = pedidoRepository.findById(id)
                    .orElseThrow(() -> new RutaException(404, "El pedido #" + id + " no existe."));
            validarDespachable(p);
            if (!trackingService.asegurarCoordenadas(p)) {
                sinUbicacion.add("#" + id);
            }
            pedidos.add(p);
        }
        if (!sinUbicacion.isEmpty()) {
            throw new RutaException(422, "No se pudo ubicar en el mapa la dirección de "
                    + String.join(", ", sinUbicacion)
                    + ". Pide al cliente que ajuste el punto en su seguimiento o inténtalo en un minuto.");
        }

        RutaDespacho ruta = new RutaDespacho();
        ruta.setEstado(RutaDespacho.PLANIFICADA);
        ruta.setCreadaEn(ahora());
        ruta = rutaRepository.save(ruta);

        List<Pedido> ordenados = ordenOptimo(pedidos);
        asignarOrden(ruta, ordenados);
        return rutaMap(ruta, ordenados);
    }

    /** Cambia el orden de las paradas de una ruta que aún no sale. */
    @Transactional
    public Map<String, Object> reordenar(Integer idRuta, List<Integer> pedidoIds) {
        RutaDespacho ruta = buscarRuta(idRuta);
        exigirEstado(ruta, RutaDespacho.PLANIFICADA, "Solo se puede reordenar una ruta que aún no sale.");
        List<Pedido> actuales = pedidoRepository.findByIdRutaOrderByOrdenParadaAsc(idRuta);
        List<Integer> ids = sinRepetidos(pedidoIds);
        Set<Integer> esperados = actuales.stream().map(Pedido::getIdPedido).collect(Collectors.toSet());
        if (ids.size() != esperados.size() || !esperados.containsAll(ids)) {
            throw new RutaException(400, "El nuevo orden debe incluir exactamente las paradas de la ruta.");
        }
        Map<Integer, Pedido> porId = actuales.stream().collect(Collectors.toMap(Pedido::getIdPedido, p -> p));
        List<Pedido> ordenados = ids.stream().map(porId::get).collect(Collectors.toList());
        asignarOrden(ruta, ordenados);
        return rutaMap(ruta, ordenados);
    }

    /** Vuelve a calcular el orden óptimo (por ejemplo, tras reordenar a mano). */
    @Transactional
    public Map<String, Object> optimizar(Integer idRuta) {
        RutaDespacho ruta = buscarRuta(idRuta);
        exigirEstado(ruta, RutaDespacho.PLANIFICADA, "Solo se puede optimizar una ruta que aún no sale.");
        List<Pedido> ordenados = ordenOptimo(pedidoRepository.findByIdRutaOrderByOrdenParadaAsc(idRuta));
        asignarOrden(ruta, ordenados);
        return rutaMap(ruta, ordenados);
    }

    /** Deshace una ruta planificada: sus pedidos vuelven a "Por despachar". */
    @Transactional
    public void eliminar(Integer idRuta) {
        RutaDespacho ruta = buscarRuta(idRuta);
        exigirEstado(ruta, RutaDespacho.PLANIFICADA, "Solo se puede deshacer una ruta que aún no sale.");
        for (Pedido p : pedidoRepository.findByIdRutaOrderByOrdenParadaAsc(idRuta)) {
            p.setIdRuta(null);
            p.setOrdenParada(null);
            pedidoRepository.save(p);
        }
        pedidoRepository.flush();
        rutaRepository.delete(ruta);
    }

    // ─────────────────────────────────────────────────────────────────────
    // Ejecución de la ruta
    // ─────────────────────────────────────────────────────────────────────

    /** El motorizado sale de la botica: todas las paradas pasan a EN_CAMINO. */
    @Transactional
    public Map<String, Object> iniciar(Integer idRuta) {
        RutaDespacho ruta = buscarRuta(idRuta);
        exigirEstado(ruta, RutaDespacho.PLANIFICADA, "La ruta ya salió o está cerrada.");
        List<Pedido> paradas = pedidoRepository.findByIdRutaOrderByOrdenParadaAsc(idRuta);
        if (paradas.isEmpty()) {
            throw new RutaException(400, "La ruta no tiene paradas.");
        }
        // Pedidos hechos fuera de horario: la ruta se puede armar de noche, pero sale desde las 7:30 a. m.
        LocalDateTime limite = paradas.stream()
                .filter(p -> !esFinal(p.getEstado()) && p.estaProgramado(ahora()))
                .map(Pedido::getDisponibleDesde)
                .max(Comparator.naturalOrder())
                .orElse(null);
        if (limite != null) {
            throw new RutaException(409, "La ruta tiene pedidos programados: podrá salir desde las "
                    + HorarioAtencion.horaLima(limite) + ".");
        }
        ruta.setEstado(RutaDespacho.EN_CURSO);
        ruta.setIniciadaEn(ahora());
        rutaRepository.save(ruta);

        List<PedidoEmailDTO> correos = new ArrayList<>();
        for (Pedido p : paradas) {
            if (esFinal(p.getEstado())) continue;
            p.setEstado("EN_CAMINO");
            pedidoRepository.save(p);
            PedidoEmailDTO dto = correo(p);
            if (dto != null) correos.add(dto);
        }
        AfterCommitRunner.run(() -> correos.forEach(emailService::sendEnCaminoEmail));
        return rutaMap(ruta, paradas);
    }

    /**
     * Cierra una parada (entregada, suspendida o cancelada) sin tocar las demás.
     *
     * @param accion "entregar", "suspender" o "cancelar"
     */
    @Transactional
    public Map<String, Object> cerrarParada(Integer idRuta, Integer idPedido, String accion) {
        RutaDespacho ruta = buscarRuta(idRuta);
        exigirEstado(ruta, RutaDespacho.EN_CURSO, "Inicia la ruta antes de cerrar paradas.");
        Pedido pedido = pedidoRepository.findById(idPedido)
                .filter(p -> idRuta.equals(p.getIdRuta()))
                .orElseThrow(() -> new RutaException(404, "El pedido #" + idPedido + " no pertenece a esta ruta."));

        String nuevoEstado;
        Consumer<PedidoEmailDTO> envio;
        switch (accion == null ? "" : accion.toLowerCase()) {
            case "entregar" -> { nuevoEstado = "COMPLETADO"; envio = emailService::sendEntregadoEmail; }
            case "suspender" -> { nuevoEstado = "SUSPENDIDO"; envio = emailService::sendPedidoSuspendidoEmail; }
            case "cancelar" -> { nuevoEstado = "CANCELADO"; envio = emailService::sendPedidoCanceladoEmail; }
            default -> throw new RutaException(400, "Acción no válida: " + accion);
        }

        if (!esFinal(pedido.getEstado())) {
            pedido.setEstado(nuevoEstado);
            pedido.setEntregadoEn(ahora());
            pedidoRepository.save(pedido);
            PedidoEmailDTO dto = correo(pedido);
            if (dto != null) AfterCommitRunner.run(() -> envio.accept(dto));
        }

        List<Pedido> paradas = pedidoRepository.findByIdRutaOrderByOrdenParadaAsc(idRuta);
        finalizarSiCorresponde(ruta, paradas);
        return rutaMap(ruta, paradas);
    }

    /**
     * Para los cierres hechos fuera de la hoja de ruta (botones del módulo de
     * pedidos del asistente): registra la hora de cierre y finaliza la ruta
     * si era su última parada. No hace nada si el pedido no está en una ruta.
     */
    @Transactional
    public void alCerrarPedidoFueraDeRuta(Pedido pedido) {
        if (pedido.getIdRuta() == null) return;
        if (pedido.getEntregadoEn() == null) {
            pedido.setEntregadoEn(ahora());
            pedidoRepository.save(pedido);
        }
        rutaRepository.findById(pedido.getIdRuta()).ifPresent(ruta -> {
            if (RutaDespacho.EN_CURSO.equals(ruta.getEstado())) {
                finalizarSiCorresponde(ruta, pedidoRepository.findByIdRutaOrderByOrdenParadaAsc(ruta.getIdRuta()));
            }
        });
    }

    // ─────────────────────────────────────────────────────────────────────
    // Vista del cliente (sin datos de las otras paradas)
    // ─────────────────────────────────────────────────────────────────────

    /**
     * Progreso de la ruta visto por un cliente. Solo expone números (su
     * parada, total, cuántas faltan antes, ETA); nunca direcciones ni
     * coordenadas de los otros pedidos.
     *
     * @return null si el pedido no está en una ruta
     */
    @Transactional(readOnly = true)
    public Map<String, Object> progresoParaCliente(Pedido pedido) {
        if (pedido.getIdRuta() == null) return null;
        RutaDespacho ruta = rutaRepository.findById(pedido.getIdRuta()).orElse(null);
        if (ruta == null) return null;
        List<Pedido> paradas = pedidoRepository.findByIdRutaOrderByOrdenParadaAsc(ruta.getIdRuta());
        return calcularProgreso(ruta, paradas, pedido.getIdPedido(), ahora());
    }

    /** Lógica pura del progreso (separada para poder probarla). */
    static Map<String, Object> calcularProgreso(RutaDespacho ruta, List<Pedido> paradas, Integer idPedido,
            LocalDateTime ahora) {
        Map<String, Object> info = new HashMap<>();
        int total = paradas.size();
        int miIndice = -1;
        for (int i = 0; i < total; i++) {
            if (paradas.get(i).getIdPedido().equals(idPedido)) miIndice = i;
        }
        if (miIndice < 0) return null;
        Pedido mia = paradas.get(miIndice);

        int pendientesAntes = 0;
        int primeraPendiente = -1;
        for (int i = 0; i < total; i++) {
            if (esFinal(paradas.get(i).getEstado())) continue;
            if (primeraPendiente < 0) primeraPendiente = i;
            if (i < miIndice) pendientesAntes++;
        }

        info.put("estadoRuta", ruta.getEstado());
        info.put("totalParadas", total);
        info.put("paradaCliente", miIndice + 1);
        info.put("paradasAntes", pendientesAntes);
        // Parada en la que va el motorizado (la primera aún sin cerrar).
        info.put("paradaActual", primeraPendiente < 0 ? total : primeraPendiente + 1);
        boolean enCurso = RutaDespacho.EN_CURSO.equals(ruta.getEstado());
        boolean esSiguiente = enCurso && !esFinal(mia.getEstado()) && pendientesAntes == 0;
        info.put("esSiguiente", esSiguiente);

        if (!enCurso || esFinal(mia.getEstado()) || primeraPendiente < 0) {
            info.put("etaMinutos", null);
            info.put("progresoTramo", esFinal(mia.getEstado()) ? 1.0 : 0.0);
            return info;
        }

        // Tramo actual: desde la última parada cerrada (o la botica) hasta la primera pendiente.
        Pedido desde = paradaDeSalida(ruta, paradas, ahora);
        Punto origen = desde == null ? BOTICA : punto(desde);
        LocalDateTime inicioTramo = desde != null ? desde.getEntregadoEn()
                : ruta.getIniciadaEn() != null ? ruta.getIniciadaEn() : ahora;
        double tramoS = segundosEntre(origen, punto(paradas.get(primeraPendiente)));
        double transcurrido = Math.max(0, Duration.between(inicioTramo, ahora).getSeconds());
        double restante = Math.max(0, tramoS - transcurrido);

        if (primeraPendiente == miIndice) {
            info.put("progresoTramo", tramoS <= 0 ? 1.0 : Math.min(1.0, transcurrido / tramoS));
        } else {
            info.put("progresoTramo", 0.0);
            // Entregas pendientes antes de la mía y los tramos entre ellas.
            Pedido anterior = paradas.get(primeraPendiente);
            for (int i = primeraPendiente + 1; i <= miIndice; i++) {
                Pedido p = paradas.get(i);
                if (esFinal(p.getEstado())) continue;
                restante += SEGUNDOS_POR_ENTREGA + segundosEntre(punto(anterior), punto(p));
                anterior = p;
            }
        }
        info.put("etaMinutos", Math.max(1, (int) Math.ceil(restante / 60.0)));
        return info;
    }

    /**
     * Parada cerrada desde la que salió el motorizado hacia la siguiente
     * (null = sigue en el primer tramo, desde la botica).
     */
    static Pedido paradaDeSalida(RutaDespacho ruta, List<Pedido> paradas, LocalDateTime ahora) {
        Pedido desde = null;
        LocalDateTime inicioTramo = ruta.getIniciadaEn() != null ? ruta.getIniciadaEn() : ahora;
        for (Pedido p : paradas) {
            if (esFinal(p.getEstado()) && p.getEntregadoEn() != null && !p.getEntregadoEn().isBefore(inicioTramo)) {
                inicioTramo = p.getEntregadoEn();
                desde = p;
            }
        }
        return desde;
    }

    /**
     * Posición estimada del motorizado para el personal: tramo en el que va
     * (desde → hacia), avance del tramo y su duración para animarlo.
     */
    static Map<String, Object> calcularMotorizado(RutaDespacho ruta, List<Pedido> ordenadas, LocalDateTime ahora) {
        if (!RutaDespacho.EN_CURSO.equals(ruta.getEstado())) return null;
        Pedido hacia = ordenadas.stream().filter(p -> !esFinal(p.getEstado())).findFirst().orElse(null);
        if (hacia == null) return null;
        Map<String, Object> prog = calcularProgreso(ruta, ordenadas, hacia.getIdPedido(), ahora);
        if (prog == null) return null;
        Pedido desde = paradaDeSalida(ruta, ordenadas, ahora);
        Map<String, Object> m = new HashMap<>();
        m.put("desdeIdPedido", desde == null ? null : desde.getIdPedido());
        m.put("haciaIdPedido", hacia.getIdPedido());
        m.put("progresoTramo", prog.get("progresoTramo"));
        m.put("etaMinutos", prog.get("etaMinutos"));
        m.put("tramoSegundos", (int) Math.round(segundosEntre(desde == null ? BOTICA : punto(desde), punto(hacia))));
        return m;
    }

    // ─────────────────────────────────────────────────────────────────────
    // Utilidades
    // ─────────────────────────────────────────────────────────────────────

    private List<Pedido> ordenOptimo(List<Pedido> pedidos) {
        return ordenConPrioridad(pedidos);
    }

    /**
     * Orden de entrega: primero los envíos urgentes (pagaron prioridad), en el
     * recorrido más corto desde la botica; luego los envíos normales, en el
     * recorrido más corto desde la última entrega urgente.
     */
    static List<Pedido> ordenConPrioridad(List<Pedido> pedidos) {
        List<Pedido> urgentes = pedidos.stream().filter(Pedido::esEnvioPrioritario).collect(Collectors.toList());
        List<Pedido> normales = pedidos.stream().filter(p -> !p.esEnvioPrioritario()).collect(Collectors.toList());
        List<Pedido> resultado = new ArrayList<>(ordenarDesde(BOTICA, urgentes));
        Punto desde = resultado.isEmpty() ? BOTICA : punto(resultado.get(resultado.size() - 1));
        resultado.addAll(ordenarDesde(desde, normales));
        return resultado;
    }

    private static List<Pedido> ordenarDesde(Punto origen, List<Pedido> pedidos) {
        if (pedidos.isEmpty()) return List.of();
        List<Punto> puntos = pedidos.stream().map(RutaDespachoService::punto).toList();
        return OptimizadorRuta.ordenar(origen, puntos).stream().map(pedidos::get).collect(Collectors.toList());
    }

    private void asignarOrden(RutaDespacho ruta, List<Pedido> ordenados) {
        // La restricción única (id_ruta, orden_parada) es diferida, así que se
        // puede reasignar el orden dentro de la misma transacción.
        for (int i = 0; i < ordenados.size(); i++) {
            Pedido p = ordenados.get(i);
            p.setIdRuta(ruta.getIdRuta());
            p.setOrdenParada(i + 1);
            pedidoRepository.save(p);
        }
        double metros = 0;
        Punto actual = BOTICA;
        for (Pedido p : ordenados) {
            metros += OptimizadorRuta.distanciaM(actual, punto(p));
            actual = punto(p);
        }
        ruta.setDistanciaM((int) Math.round(metros));
        ruta.setDuracionS((int) Math.round(metros / 1000.0 / VELOCIDAD_KMH * 3600.0
                + SEGUNDOS_POR_ENTREGA * ordenados.size()));
        rutaRepository.save(ruta);
    }

    private void finalizarSiCorresponde(RutaDespacho ruta, List<Pedido> paradas) {
        boolean todasCerradas = paradas.stream().allMatch(p -> esFinal(p.getEstado()));
        if (todasCerradas && !RutaDespacho.FINALIZADA.equals(ruta.getEstado())) {
            ruta.setEstado(RutaDespacho.FINALIZADA);
            ruta.setFinalizadaEn(ahora());
            rutaRepository.save(ruta);
        }
    }

    private void validarDespachable(Pedido p) {
        String id = "#" + p.getIdPedido();
        if (p.getIdRuta() != null) {
            throw new RutaException(409, "El pedido " + id + " ya está en la ruta " + p.getIdRuta() + ".");
        }
        if (!p.isEsUrgente() || "Venta en tienda".equalsIgnoreCase(p.getDireccionEnvio())) {
            throw new RutaException(400, "El pedido " + id + " no es de delivery.");
        }
        String estado = p.getEstado() == null ? "" : p.getEstado().toUpperCase();
        if (!ESTADOS_DESPACHABLES.contains(estado)) {
            throw new RutaException(409, "El pedido " + id + " no está listo para despacho (estado " + estado + ").");
        }
    }

    private RutaDespacho buscarRuta(Integer idRuta) {
        return rutaRepository.findById(idRuta)
                .orElseThrow(() -> new RutaException(404, "La ruta " + idRuta + " no existe."));
    }

    private static void exigirEstado(RutaDespacho ruta, String estado, String mensaje) {
        if (!estado.equals(ruta.getEstado())) throw new RutaException(409, mensaje);
    }

    static boolean esFinal(String estado) {
        String e = estado == null ? "" : estado.toUpperCase();
        return e.contains("COMPLETAD") || e.contains("ENTREGAD") || e.contains("CANCELAD")
                || e.contains("SUSPENDID") || e.contains("RECHAZAD");
    }

    private static Punto punto(Pedido p) {
        BigDecimal lat = p.getLatitudEntrega();
        BigDecimal lng = p.getLongitudEntrega();
        if (lat == null || lng == null) return BOTICA;
        return new Punto(lat.doubleValue(), lng.doubleValue());
    }

    private static double segundosEntre(Punto a, Punto b) {
        return OptimizadorRuta.distanciaM(a, b) / 1000.0 / VELOCIDAD_KMH * 3600.0;
    }

    private static List<Integer> sinRepetidos(List<Integer> ids) {
        if (ids == null) return List.of();
        Set<Integer> vistos = new HashSet<>();
        return ids.stream().filter(id -> id != null && vistos.add(id)).collect(Collectors.toList());
    }

    private static LocalDateTime ahora() {
        return LocalDateTime.now(ZoneOffset.UTC);
    }

    private PedidoEmailDTO correo(Pedido p) {
        User u = p.getUsuario();
        if (u == null || u.getEmail() == null || u.getEmail().isBlank()) return null;
        return PedidoEmailDTO.from(p, u, null, null, String.format("%06d", p.getIdPedido()));
    }

    /** Datos de una parada para el personal (incluye dirección y coordenadas). */
    private Map<String, Object> paradaMap(Pedido p) {
        Map<String, Object> m = new HashMap<>();
        m.put("idPedido", p.getIdPedido());
        m.put("ordenParada", p.getOrdenParada());
        m.put("estado", p.getEstado());
        m.put("fecha", p.getFecha());
        m.put("total", p.getTotal());
        m.put("metodoPago", p.getMetodoPago());
        m.put("direccionEnvio", p.getDireccionEnvio());
        m.put("distrito", p.getDistrito());
        m.put("latitud", p.getLatitudEntrega());
        m.put("longitud", p.getLongitudEntrega());
        m.put("entregadoEn", p.getEntregadoEn());
        User u = p.getUsuario();
        String nombre = u == null ? "Cliente" : ((u.getNombre() == null ? "" : u.getNombre()) + " "
                + (u.getApellido() == null ? "" : u.getApellido())).trim();
        m.put("cliente", nombre.isEmpty() ? "Cliente" : nombre);
        m.put("envioUrgente", p.esEnvioPrioritario());
        m.put("disponibleDesde", p.getDisponibleDesde());
        return m;
    }

    private Map<String, Object> rutaMap(RutaDespacho ruta, List<Pedido> paradas) {
        List<Pedido> ordenadas = new ArrayList<>(paradas);
        ordenadas.sort(Comparator.comparing(Pedido::getOrdenParada, Comparator.nullsLast(Integer::compareTo)));
        Map<String, Object> m = new HashMap<>();
        m.put("idRuta", ruta.getIdRuta());
        m.put("estado", ruta.getEstado());
        m.put("creadaEn", ruta.getCreadaEn());
        m.put("iniciadaEn", ruta.getIniciadaEn());
        m.put("finalizadaEn", ruta.getFinalizadaEn());
        m.put("distanciaM", ruta.getDistanciaM());
        m.put("duracionS", ruta.getDuracionS());
        m.put("origen", Map.of("lat", BOTICA.lat(), "lng", BOTICA.lng()));
        m.put("paradas", ordenadas.stream().map(this::paradaMap).collect(Collectors.toList()));
        m.put("entregadas", ordenadas.stream().filter(p -> esFinal(p.getEstado())).count());
        m.put("motorizado", calcularMotorizado(ruta, ordenadas, ahora()));
        // Si hay paradas programadas (pedidos de la noche), la ruta no sale antes de esta hora (UTC).
        m.put("saleDesde", ordenadas.stream()
                .filter(p -> !esFinal(p.getEstado()) && p.estaProgramado(ahora()))
                .map(Pedido::getDisponibleDesde)
                .max(Comparator.naturalOrder())
                .orElse(null));
        return m;
    }
}
