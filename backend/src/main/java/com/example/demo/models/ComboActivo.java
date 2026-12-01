package com.example.demo.models;

import java.math.BigDecimal;
import java.time.LocalDateTime;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import lombok.Data;
import lombok.NoArgsConstructor;

/**
 * Combo de venta cruzada activado por el administrador desde "Venta Cruzada Recomendada":
 * al llevar el producto principal y el asociado, el asociado tiene un descuento (por defecto 10%).
 *
 * El descuento lo aplica {@code PromocionService} como una promoción más (carrito, checkout y cobro).
 * Al desactivarlo no se borra: queda el historial.
 */
@Entity
@Table(name = "combos")
@Data
@NoArgsConstructor
public class ComboActivo {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    @Column(name = "id_combo")
    private Integer idCombo;

    @Column(name = "producto_principal_id", nullable = false)
    private Integer productoPrincipalId;

    @Column(name = "producto_asociado_id", nullable = false)
    private Integer productoAsociadoId;

    /** Porcentaje de descuento sobre el producto asociado (ej. 10 = 10%). */
    @Column(name = "descuento", nullable = false, precision = 5, scale = 2)
    private BigDecimal descuento;

    @Column(name = "descripcion", length = 300)
    private String descripcion;

    @Column(name = "activo", nullable = false)
    private boolean activo = true;

    /** UTC. */
    @Column(name = "creado_en", nullable = false)
    private LocalDateTime creadoEn;

    /** UTC. */
    @Column(name = "desactivado_en")
    private LocalDateTime desactivadoEn;

    /** Cuántos clientes recibieron el aviso por correo (null = no se avisó). */
    @Column(name = "correos_enviados")
    private Integer correosEnviados;
}
