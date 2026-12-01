package com.example.demo.services;

import java.security.SecureRandom;
import java.util.function.Predicate;

/**
 * Códigos de cupón cortos y fáciles de copiar, por ejemplo "A566C7K9": 8 caracteres en mayúsculas,
 * sin prefijos ni guiones. Se omiten los caracteres que se confunden al leerlos (0/O, 1/I/L).
 */
public final class CodigoCupon {

    static final String ALFABETO = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
    static final int LARGO = 8;
    private static final int MAX_INTENTOS = 20;
    private static final SecureRandom RANDOM = new SecureRandom();

    private CodigoCupon() {
    }

    /** Un código al azar (puede repetirse: usa {@link #generarUnico} para guardarlo). */
    public static String generar() {
        StringBuilder sb = new StringBuilder(LARGO);
        for (int i = 0; i < LARGO; i++) {
            sb.append(ALFABETO.charAt(RANDOM.nextInt(ALFABETO.length())));
        }
        return sb.toString();
    }

    /**
     * Un código que todavía no existe.
     *
     * @param existe dice si un código ya está guardado (p. ej. {@code c -> repo.findByCodigo(c).isPresent()})
     */
    public static String generarUnico(Predicate<String> existe) {
        for (int i = 0; i < MAX_INTENTOS; i++) {
            String codigo = generar();
            if (!existe.test(codigo)) {
                return codigo;
            }
        }
        throw new IllegalStateException("No se pudo generar un código de cupón único.");
    }
}
