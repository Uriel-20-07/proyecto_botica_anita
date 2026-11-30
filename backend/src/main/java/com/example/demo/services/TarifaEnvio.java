package com.example.demo.services;

import java.math.BigDecimal;

/**
 * Tarifas de entrega: recojo en tienda gratis, envío a domicilio S/ 5 y
 * envío urgente (prioridad en las rutas del motorizado) S/ 10.
 */
public final class TarifaEnvio {

    public static final BigDecimal ENVIO = new BigDecimal("5.00");
    public static final BigDecimal URGENTE = new BigDecimal("10.00");

    private TarifaEnvio() {}

    /**
     * @param delivery true si es envío a domicilio (campo es_urgente del pedido)
     * @param urgente  true si además pagó la prioridad de envío urgente
     */
    public static BigDecimal costo(boolean delivery, boolean urgente) {
        if (!delivery) return BigDecimal.ZERO;
        return urgente ? URGENTE : ENVIO;
    }

    public static String nombre(boolean delivery, boolean urgente) {
        if (!delivery) return "Recojo en tienda";
        return urgente ? "Envío urgente" : "Envío";
    }
}
