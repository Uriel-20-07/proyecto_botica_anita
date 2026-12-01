package com.example.demo.services;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.HashSet;
import java.util.Set;

import org.junit.jupiter.api.Test;

class CodigoCuponTest {

    @Test
    void codigoCortoSinPrefijoNiCaracteresConfusos() {
        for (int i = 0; i < 500; i++) {
            String c = CodigoCupon.generar();
            assertEquals(8, c.length());
            assertTrue(c.matches("[A-HJKMNP-Z2-9]{8}"), c);
        }
    }

    @Test
    void evitaCodigosQueYaExisten() {
        Set<String> usados = new HashSet<>();
        String primero = CodigoCupon.generar();
        usados.add(primero);
        String nuevo = CodigoCupon.generarUnico(usados::contains);
        assertNotEquals(primero, nuevo);
    }
}
