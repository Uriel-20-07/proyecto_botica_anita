package com.example.demo.services;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.Test;

import com.example.demo.models.Pedido;
import com.example.demo.models.RutaDespacho;
import com.example.demo.services.OptimizadorRuta.Punto;

class RutaDespachoTest {

    private static final Punto BOTICA = new Punto(PedidoTrackingService.TIENDA_LAT, PedidoTrackingService.TIENDA_LNG);

    /** Punto desplazado ~111 m por cada 0.001° de latitud al norte de la botica. */
    private static Punto alNorte(double grados) {
        return new Punto(BOTICA.lat() + grados, BOTICA.lng());
    }

    @Test
    void ordenaDeLaMasCercanaALaMasLejanaEnLineaRecta() {
        List<Punto> paradas = List.of(alNorte(0.009), alNorte(0.003), alNorte(0.006));
        assertEquals(List.of(1, 2, 0), OptimizadorRuta.ordenar(BOTICA, paradas));
    }

    @Test
    void dosOptNoEmpeoraAlVecinoMasCercano() {
        List<Punto> paradas = List.of(
                new Punto(-11.9950, -77.0500), new Punto(-12.0080, -77.0420),
                new Punto(-11.9990, -77.0560), new Punto(-12.0040, -77.0390),
                new Punto(-11.9930, -77.0450));
        List<Integer> orden = OptimizadorRuta.ordenar(BOTICA, paradas);
        assertEquals(5, orden.stream().distinct().count());
        double optimizado = OptimizadorRuta.longitud(BOTICA, paradas, orden);
        // Ninguna permutación por fuerza bruta debe ser más corta.
        double mejor = mejorPorFuerzaBruta(paradas, new int[] {0, 1, 2, 3, 4}, 0, Double.MAX_VALUE);
        assertEquals(mejor, optimizado, 1.0);
    }

    @Test
    void sinParadasDevuelveListaVacia() {
        assertTrue(OptimizadorRuta.ordenar(BOTICA, List.of()).isEmpty());
    }

    // ─── Progreso visto por el cliente ──────────────────────────────────

    private static Pedido parada(int id, int orden, Punto p, String estado) {
        Pedido pedido = new Pedido();
        pedido.setIdPedido(id);
        pedido.setIdRuta(1);
        pedido.setOrdenParada(orden);
        pedido.setEstado(estado);
        pedido.setLatitudEntrega(BigDecimal.valueOf(p.lat()));
        pedido.setLongitudEntrega(BigDecimal.valueOf(p.lng()));
        return pedido;
    }

    private static RutaDespacho ruta(String estado, LocalDateTime iniciada) {
        RutaDespacho r = new RutaDespacho();
        r.setIdRuta(1);
        r.setEstado(estado);
        r.setIniciadaEn(iniciada);
        return r;
    }

    @Test
    void clienteEnTerceraParadaVeCuantasFaltanAntes() {
        LocalDateTime inicio = LocalDateTime.of(2026, 11, 29, 10, 0);
        List<Pedido> paradas = List.of(
                parada(10, 1, alNorte(0.003), "EN_CAMINO"),
                parada(11, 2, alNorte(0.006), "EN_CAMINO"),
                parada(12, 3, alNorte(0.009), "EN_CAMINO"));
        Map<String, Object> info = RutaDespachoService.calcularProgreso(
                ruta(RutaDespacho.EN_CURSO, inicio), paradas, 12, inicio.plusSeconds(30));

        assertEquals(3, info.get("paradaCliente"));
        assertEquals(3, info.get("totalParadas"));
        assertEquals(1, info.get("paradaActual"));
        assertEquals(2, info.get("paradasAntes"));
        assertEquals(false, info.get("esSiguiente"));
        assertTrue((Integer) info.get("etaMinutos") >= 6, "incluye 2 entregas de 3 min antes");
        // Nunca se exponen datos de otras paradas.
        assertFalse(info.keySet().stream().anyMatch(k -> k.toLowerCase().contains("lat")
                || k.toLowerCase().contains("direccion")));
    }

    @Test
    void alEntregarLaPrimeraParadaElSiguienteClientePasaASerElProximo() {
        LocalDateTime inicio = LocalDateTime.of(2026, 11, 29, 10, 0);
        Pedido primera = parada(10, 1, alNorte(0.003), "COMPLETADO");
        primera.setEntregadoEn(inicio.plusMinutes(4));
        List<Pedido> paradas = List.of(primera,
                parada(11, 2, alNorte(0.006), "EN_CAMINO"),
                parada(12, 3, alNorte(0.009), "EN_CAMINO"));

        Map<String, Object> info = RutaDespachoService.calcularProgreso(
                ruta(RutaDespacho.EN_CURSO, inicio), paradas, 11, inicio.plusMinutes(4));

        assertEquals(2, info.get("paradaActual"));
        assertEquals(0, info.get("paradasAntes"));
        assertEquals(true, info.get("esSiguiente"));
        assertEquals(0.0, (Double) info.get("progresoTramo"), 0.01);
        assertEquals(1, info.get("etaMinutos"));
    }

    @Test
    void suspenderUnaParadaNoAfectaALasDemas() {
        LocalDateTime inicio = LocalDateTime.of(2026, 11, 29, 10, 0);
        Pedido primera = parada(10, 1, alNorte(0.003), "SUSPENDIDO");
        primera.setEntregadoEn(inicio.plusMinutes(3));
        List<Pedido> paradas = List.of(primera, parada(11, 2, alNorte(0.006), "EN_CAMINO"));

        Map<String, Object> info = RutaDespachoService.calcularProgreso(
                ruta(RutaDespacho.EN_CURSO, inicio), paradas, 11, inicio.plusMinutes(3));

        assertEquals("EN_CAMINO", paradas.get(1).getEstado());
        assertEquals(true, info.get("esSiguiente"));
    }

    @Test
    void rutaPlanificadaNoDaEta() {
        List<Pedido> paradas = List.of(parada(10, 1, alNorte(0.003), "PAGADO"),
                parada(11, 2, alNorte(0.006), "PAGADO"));
        Map<String, Object> info = RutaDespachoService.calcularProgreso(
                ruta(RutaDespacho.PLANIFICADA, null), paradas, 11, LocalDateTime.now());
        assertEquals(2, info.get("paradaCliente"));
        assertEquals(false, info.get("esSiguiente"));
        assertNull(info.get("etaMinutos"));
    }

    @Test
    void elMotorizadoVaDesdeLaUltimaEntregaHaciaLaSiguienteParada() {
        LocalDateTime inicio = LocalDateTime.of(2026, 11, 29, 10, 0);
        Pedido primera = parada(10, 1, alNorte(0.003), "COMPLETADO");
        primera.setEntregadoEn(inicio.plusMinutes(4));
        List<Pedido> paradas = List.of(primera,
                parada(11, 2, alNorte(0.006), "EN_CAMINO"),
                parada(12, 3, alNorte(0.009), "EN_CAMINO"));

        Map<String, Object> moto = RutaDespachoService.calcularMotorizado(
                ruta(RutaDespacho.EN_CURSO, inicio), paradas, inicio.plusMinutes(4));

        assertEquals(10, moto.get("desdeIdPedido"));
        assertEquals(11, moto.get("haciaIdPedido"));
        assertEquals(0.0, (Double) moto.get("progresoTramo"), 0.01);
        assertNull(RutaDespachoService.calcularMotorizado(ruta(RutaDespacho.PLANIFICADA, null), paradas, inicio));
    }

    @Test
    void losEnviosUrgentesVanPrimeroAunqueEstenMasLejos() {
        Pedido cerca = parada(10, 1, alNorte(0.002), "PAGADO");
        Pedido medio = parada(11, 2, alNorte(0.005), "PAGADO");
        Pedido lejosUrgente = parada(12, 3, alNorte(0.009), "PAGADO");
        for (Pedido p : List.of(cerca, medio, lejosUrgente)) p.setEsUrgente(true);
        lejosUrgente.setEnvioUrgente(true);

        List<Integer> orden = RutaDespachoService.ordenConPrioridad(List.of(cerca, medio, lejosUrgente))
                .stream().map(Pedido::getIdPedido).toList();

        // Primero el urgente; luego los normales desde ahí, del más cercano al más lejano.
        assertEquals(List.of(12, 11, 10), orden);
    }

    private static double mejorPorFuerzaBruta(List<Punto> paradas, int[] perm, int k, double mejor) {
        if (k == perm.length) {
            List<Integer> orden = java.util.Arrays.stream(perm).boxed().toList();
            return Math.min(mejor, OptimizadorRuta.longitud(BOTICA, paradas, orden));
        }
        for (int i = k; i < perm.length; i++) {
            int t = perm[k]; perm[k] = perm[i]; perm[i] = t;
            mejor = mejorPorFuerzaBruta(paradas, perm, k + 1, mejor);
            t = perm[k]; perm[k] = perm[i]; perm[i] = t;
        }
        return mejor;
    }
}
