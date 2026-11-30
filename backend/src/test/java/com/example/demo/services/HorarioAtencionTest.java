package com.example.demo.services;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZonedDateTime;
import java.util.List;

import org.junit.jupiter.api.Test;

import com.example.demo.services.HorarioAtencion.Franja;

class HorarioAtencionTest {

    /** Instante a partir de una hora de Lima del 30/11/2026. */
    private static Instant lima(int h, int m) {
        return ZonedDateTime.of(2026, 11, 30, h, m, 0, 0, HorarioAtencion.ZONA_LIMA).toInstant();
    }

    /** Fecha UTC equivalente a una hora de Lima (Lima = UTC-5). */
    private static LocalDateTime utcDeLima(int dia, int h, int m) {
        return LocalDateTime.of(2026, 11, dia, h, m).plusHours(5);
    }

    @Test
    void franjasEnLosBordes() {
        assertEquals(Franja.CERRADO, HorarioAtencion.franja(lima(6, 59)));
        assertEquals(Franja.NORMAL, HorarioAtencion.franja(lima(7, 0)));
        assertEquals(Franja.NORMAL, HorarioAtencion.franja(lima(21, 59)));
        assertEquals(Franja.NOCTURNA, HorarioAtencion.franja(lima(22, 0)));
        assertEquals(Franja.NOCTURNA, HorarioAtencion.franja(lima(22, 59)));
        assertEquals(Franja.CERRADO, HorarioAtencion.franja(lima(23, 0)));
    }

    @Test
    void opcionesSegunLaFranja() {
        assertEquals(List.of("RECOJO", "ENVIO", "URGENTE"), HorarioAtencion.opciones(lima(12, 0)));
        assertEquals(List.of("RECOJO", "URGENTE"), HorarioAtencion.opciones(lima(22, 15)));
        assertEquals(List.of("RECOJO", "ENVIO"), HorarioAtencion.opciones(lima(23, 30)));
    }

    @Test
    void rechazaEnvioNormalDeNocheYUrgenteFueraDeHorario() {
        assertNotNull(HorarioAtencion.motivoNoDisponible(lima(22, 15), true, false));
        assertNull(HorarioAtencion.motivoNoDisponible(lima(22, 15), true, true));
        assertNotNull(HorarioAtencion.motivoNoDisponible(lima(23, 30), true, true));
        assertNull(HorarioAtencion.motivoNoDisponible(lima(23, 30), true, false));
        assertNull(HorarioAtencion.motivoNoDisponible(lima(23, 30), false, false));
    }

    @Test
    void dentroDelHorarioSeAtiendeDeInmediato() {
        assertNull(HorarioAtencion.disponibleDesdeUtc(lima(7, 10), true));
        assertNull(HorarioAtencion.disponibleDesdeUtc(lima(22, 55), true));
        assertNull(HorarioAtencion.disponibleDesdeUtc(lima(22, 55), false));
    }

    @Test
    void despuesDelCierrePasaAlDiaSiguiente() {
        // 1/12 7:00 a. m. en Lima = 12:00 UTC
        assertEquals(LocalDateTime.of(2026, 12, 1, 12, 0), HorarioAtencion.disponibleDesdeUtc(lima(23, 30), false));
        assertEquals(LocalDateTime.of(2026, 12, 1, 12, 30), HorarioAtencion.disponibleDesdeUtc(lima(23, 30), true));
    }

    @Test
    void deMadrugadaEsElMismoDiaALas7() {
        assertEquals(utcDeLima(30, 7, 0), HorarioAtencion.disponibleDesdeUtc(lima(2, 0), false));
        assertEquals(utcDeLima(30, 7, 30), HorarioAtencion.disponibleDesdeUtc(lima(6, 59), true));
    }

    @Test
    void avisoDeDiezMinutosSoloParaRecojoDesdeLas1050() {
        assertFalse(HorarioAtencion.esRecojoDeUltimoMomento(lima(22, 49), false));
        assertTrue(HorarioAtencion.esRecojoDeUltimoMomento(lima(22, 50), false));
        assertTrue(HorarioAtencion.esRecojoDeUltimoMomento(lima(22, 59), false));
        assertFalse(HorarioAtencion.esRecojoDeUltimoMomento(lima(22, 55), true));
        assertFalse(HorarioAtencion.esRecojoDeUltimoMomento(lima(23, 0), false));
    }

    @Test
    void recojoNoRecogidoPasaALas7DelDiaSiguiente() {
        assertEquals(LocalDateTime.of(2026, 12, 1, 12, 0), HorarioAtencion.siguienteAperturaRecojoUtc(lima(23, 9)));
    }

    @Test
    void recojoDeUltimoMomentoVenceALosDiezMinutosConLaTiendaCerrada() {
        LocalDateTime pago2255 = utcDeLima(30, 22, 55);
        assertFalse(HorarioAtencion.recojoVencido(pago2255, lima(22, 59)));  // tienda abierta
        assertFalse(HorarioAtencion.recojoVencido(pago2255, lima(23, 4)));   // aún dentro de sus 10 minutos
        assertTrue(HorarioAtencion.recojoVencido(pago2255, lima(23, 5)));
        // Un recojo pagado a las 10:30 p. m. no tiene plazo de 10 minutos: no se reprograma solo.
        assertFalse(HorarioAtencion.recojoVencido(utcDeLima(30, 22, 30), lima(23, 30)));
    }

    @Test
    void horaLegibleEnLima() {
        assertEquals("7:30 a. m.", HorarioAtencion.horaLima(LocalDateTime.of(2026, 12, 1, 12, 30)));
        assertEquals("11:00 p. m.", HorarioAtencion.horaLima(LocalDateTime.of(2026, 12, 1, 4, 0)));
    }

    @Test
    void segundosHastaElProximoCambio() {
        assertEquals(60, HorarioAtencion.segundosHastaCambio(lima(21, 59)));
        assertEquals(8 * 3600, HorarioAtencion.segundosHastaCambio(lima(23, 0)));
    }
}
