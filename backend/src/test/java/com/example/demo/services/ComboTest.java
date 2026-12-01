package com.example.demo.services;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.math.BigDecimal;

import org.junit.jupiter.api.Test;

import com.example.demo.dto.PromocionDTO;
import com.example.demo.models.ComboActivo;
import com.example.demo.models.Producto;

class ComboTest {

    private static Producto producto(int id, String nombre, String precio) {
        Producto p = new Producto();
        p.setIdProducto(id);
        p.setNombre(nombre);
        p.setPrecioVenta(new BigDecimal(precio));
        return p;
    }

    @Test
    void elDescuentoSeAplicaSoloAlProductoAsociado() {
        ComboActivo combo = new ComboActivo();
        combo.setIdCombo(7);
        combo.setDescuento(BigDecimal.TEN);

        PromocionDTO dto = new PromocionService().comboComoPromocion(combo,
                producto(1, "Desodorante Axe 150 ml", "20.00"),
                producto(2, "Toallitas húmedas Huggies", "12.50"));

        assertEquals("combo-7", dto.id());
        assertEquals(new BigDecimal("32.50"), dto.precioNormal());
        assertEquals(new BigDecimal("1.25"), dto.ahorro());       // 10% de 12.50
        assertEquals(new BigDecimal("31.25"), dto.precioPromo());
        assertEquals(2, dto.items().size());
        assertEquals(1, dto.items().get(0).cantidad());
    }

    @Test
    void elEnlaceDeBajaNoSePuedeFalsificar() {
        EnlaceBaja enlace = new EnlaceBaja("secreto-de-prueba", "http://localhost:4200/");
        String firma = enlace.firmar(15);

        assertTrue(enlace.esValida(15, firma));
        assertFalse(enlace.esValida(16, firma));      // cambiar el id en la URL no sirve
        assertFalse(enlace.esValida(15, "otra"));
        assertTrue(enlace.url(15).startsWith("http://localhost:4200/baja-promociones?u=15&f="));
    }
}
