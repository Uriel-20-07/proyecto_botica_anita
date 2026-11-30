package com.example.demo.services;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * Calcula el orden de visita de una ruta abierta (sale de la botica y no
 * regresa) que minimiza la distancia total recorrida.
 *
 * Usa el vecino más cercano como solución inicial y la mejora con 2-opt
 * (invierte tramos mientras eso acorte la ruta). Para las pocas paradas de
 * una ruta de motorizado (2 a 10) el resultado es óptimo o casi óptimo.
 *
 * Es una clase sin estado ni dependencias para poder probarla de forma aislada.
 */
public final class OptimizadorRuta {

    /** Coordenada geográfica en grados decimales. */
    public record Punto(double lat, double lng) {}

    private OptimizadorRuta() {}

    /**
     * @param origen  punto de salida (la botica)
     * @param paradas destinos a visitar
     * @return índices de {@code paradas} en el orden de visita recomendado
     */
    public static List<Integer> ordenar(Punto origen, List<Punto> paradas) {
        int n = paradas.size();
        List<Integer> orden = new ArrayList<>();
        if (n == 0) return orden;

        // 1) Vecino más cercano desde la botica.
        boolean[] visitado = new boolean[n];
        Punto actual = origen;
        for (int paso = 0; paso < n; paso++) {
            int mejor = -1;
            double mejorD = Double.MAX_VALUE;
            for (int i = 0; i < n; i++) {
                if (visitado[i]) continue;
                double d = distanciaM(actual, paradas.get(i));
                if (d < mejorD) {
                    mejorD = d;
                    mejor = i;
                }
            }
            visitado[mejor] = true;
            orden.add(mejor);
            actual = paradas.get(mejor);
        }

        // 2) Mejora 2-opt sobre la ruta abierta (la botica queda fija al inicio).
        boolean mejoro = true;
        while (mejoro) {
            mejoro = false;
            for (int i = 0; i < n - 1; i++) {
                for (int k = i + 1; k < n; k++) {
                    double antes = longitud(origen, paradas, orden);
                    Collections.reverse(orden.subList(i, k + 1));
                    if (longitud(origen, paradas, orden) + 0.5 < antes) {
                        mejoro = true;
                    } else {
                        Collections.reverse(orden.subList(i, k + 1));
                    }
                }
            }
        }
        return orden;
    }

    /** Longitud total (m) de la ruta abierta botica -> paradas en el orden dado. */
    public static double longitud(Punto origen, List<Punto> paradas, List<Integer> orden) {
        double total = 0;
        Punto actual = origen;
        for (int idx : orden) {
            Punto siguiente = paradas.get(idx);
            total += distanciaM(actual, siguiente);
            actual = siguiente;
        }
        return total;
    }

    /** Distancia en metros (Haversine). */
    public static double distanciaM(Punto a, Punto b) {
        double r = 6371000;
        double dLat = Math.toRadians(b.lat() - a.lat());
        double dLng = Math.toRadians(b.lng() - a.lng());
        double h = Math.sin(dLat / 2) * Math.sin(dLat / 2)
                + Math.cos(Math.toRadians(a.lat())) * Math.cos(Math.toRadians(b.lat()))
                * Math.sin(dLng / 2) * Math.sin(dLng / 2);
        return 2 * r * Math.asin(Math.sqrt(h));
    }
}
