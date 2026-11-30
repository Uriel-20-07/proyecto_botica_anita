package com.example.demo.services;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.time.ZonedDateTime;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import org.springframework.stereotype.Component;

/**
 * Horario de atención de BoticaAnita (siempre en hora de Lima, nunca la del
 * servidor ni la del navegador del cliente).
 *
 * <ul>
 *   <li>7:00 a. m. – 9:59 p. m. ({@link Franja#NORMAL}): recojo, envío y envío urgente; se atiende de inmediato.</li>
 *   <li>10:00 – 10:59 p. m. ({@link Franja#NOCTURNA}): solo recojo y envío urgente; se atiende de inmediato.
 *       El recojo pagado desde las 10:50 p. m. tiene 10 minutos para recogerse (la tienda tolera hasta las 11:10);
 *       si no, queda para el día siguiente a las 7:00 a. m.</li>
 *   <li>11:00 p. m. – 6:59 a. m. ({@link Franja#CERRADO}): solo recojo y envío (el urgente no tiene sentido si
 *       igual sale a primera hora). El pedido queda programado: recojo desde las 7:00 a. m. y delivery desde las
 *       7:30 a. m.</li>
 * </ul>
 */
@Component
public class HorarioAtencion {

    public static final ZoneId ZONA_LIMA = ZoneId.of("America/Lima");

    public static final LocalTime APERTURA = LocalTime.of(7, 0);
    public static final LocalTime APERTURA_DELIVERY_PROGRAMADO = LocalTime.of(7, 30);
    public static final LocalTime INICIO_NOCTURNA = LocalTime.of(22, 0);
    public static final LocalTime INICIO_AVISO_RECOJO = LocalTime.of(22, 50);
    public static final LocalTime CIERRE = LocalTime.of(23, 0);
    /** Minutos que tiene el cliente para recoger un pedido pagado en los últimos minutos de atención. */
    public static final int MINUTOS_RECOJO_ULTIMO_MOMENTO = 10;

    public static final String RECOJO = "RECOJO";
    public static final String ENVIO = "ENVIO";
    public static final String URGENTE = "URGENTE";

    public enum Franja { NORMAL, NOCTURNA, CERRADO }

    private final Clock clock;

    public HorarioAtencion() {
        this(Clock.systemUTC());
    }

    HorarioAtencion(Clock clock) {
        this.clock = clock;
    }

    public Instant ahora() {
        return clock.instant();
    }

    // ─────────────────────────────────────────────────────────────────────
    // Reglas (funciones puras sobre un instante)
    // ─────────────────────────────────────────────────────────────────────

    public static Franja franja(Instant instante) {
        LocalTime hora = instante.atZone(ZONA_LIMA).toLocalTime();
        if (hora.isBefore(APERTURA) || !hora.isBefore(CIERRE)) return Franja.CERRADO;
        if (!hora.isBefore(INICIO_NOCTURNA)) return Franja.NOCTURNA;
        return Franja.NORMAL;
    }

    /** Opciones de entrega que se pueden elegir en ese instante (RECOJO, ENVIO, URGENTE). */
    public static List<String> opciones(Instant instante) {
        return switch (franja(instante)) {
            case NORMAL -> List.of(RECOJO, ENVIO, URGENTE);
            case NOCTURNA -> List.of(RECOJO, URGENTE);
            case CERRADO -> List.of(RECOJO, ENVIO);
        };
    }

    /** Código de opción a partir de los campos del pedido (esUrgente = delivery). */
    public static String opcionDe(boolean delivery, boolean envioUrgente) {
        if (!delivery) return RECOJO;
        return envioUrgente ? URGENTE : ENVIO;
    }

    /**
     * Mensaje para el cliente si la opción no está disponible en ese instante, o null si se puede elegir.
     */
    public static String motivoNoDisponible(Instant instante, boolean delivery, boolean envioUrgente) {
        String opcion = opcionDe(delivery, envioUrgente);
        if (opciones(instante).contains(opcion)) return null;
        return switch (franja(instante)) {
            case NOCTURNA -> "Desde las 10:00 p. m. solo puedes elegir recojo en tienda o envío urgente.";
            case CERRADO -> "Fuera del horario de atención (7:00 a. m. a 11:00 p. m.) el envío urgente no está "
                    + "disponible: tu pedido saldría igual a primera hora. Elige recojo en tienda o envío.";
            default -> "Esta opción de entrega no está disponible en este momento.";
        };
    }

    /**
     * Desde cuándo se atiende un pedido hecho en ese instante, en UTC (como se guardan las fechas),
     * o null si se atiende de inmediato.
     */
    public static LocalDateTime disponibleDesdeUtc(Instant instante, boolean delivery) {
        if (franja(instante) != Franja.CERRADO) return null;
        return aUtc(siguienteApertura(instante, delivery ? APERTURA_DELIVERY_PROGRAMADO : APERTURA));
    }

    /** true si es un recojo pagado en los últimos minutos (10:50 – 10:59 p. m.): se le avisa que tiene 10 minutos. */
    public static boolean esRecojoDeUltimoMomento(Instant instante, boolean delivery) {
        if (delivery || franja(instante) != Franja.NOCTURNA) return false;
        return !instante.atZone(ZONA_LIMA).toLocalTime().isBefore(INICIO_AVISO_RECOJO);
    }

    /**
     * true si un recojo de último momento (pagado de 10:50 a 11:04 p. m., margen de pago incluido) ya venció su
     * plazo de 10 minutos y la tienda está cerrada: hay que dejarlo para el día siguiente.
     */
    public static boolean recojoVencido(LocalDateTime fechaPedidoUtc, Instant ahora) {
        if (fechaPedidoUtc == null || franja(ahora) != Franja.CERRADO) return false;
        Instant pago = fechaPedidoUtc.toInstant(ZoneOffset.UTC);
        LocalTime horaPago = pago.atZone(ZONA_LIMA).toLocalTime();
        boolean deUltimoMomento = !horaPago.isBefore(INICIO_AVISO_RECOJO) && horaPago.isBefore(CIERRE.plusMinutes(5));
        return deUltimoMomento && !ahora.isBefore(pago.plusSeconds(MINUTOS_RECOJO_ULTIMO_MOMENTO * 60L));
    }

    /** Siguiente apertura de la tienda (7:00 a. m.) después de ese instante, en UTC. */
    public static LocalDateTime siguienteAperturaRecojoUtc(Instant instante) {
        return aUtc(siguienteApertura(instante, APERTURA));
    }

    /** Primer día/hora {@code hora} en Lima estrictamente posterior al instante. */
    private static ZonedDateTime siguienteApertura(Instant instante, LocalTime hora) {
        ZonedDateTime lima = instante.atZone(ZONA_LIMA);
        LocalDate dia = lima.toLocalTime().isBefore(hora) ? lima.toLocalDate() : lima.toLocalDate().plusDays(1);
        return ZonedDateTime.of(dia, hora, ZONA_LIMA);
    }

    private static LocalDateTime aUtc(ZonedDateTime z) {
        return z.withZoneSameInstant(ZoneOffset.UTC).toLocalDateTime();
    }

    /** Hora en Lima de una fecha guardada en UTC, para los mensajes (p. ej. "7:30 a. m."). */
    public static String horaLima(LocalDateTime utc) {
        if (utc == null) return "";
        LocalTime t = utc.atOffset(ZoneOffset.UTC).atZoneSameInstant(ZONA_LIMA).toLocalTime();
        int h = t.getHour() % 12 == 0 ? 12 : t.getHour() % 12;
        return String.format("%d:%02d %s", h, t.getMinute(), t.getHour() < 12 ? "a. m." : "p. m.");
    }

    // ─────────────────────────────────────────────────────────────────────
    // Estado actual (para el checkout)
    // ─────────────────────────────────────────────────────────────────────

    public Map<String, Object> estadoActual() {
        Instant ahora = ahora();
        Franja f = franja(ahora);
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("franja", f.name());
        m.put("opciones", opciones(ahora));
        m.put("ahora", ahora.toString());
        m.put("recojoDesde", disponibleDesdeUtc(ahora, false));
        m.put("deliveryDesde", disponibleDesdeUtc(ahora, true));
        m.put("mensaje", switch (f) {
            case NORMAL -> null;
            case NOCTURNA -> "Desde las 10:00 p. m. solo atendemos recojo en tienda y envío urgente.";
            case CERRADO -> "Estamos fuera del horario de atención. Tu pedido se atenderá desde mañana: recojo desde "
                    + "las 7:00 a. m. y envío desde las 7:30 a. m.";
        });
        // Segundos hasta el próximo cambio de franja, para que el checkout se actualice a tiempo.
        m.put("segundosHastaCambio", segundosHastaCambio(ahora));
        return m;
    }

    static long segundosHastaCambio(Instant instante) {
        ZonedDateTime lima = instante.atZone(ZONA_LIMA);
        LocalTime hora = lima.toLocalTime();
        LocalTime proximo = switch (franja(instante)) {
            case NORMAL -> INICIO_NOCTURNA;
            case NOCTURNA -> CIERRE;
            case CERRADO -> APERTURA;
        };
        LocalDate dia = hora.isBefore(proximo) ? lima.toLocalDate() : lima.toLocalDate().plusDays(1);
        return Math.max(1, ZonedDateTime.of(dia, proximo, ZONA_LIMA).toEpochSecond() - instante.getEpochSecond());
    }
}
